(function () {
  "use strict";

  const cfg = window.PORTFOLIO_CONFIG || {};
  const API_BASE = String(cfg.API_BASE_URL || "").replace(/\/+$/, "");
  const S = window.StatsCore;
  const KEY_STORAGE = "cp_admin_key_v1";

  const state = {
    adminKey: "",
    editingUid: null,
    pollTimer: null,
    matches: [],
    profile: null,
    accounts: [],
    syncRuns: [],
  };

  function el(id) {
    return document.getElementById(id);
  }

  function showMsg(targetId, text, type = "ok") {
    const box = el(targetId);
    if (!box) return;
    box.textContent = text;
    box.className = `msg-box ${type}`;
    box.classList.remove("hidden");
  }

  function hideMsg(targetId) {
    const box = el(targetId);
    if (box) box.classList.add("hidden");
  }

  async function apiFetch(path, opts = {}) {
    if (!API_BASE) {
      throw new Error("API_BASE_URL is empty in public/config.js. Deploy the Cloudflare Worker first.");
    }
    const headers = {
      Accept: "application/json",
      Authorization: `Bearer ${state.adminKey}`,
      ...(opts.headers || {}),
    };
    if (opts.body && typeof opts.body !== "string") {
      headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(`${API_BASE}${path}`, { ...opts, headers });
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    if (!res.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.status = res.status;
      err.payload = data;
      throw err;
    }
    return data;
  }

  // ---------- Auth & Boot ----------

  function showLogin(msgText) {
    el("loginView").classList.remove("hidden");
    el("adminView").classList.add("hidden");
    if (msgText) showMsg("loginMsg", msgText, "err");
  }

  function showAdmin() {
    el("loginView").classList.add("hidden");
    el("adminView").classList.remove("hidden");
  }

  async function verifyAndLoadAll() {
    const [runsRes, profRes, matchRes] = await Promise.all([
      apiFetch("/api/admin/sync-runs"),
      apiFetch("/api/profile"),
      apiFetch("/api/matches"),
    ]);
    state.syncRuns = runsRes.runs || [];
    state.profile = profRes.profile || {};
    state.accounts = profRes.accounts || [];
    state.matches = matchRes.matches || [];
    renderAccountsOverview();
    renderSyncRuns();
    renderMatchesTable();
    populateProfileForms();
  }

  async function handleLogin(ev) {
    ev.preventDefault();
    hideMsg("loginMsg");
    const key = el("adminKeyInput").value.trim();
    if (!key) {
      showMsg("loginMsg", "Enter your ADMIN_KEY secret.", "err");
      return;
    }
    state.adminKey = key;
    try {
      await verifyAndLoadAll();
      if (el("rememberKey").checked) {
        localStorage.setItem(KEY_STORAGE, key);
      } else {
        sessionStorage.setItem(KEY_STORAGE, key);
      }
      showAdmin();
    } catch (err) {
      state.adminKey = "";
      showMsg("loginMsg", err.message === "Unauthorized" ? "Invalid ADMIN_KEY." : err.message, "err");
    }
  }

  function handleLogout() {
    state.adminKey = "";
    localStorage.removeItem(KEY_STORAGE);
    sessionStorage.removeItem(KEY_STORAGE);
    if (state.pollTimer) clearInterval(state.pollTimer);
    el("adminKeyInput").value = "";
    showLogin();
  }

  // ---------- Tabs ----------

  function switchTab(tabName) {
    document.querySelectorAll(".admin-tabs button").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-tab") === tabName);
    });
    ["sync", "matches", "profile"].forEach((t) => {
      el(`tab-${t}`).classList.toggle("hidden", t !== tabName);
    });
  }

  // ---------- Sync CricHeroes On-Demand ----------

  function setSyncPill(text, cls = "") {
    const p = el("syncStatusPill");
    p.textContent = text;
    p.className = `pill ${cls}`.trim();
  }

  async function triggerSyncNow() {
    hideMsg("syncMsg");
    const btn = el("syncNowBtn");
    btn.disabled = true;
    setSyncPill("Starting…", "pill-warn");

    try {
      const res = await apiFetch("/api/sync/trigger", { method: "POST" });
      const runUrl = S.safeUrl(res.run_url);
      if (runUrl) {
        el("syncRunLink").href = runUrl;
        el("syncRunLink").classList.remove("hidden");
      }
      if (res.already_running) {
        setSyncPill("Already running…", "pill-warn");
        showMsg("syncMsg", "A sync workflow is already in progress. Tracking it live below.", "warn");
      } else {
        setSyncPill("Queued", "pill-warn");
        showMsg("syncMsg", "Triggered GitHub Actions Playwright sync. Checking status every 5 seconds…", "ok");
      }

      if (res.run_id) {
        pollSyncStatus(res.run_id);
      } else {
        btn.disabled = false;
      }
    } catch (err) {
      btn.disabled = false;
      setSyncPill("Failed", "pill-danger");
      showMsg("syncMsg", err.message, "err");
    }
  }

  function pollSyncStatus(runId) {
    if (state.pollTimer) clearInterval(state.pollTimer);
    const btn = el("syncNowBtn");
    const check = async () => {
      try {
        const res = await apiFetch(`/api/sync/status?run_id=${encodeURIComponent(runId)}`);
        const runUrl = S.safeUrl(res.run_url);
        if (runUrl) {
          el("syncRunLink").href = runUrl;
          el("syncRunLink").classList.remove("hidden");
        }
        if (res.status !== "completed") {
          setSyncPill(res.status === "in_progress" ? "Syncing (Chromium)…" : "Queued…", "pill-warn");
          return;
        }
        clearInterval(state.pollTimer);
        state.pollTimer = null;
        btn.disabled = false;

        if (res.conclusion === "success") {
          const latest = (res.recent_logs || [])[0];
          const added = latest ? latest.added_count : 0;
          setSyncPill(`Done · +${added} new`, "pill-ok");
          showMsg("syncMsg", latest?.note ? `Sync completed: ${latest.note}` : "Sync completed cleanly.", "ok");
        } else {
          setSyncPill(`Finished: ${res.conclusion || "error"}`, "pill-danger");
          showMsg("syncMsg", `Workflow finished with "${res.conclusion}". Click Open Run Log to inspect details.`, "err");
        }
        await verifyAndLoadAll();
      } catch (err) {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
        btn.disabled = false;
        setSyncPill("Poll error", "pill-danger");
        showMsg("syncMsg", err.message, "err");
      }
    };
    check();
    state.pollTimer = setInterval(check, 5000);
  }

  function renderAccountsOverview() {
    const grid = el("accountsOverview");
    grid.innerHTML = (state.accounts || [])
      .map((a) => {
        const statusCls =
          a.last_status === "ok" ? "pill-ok"
          : a.last_status === "blocked" || a.last_status === "error" ? "pill-danger"
          : "pill-warn";
        const lastTxt = a.last_synced_at ? S.relativeTime(a.last_synced_at) : "Never synced";
        return `
          <div class="account-card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;">
              <strong>${S.escapeHtml(a.label)}</strong>
              <span class="pill ${a.enabled ? statusCls : ""}">${a.enabled ? S.escapeHtml(a.last_status || "Ready") : "Disabled"}</span>
            </div>
            <div class="field-hint">${a.profile_url ? S.escapeHtml(a.profile_url) : "No URL set yet — configure in Profile & Accounts tab."}</div>
            <div class="field-hint num">Last sync: ${S.escapeHtml(lastTxt)} · Found: ${a.last_found_count ?? 0} · Added: ${a.last_added_count ?? 0}</div>
          </div>
        `;
      })
      .join("");
  }

  function renderSyncRuns() {
    const body = el("syncRunsBody");
    if (!state.syncRuns.length) {
      body.innerHTML = `<tr><td colspan="6" style="color:var(--text-muted);text-align:center;padding:1rem;">No sync runs logged yet.</td></tr>`;
      return;
    }
    body.innerHTML = state.syncRuns
      .map((r) => {
        const cls =
          r.status === "ok" ? "pill-ok"
          : r.status === "blocked" || r.status === "error" ? "pill-danger"
          : "pill-warn";
        const url = S.safeUrl(r.run_url);
        return `
          <tr>
            <td class="num">${S.escapeHtml(S.formatShortDate(r.ran_at))} ${S.escapeHtml((r.ran_at || "").slice(11, 16))}</td>
            <td>${S.escapeHtml(r.account_label)}</td>
            <td><span class="pill ${cls}">${S.escapeHtml(r.status)}</span></td>
            <td class="num">${r.found_count} / +${r.added_count} / ${r.updated_count}u</td>
            <td>${S.escapeHtml(r.note || "—")}</td>
            <td>${url ? `<a class="pill verify-link" href="${S.escapeHtml(url)}" target="_blank" rel="noopener noreferrer">Log ↗</a>` : "—"}</td>
          </tr>
        `;
      })
      .join("");
  }

  // ---------- Add / Edit Match Form ----------

  function optIntInput(id) {
    const v = el(id).value.trim();
    if (v === "") return null;
    return Number.parseInt(v, 10);
  }

  function readMatchForm() {
    const bowled = el("fBowled").checked;
    const batted = el("fBatted").checked;
    const oversRaw = el("fOvers").value.trim();
    const ballsBowled = bowled ? S.oversToBalls(oversRaw) : null;
    if (bowled && ballsBowled === null) {
      throw new Error("Enter Overs Bowled (e.g. 3.4) or uncheck 'Bowled in this match'.");
    }

    return {
      source: el("fSource").value,
      app_name: el("fAppName").value === "Other" ? el("fAppCustom").value.trim() || "Manual Scorebook" : el("fAppName").value,
      proof_url: el("fProofUrl").value.trim() || null,
      date: el("fDate").value.trim(),
      opponent: el("fOpponent").value.trim(),
      tournament: el("fTournament").value.trim() || null,
      venue: el("fVenue").value.trim() || null,
      format: el("fFormat").value,
      level: el("fLevel").value,
      ball_type: el("fBallType").value,
      result: el("fResult").value || null,

      bowled,
      balls_bowled: ballsBowled,
      maidens: bowled ? (optIntInput("fMaidens") ?? 0) : null,
      runs_conceded: bowled ? (optIntInput("fRunsConceded") ?? 0) : null,
      wickets: bowled ? (optIntInput("fWickets") ?? 0) : null,
      dot_balls: bowled ? optIntInput("fDotBalls") : null,
      fours_conceded: bowled ? optIntInput("f4c") : null,
      sixes_conceded: bowled ? optIntInput("f6c") : null,
      wides: bowled ? optIntInput("fWides") : null,
      no_balls: bowled ? optIntInput("fNoBalls") : null,

      batted,
      runs: batted ? (optIntInput("fRuns") ?? 0) : null,
      balls_faced: batted ? optIntInput("fBallsFaced") : null,
      not_out: batted ? el("fNotOut").checked : null,
      fours: batted ? optIntInput("f4s") : null,
      sixes: batted ? optIntInput("f6s") : null,
      dismissal: batted ? (el("fDismissal").value.trim() || (el("fNotOut").checked ? "not out" : null)) : null,

      catches: optIntInput("fCatches") ?? 0,
      run_outs: optIntInput("fRunOuts") ?? 0,
      stumpings: optIntInput("fStumpings") ?? 0,

      highlight_tag: el("fTag").value || null,
      diary_note: el("fNote").value.trim() || null,
      photo_url: el("fPhotoUrl").value.trim() || null,
      photo_caption: el("fPhotoCaption").value.trim() || null,
    };
  }

  function updateLivePreview() {
    el("bowlingFields").classList.toggle("hidden", !el("fBowled").checked);
    el("battingFields").classList.toggle("hidden", !el("fBatted").checked);
    el("fAppCustomWrap").classList.toggle("hidden", el("fAppName").value !== "Other");

    const preview = el("livePreviewLine");
    try {
      const m = readMatchForm();
      const parts = [];
      if (m.bowled && m.balls_bowled !== null) {
        const econ = m.balls_bowled > 0 ? (m.runs_conceded / (m.balls_bowled / 6)).toFixed(2) : "—";
        el("oversBallHint").textContent = `= ${m.balls_bowled} legal balls (stored as integer)`;
        parts.push(`${m.wickets}/${m.runs_conceded} (${S.ballsToOvers(m.balls_bowled)}) · Econ ${econ}`);
      } else {
        el("oversBallHint").textContent = "Accepts .0 to .5 (rejects .6–.9)";
        parts.push("DNBowl");
      }
      parts.push(S.formatBattingLine(m));
      parts.push(S.formatFieldingLine(m));
      preview.textContent = `Preview: ${m.date || "YYYY-MM-DD"} · ${m.opponent || "Opponent"} · ${parts.join(" · ")}`;
    } catch (err) {
      el("oversBallHint").textContent = err.message;
      preview.textContent = `⚠ ${err.message}`;
    }
  }

  function clearMatchForm() {
    state.editingUid = null;
    el("matchFormTitle").textContent = "Add Match Performance";
    el("saveMatchBtn").textContent = "Save Match to D1";
    el("cancelEditBtn").classList.add("hidden");
    el("matchForm").reset();
    el("fBowled").checked = true;
    el("fBatted").checked = true;
    el("fDate").value = new Date().toISOString().slice(0, 10);
    el("fForceWrap").classList.add("hidden");
    el("fForce").checked = false;
    updateLivePreview();
  }

  function loadMatchIntoForm(m) {
    switchTab("matches");
    state.editingUid = m.uid;
    el("matchFormTitle").textContent = `Edit Match (${m.uid})`;
    el("saveMatchBtn").textContent = "Update Match";
    el("cancelEditBtn").classList.remove("hidden");

    el("fSource").value = m.source || "manual";
    const presetApps = ["CricHeroes", "CricClubs", "Stumps", "Cricketer", "Local Scorebook"];
    if (presetApps.includes(m.app_name)) {
      el("fAppName").value = m.app_name;
      el("fAppCustom").value = "";
    } else {
      el("fAppName").value = "Other";
      el("fAppCustom").value = m.app_name || "";
    }
    el("fProofUrl").value = m.proof_url || "";
    el("fDate").value = m.date || "";
    el("fOpponent").value = m.opponent || "";
    el("fTournament").value = m.tournament || "";
    el("fVenue").value = m.venue || "";
    el("fFormat").value = m.format || "T20";
    el("fLevel").value = m.level || "club";
    el("fBallType").value = m.ball_type || "leather";
    el("fResult").value = m.result || "";

    el("fBowled").checked = Boolean(m.bowled);
    el("fOvers").value = m.bowled && m.balls_bowled !== null ? S.ballsToOvers(m.balls_bowled) : "";
    el("fMaidens").value = m.maidens ?? "";
    el("fRunsConceded").value = m.runs_conceded ?? "";
    el("fWickets").value = m.wickets ?? "";
    el("fDotBalls").value = m.dot_balls ?? "";
    el("f4c").value = m.fours_conceded ?? "";
    el("f6c").value = m.sixes_conceded ?? "";
    el("fWides").value = m.wides ?? "";
    el("fNoBalls").value = m.no_balls ?? "";

    el("fBatted").checked = Boolean(m.batted);
    el("fRuns").value = m.runs ?? "";
    el("fBallsFaced").value = m.balls_faced ?? "";
    el("fNotOut").checked = Boolean(m.not_out);
    el("f4s").value = m.fours ?? "";
    el("f6s").value = m.sixes ?? "";
    el("fDismissal").value = m.dismissal || "";

    el("fCatches").value = m.catches ?? 0;
    el("fRunOuts").value = m.run_outs ?? 0;
    el("fStumpings").value = m.stumpings ?? 0;

    el("fTag").value = m.highlight_tag || "";
    el("fNote").value = m.diary_note || "";
    el("fPhotoUrl").value = m.photo_url || "";
    el("fPhotoCaption").value = m.photo_caption || "";

    updateLivePreview();
    el("matchForm").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function handleSaveMatch(ev) {
    ev.preventDefault();
    hideMsg("matchMsg");
    let payload;
    try {
      payload = readMatchForm();
    } catch (err) {
      showMsg("matchMsg", err.message, "err");
      return;
    }

    if (el("fForce").checked) payload.force = true;

    try {
      if (state.editingUid) {
        await apiFetch(`/api/matches/${encodeURIComponent(state.editingUid)}`, {
          method: "PATCH",
          body: payload,
        });
        showMsg("matchMsg", `Updated ${payload.date} vs ${payload.opponent}.`, "ok");
      } else {
        await apiFetch("/api/matches", { method: "POST", body: payload });
        showMsg("matchMsg", `Saved ${payload.date} vs ${payload.opponent} to D1.`, "ok");
      }
      clearMatchForm();
      await verifyAndLoadAll();
    } catch (err) {
      if (err.status === 409) {
        el("fForceWrap").classList.remove("hidden");
        showMsg("matchMsg", `${err.message} Tick "Save anyway" only if this is a genuinely separate match.`, "warn");
      } else {
        showMsg("matchMsg", err.message, "err");
      }
    }
  }

  async function handleDeleteMatch(m) {
    if (!confirm(`Delete ${m.date} vs ${m.opponent} (${m.uid}) permanently from D1?`)) return;
    hideMsg("matchMsg");
    try {
      await apiFetch(`/api/matches/${encodeURIComponent(m.uid)}`, { method: "DELETE" });
      showMsg("matchMsg", `Deleted ${m.uid}.`, "ok");
      if (state.editingUid === m.uid) clearMatchForm();
      await verifyAndLoadAll();
    } catch (err) {
      showMsg("matchMsg", err.message, "err");
    }
  }

  function renderMatchesTable() {
    const body = el("adminMatchesBody");
    if (!state.matches.length) {
      body.innerHTML = `<tr><td colspan="6" style="color:var(--text-muted);text-align:center;padding:1rem;">No matches saved in D1 yet.</td></tr>`;
      return;
    }
    body.innerHTML = state.matches
      .map(
        (m) => `
        <tr>
          <td class="num">${S.escapeHtml(S.formatShortDate(m.date))}</td>
          <td><strong>${S.escapeHtml(m.opponent)}</strong><br><span class="field-hint">${S.escapeHtml(m.level)} · ${S.escapeHtml(m.ball_type)} · ${S.escapeHtml(m.format)}</span></td>
          <td class="num">${S.escapeHtml(S.formatBowlingLine(m))}</td>
          <td class="num">${S.escapeHtml(S.formatBattingLine(m))}</td>
          <td><span class="pill ${S.isVerifiedMatch(m) ? "pill-ok" : ""}">${S.escapeHtml(m.app_name || m.source)}</span></td>
          <td>
            <div class="row-actions">
              <button type="button" class="btn" style="padding:0.3rem 0.6rem;font-size:0.76rem;" data-edit="${S.escapeHtml(m.uid)}">Edit</button>
              <button type="button" class="btn btn-danger" style="padding:0.3rem 0.6rem;font-size:0.76rem;" data-del="${S.escapeHtml(m.uid)}">Delete</button>
            </div>
          </td>
        </tr>`
      )
      .join("");

    body.querySelectorAll("[data-edit]").forEach((b) => {
      b.addEventListener("click", () => {
        const m = state.matches.find((x) => x.uid === b.getAttribute("data-edit"));
        if (m) loadMatchIntoForm(m);
      });
    });
    body.querySelectorAll("[data-del]").forEach((b) => {
      b.addEventListener("click", () => {
        const m = state.matches.find((x) => x.uid === b.getAttribute("data-del"));
        if (m) handleDeleteMatch(m);
      });
    });
  }

  // ---------- Profile & 3 CricHeroes Accounts ----------

  function populateProfileForms() {
    const p = state.profile || {};
    el("pFullName").value = p.full_name || "Puranam Abhinay";
    el("pRole").value = p.role || "Spinner";
    el("pBowlingStyle").value = p.bowling_style || "";
    el("pBattingHand").value = p.batting_hand || "";
    el("pLocation").value = p.location || "";
    el("pInstitution").value = p.institution || "";
    el("pBio").value = p.bio || "";
    el("pMotto").value = p.motto || "";
    el("pAvatarUrl").value = p.avatar_url || "";
    el("pGithubUrl").value = p.github_url || "";
    el("pLinkedinUrl").value = p.linkedin_url || "";

    const slots = ["cricheroes_1", "cricheroes_2", "cricheroes_3"];
    el("accountsFormList").innerHTML = slots
      .map((id, i) => {
        const a = (state.accounts || []).find((x) => x.id === id) || {
          id,
          label: `CricHeroes Account ${i + 1}`,
          display_names: ["Puranam Abhinay", "Abhinay"],
          profile_url: "",
          enabled: false,
        };
        return `
          <div class="sub-block" data-acc-id="${id}">
            <div class="sub-block-head">
              <strong>Account Slot ${i + 1} (${id})</strong>
              <label class="checkbox-row">
                <input type="checkbox" class="acc-enabled" ${a.enabled ? "checked" : ""}>
                Enable sync & badge
              </label>
            </div>
            <div class="form-grid-2">
              <div class="field">
                <label>Badge Label</label>
                <input type="text" class="acc-label" value="${S.escapeHtml(a.label || "")}">
              </div>
              <div class="field">
                <label>Display Name Aliases (comma-separated)</label>
                <input type="text" class="acc-names" value="${S.escapeHtml((a.display_names || []).join(", "))}">
              </div>
              <div class="field span-full">
                <label>Public CricHeroes Profile URL</label>
                <input type="url" class="acc-url" placeholder="https://cricheroes.com/player-profile/..." value="${S.escapeHtml(a.profile_url || "")}">
              </div>
            </div>
          </div>
        `;
      })
      .join("");
  }

  async function handleSaveProfile(ev) {
    ev.preventDefault();
    hideMsg("profileMsg");
    try {
      await apiFetch("/api/profile", {
        method: "PUT",
        body: {
          full_name: el("pFullName").value.trim(),
          display_name: el("pFullName").value.trim(),
          role: el("pRole").value.trim(),
          bowling_style: el("pBowlingStyle").value.trim(),
          batting_hand: el("pBattingHand").value.trim(),
          location: el("pLocation").value.trim(),
          institution: el("pInstitution").value.trim(),
          bio: el("pBio").value.trim(),
          motto: el("pMotto").value.trim(),
          avatar_url: el("pAvatarUrl").value.trim(),
          github_url: el("pGithubUrl").value.trim(),
          linkedin_url: el("pLinkedinUrl").value.trim(),
        },
      });
      showMsg("profileMsg", "Profile saved to D1.", "ok");
      await verifyAndLoadAll();
    } catch (err) {
      showMsg("profileMsg", err.message, "err");
    }
  }

  async function handleSaveAccounts(ev) {
    ev.preventDefault();
    hideMsg("accountsMsg");
    const accounts = Array.from(document.querySelectorAll("#accountsFormList [data-acc-id]")).map((box) => ({
      id: box.getAttribute("data-acc-id"),
      enabled: box.querySelector(".acc-enabled").checked,
      label: box.querySelector(".acc-label").value.trim(),
      display_names: box.querySelector(".acc-names").value.split(",").map((s) => s.trim()).filter(Boolean),
      profile_url: box.querySelector(".acc-url").value.trim(),
    }));
    try {
      await apiFetch("/api/accounts", { method: "PUT", body: { accounts } });
      showMsg("accountsMsg", "CricHeroes accounts saved. Your next Sync Now click will use these URLs automatically.", "ok");
      await verifyAndLoadAll();
    } catch (err) {
      showMsg("accountsMsg", err.message, "err");
    }
  }

  async function handleExportBackup() {
    hideMsg("syncMsg");
    try {
      const data = await apiFetch("/api/admin/export");
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `cricket-portfolio-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showMsg("syncMsg", "JSON backup downloaded.", "ok");
    } catch (err) {
      showMsg("syncMsg", err.message, "err");
    }
  }

  function wireEvents() {
    el("loginForm").addEventListener("submit", handleLogin);
    el("logoutBtn").addEventListener("click", handleLogout);
    el("syncNowBtn").addEventListener("click", triggerSyncNow);
    el("refreshBtn").addEventListener("click", () => verifyAndLoadAll().catch((e) => showMsg("syncMsg", e.message, "err")));
    el("exportBtn").addEventListener("click", handleExportBackup);

    document.querySelectorAll(".admin-tabs button").forEach((b) => {
      b.addEventListener("click", () => switchTab(b.getAttribute("data-tab")));
    });

    el("matchForm").addEventListener("submit", handleSaveMatch);
    el("cancelEditBtn").addEventListener("click", clearMatchForm);
    el("matchForm").querySelectorAll("input, select, textarea").forEach((inp) => {
      inp.addEventListener("input", updateLivePreview);
      inp.addEventListener("change", updateLivePreview);
    });

    el("profileForm").addEventListener("submit", handleSaveProfile);
    el("accountsForm").addEventListener("submit", handleSaveAccounts);
  }

  async function init() {
    wireEvents();
    el("fDate").value = new Date().toISOString().slice(0, 10);
    updateLivePreview();

    if (!API_BASE) {
      showLogin("API_BASE_URL is currently empty in public/config.js. Deploy the Cloudflare Worker first to enable Admin login and live syncing.");
      return;
    }

    const saved = localStorage.getItem(KEY_STORAGE) || sessionStorage.getItem(KEY_STORAGE) || "";
    if (saved) {
      state.adminKey = saved;
      try {
        await verifyAndLoadAll();
        showAdmin();
        return;
      } catch {
        state.adminKey = "";
        localStorage.removeItem(KEY_STORAGE);
        sessionStorage.removeItem(KEY_STORAGE);
      }
    }
    showLogin();
  }

  init();
})();
