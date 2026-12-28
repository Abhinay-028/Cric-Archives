(function () {
  "use strict";

  const cfg = window.PORTFOLIO_CONFIG || {};
  const API_BASE = String(cfg.API_BASE_URL || "").replace(/\/+$/, "");
  const S = window.StatsCore;
  const C = window.Charts;

  const state = {
    isDemo: false,
    profile: null,
    milestones: [],
    accounts: [],
    freshness: {},
    allMatches: [],
    filteredMatches: [],
    expandedUid: null,
    filters: {
      ball_type: "leather",
      level: "all",
      format: "all",
      season: "all",
      verified: false,
      tag: "all",
      search: "",
      sort: "newest",
    },
  };

  function el(id) {
    return document.getElementById(id);
  }

  function initials(name) {
    const parts = String(name || "PA").trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    return String(name || "PA").slice(0, 2).toUpperCase();
  }

  async function loadData() {
    if (API_BASE) {
      try {
        const [profRes, matchRes] = await Promise.all([
          fetch(`${API_BASE}/api/profile`, { headers: { Accept: "application/json" } }),
          fetch(`${API_BASE}/api/matches`, { headers: { Accept: "application/json" } }),
        ]);
        if (!profRes.ok || !matchRes.ok) throw new Error("Worker API returned error");
        const profData = await profRes.json();
        const matchData = await matchRes.json();
        state.isDemo = false;
        state.profile = profData.profile || {};
        state.milestones = profData.milestones || [];
        state.accounts = profData.accounts || [];
        state.freshness = profData.freshness || {};
        state.allMatches = matchData.matches || [];
        return;
      } catch (err) {
        console.warn("Worker API unavailable:", err);
        if (!cfg.ENABLE_PREVIEW_FALLBACK) {
          renderLoadError(err);
          return;
        }
      }
    }

    const demoRes = await fetch("data/demo_matches.json");
    const demo = await demoRes.json();
    state.isDemo = true;
    state.profile = demo.profile || {};
    state.milestones = demo.milestones || [];
    state.accounts = demo.accounts || [];
    state.freshness = demo.freshness || {};
    state.allMatches = demo.matches || [];
  }

  function renderLoadError(err) {
    el("matchList").innerHTML = `
      <div class="empty-state">
        <h3>Could not load live match data</h3>
        <p>${S.escapeHtml(err.message || "Check API_BASE_URL in public/config.js.")}</p>
      </div>
    `;
  }

  function renderPreviewBanner() {
    const banner = el("previewBanner");
    if (!state.isDemo) {
      banner.classList.add("hidden");
      return;
    }
    banner.classList.remove("hidden");
    el("previewText").textContent = API_BASE
      ? "Preview mode: Worker API could not be reached, so sample matches are shown temporarily."
      : "Preview mode: displaying sample matches until your Cloudflare Worker URL is added to public/config.js.";
  }

  function renderIdentity() {
    const p = state.profile || {};
    const name = p.full_name || "Puranam Abhinay";
    el("playerName").textContent = name;
    document.title = `${name} — Cricket Portfolio`;

    const avatarBox = el("avatarBox");
    const avatarSrc = S.safeUrl(p.avatar_url);
    if (avatarSrc) {
      avatarBox.innerHTML = `<img src="${S.escapeHtml(avatarSrc)}" alt="${S.escapeHtml(name)}">`;
    } else {
      avatarBox.innerHTML = `<span class="avatar-initials">${S.escapeHtml(initials(name))}</span>`;
    }

    const metaBits = [
      p.role || "Spinner",
      p.bowling_style || "",
      p.batting_hand || "",
      p.institution || "",
      p.location || "",
    ].filter(Boolean);
    el("playerMeta").innerHTML = metaBits.map((t) => `<span>${S.escapeHtml(t)}</span>`).join("");

    el("playerBio").textContent = p.bio || "";
    const mottoEl = el("playerMotto");
    if (p.motto) {
      mottoEl.textContent = `“${p.motto}”`;
      mottoEl.classList.remove("hidden");
    } else {
      mottoEl.classList.add("hidden");
    }

    // Freshness stamp (humanized!)
    const f = state.freshness || {};
    let freshText = "No matches logged yet";
    let isWarn = false;
    if (state.isDemo) {
      freshText = "Preview dataset · ready to connect D1";
      isWarn = true;
    } else if (f.last_synced_at) {
      freshText = `Synced ${S.relativeTime(f.last_synced_at)} · ${state.allMatches.length} match${state.allMatches.length === 1 ? "" : "es"}`;
    } else if (f.last_updated_at) {
      freshText = `Last logged ${S.relativeTime(f.last_updated_at)} · ${state.allMatches.length} match${state.allMatches.length === 1 ? "" : "es"}`;
    } else if (state.allMatches.length > 0) {
      freshText = `${state.allMatches.length} match${state.allMatches.length === 1 ? "" : "es"} recorded`;
    }
    el("freshnessChip").innerHTML = `<span class="freshness-dot ${isWarn ? "warn" : ""}"></span>${S.escapeHtml(freshText)}`;

    // Badges & verified CricHeroes links (only show real configured URLs)
    const badges = [
      `<span class="pill pill-accent">JNTU-GV South Zone</span>`,
      `<span class="pill pill-accent">Form 3 Cricket</span>`,
    ];

    const linkedAccounts = (state.accounts || []).filter(
      (a) => a.enabled && S.safeUrl(a.profile_url)
    );
    linkedAccounts.forEach((a) => {
      badges.push(
        `<a class="pill pill-ok verify-link" href="${S.escapeHtml(S.safeUrl(a.profile_url))}" target="_blank" rel="noopener noreferrer">✓ ${S.escapeHtml(a.label)} ↗</a>`
      );
    });

    const ghUrl = S.safeUrl(p.github_url);
    if (ghUrl) {
      badges.push(
        `<a class="pill verify-link" href="${S.escapeHtml(ghUrl)}" target="_blank" rel="noopener noreferrer">GitHub ↗</a>`
      );
    }
    const liUrl = S.safeUrl(p.linkedin_url);
    if (liUrl) {
      badges.push(
        `<a class="pill verify-link" href="${S.escapeHtml(liUrl)}" target="_blank" rel="noopener noreferrer">LinkedIn ↗</a>`
      );
    }
    el("identityBadges").innerHTML = badges.join("");
  }

  function populateSeasonOptions() {
    const sel = el("filterSeason");
    const years = Array.from(
      new Set(state.allMatches.map((m) => String(m.date || "").slice(0, 4)).filter((y) => /^\d{4}$/.test(y)))
    ).sort().reverse();

    const opts = [
      `<option value="all">All-time</option>`,
      `<option value="last10">Last 10 matches</option>`,
      ...years.map((y) => `<option value="${S.escapeHtml(y)}">${S.escapeHtml(y)} season</option>`),
    ];
    sel.innerHTML = opts.join("");
    sel.value = state.filters.season;
  }

  function renderKPIs(stats) {
    const b = stats.bowling;
    const bat = stats.batting;
    const fld = stats.fielding;

    const haulsText = `${b.hauls.three_w}×3w · ${b.hauls.four_w}×4w · ${b.hauls.five_w}×5w+`;
    const dotDetail = b.dot_ball_pct !== null
      ? `Dots: ${b.dot_ball_pct}% (${b.dot_tracked_spells}/${b.innings} spells)`
      : `Dots: not tracked yet`;

    const batAvgTxt = bat.average !== null ? bat.average.toFixed(2) : "—";
    const batSrTxt = bat.strike_rate !== null ? bat.strike_rate.toFixed(1) : "—";

    const cards = [
      {
        highlight: true,
        label: "Wickets",
        value: String(b.wickets),
        sub: `${stats.matches} match${stats.matches === 1 ? "" : "es"} · ${b.wickets_per_match ?? "—"} wkts/inn`,
        detail: haulsText,
      },
      {
        highlight: false,
        label: "Economy",
        value: b.economy !== null ? b.economy.toFixed(2) : "—",
        sub: `${b.overs} overs (${b.balls} balls)`,
        detail: `${b.runs} runs · ${b.maidens} maiden${b.maidens === 1 ? "" : "s"}`,
      },
      {
        highlight: false,
        label: "Bowling Avg",
        value: b.average !== null ? b.average.toFixed(2) : "—",
        sub: `Strike rate: ${b.strike_rate !== null ? b.strike_rate.toFixed(1) : "—"}`,
        detail: b.wickets > 0 ? "Computed from total balls & runs" : "Needs ≥ 1 wicket",
      },
      {
        highlight: false,
        label: "Best Spell",
        value: b.best,
        sub: b.best_opponent ? `vs ${b.best_opponent}` : "No bowling spell yet",
        detail: b.best_date ? `${S.formatShortDate(b.best_date)} · ${b.best_overs} ov` : "Tie-broken by fewer runs",
      },
      {
        highlight: false,
        label: "Discipline",
        value: b.discipline_pct !== null ? `${b.discipline_pct}%` : "—",
        sub: b.discipline_total > 0 ? `${b.discipline_hits}/${b.discipline_total} spells on target` : "≤ 6.0 T20 · ≤ 4.5 OD",
        detail: dotDetail,
      },
      {
        highlight: false,
        label: "Batting & Fielding",
        value: `${bat.runs} runs`,
        sub: `HS ${bat.highest} · Avg ${batAvgTxt} · ${fld.catches}c`,
        detail: `SR ${batSrTxt} (${bat.sr_tracked_innings}/${bat.innings} inns) · ${fld.run_outs}ro`,
      },
    ];

    el("kpiGrid").innerHTML = cards
      .map(
        (c) => `
        <article class="kpi-card ${c.highlight ? "highlight" : ""}">
          <span class="kpi-label">${S.escapeHtml(c.label)}</span>
          <span class="kpi-value num">${S.escapeHtml(c.value)}</span>
          <span class="kpi-sub num">${S.escapeHtml(c.sub)}</span>
          <span class="kpi-detail num">${S.escapeHtml(c.detail)}</span>
        </article>`
      )
      .join("");
  }

  function tagBadge(tag) {
    if (tag === "best_spell") return `<span class="pill pill-accent">Best Spell</span>`;
    if (tag === "milestone") return `<span class="pill pill-ok">Milestone</span>`;
    if (tag === "lesson") return `<span class="pill pill-warn">Lesson</span>`;
    return "";
  }

  function renderMatchList(list) {
    const host = el("matchList");
    if (!list.length) {
      host.innerHTML = `
        <div class="empty-state">
          <h3>No matches match this filter</h3>
          <p>Try switching Ball Type to <strong>All</strong>, turning off Verified Only, or clearing your search.</p>
          <button type="button" class="btn btn-primary" id="emptyResetBtn">Reset Filters</button>
        </div>
      `;
      const btn = el("emptyResetBtn");
      if (btn) btn.addEventListener("click", resetFilters);
      return;
    }

    host.innerHTML = list
      .map((m) => {
        const isOpen = state.expandedUid === m.uid;
        const verified = S.isVerifiedMatch(m);
        const bowlText = S.formatBowlingLine(m);
        const batText = S.formatBattingLine(m);
        const fldText = S.formatFieldingLine(m);
        const econVal = m.bowled && Number(m.balls_bowled || 0) > 0
          ? (Number(m.runs_conceded || 0) / (Number(m.balls_bowled) / 6)).toFixed(2)
          : null;
        const proofUrl = S.safeUrl(m.proof_url);
        const photoUrl = S.safeUrl(m.photo_url);

        const sourceBadge = verified
          ? `<a class="pill pill-ok verify-link" href="${S.escapeHtml(proofUrl)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">CricHeroes ↗</a>`
          : `<span class="pill">${S.escapeHtml(m.app_name || "Manual")}</span>`;

        const levelPill = `<span class="pill pill-info">${S.escapeHtml(m.level)} · ${S.escapeHtml(m.ball_type)}</span>`;
        const resPill = m.result ? `<span class="pill ${m.result === "W" ? "pill-ok" : m.result === "L" ? "pill-danger" : ""}">${S.escapeHtml(m.result)}</span>` : "";

        const dotTxt = m.dot_balls !== null && m.dot_balls !== undefined ? `${m.dot_balls} dots` : "Dots not tracked";
        const bdryBowl = m.fours_conceded !== null && m.fours_conceded !== undefined
          ? `${m.fours_conceded}×4 · ${m.sixes_conceded ?? 0}×6`
          : "Boundaries not tracked";
        const extrasTxt = (m.wides !== null && m.wides !== undefined) || (m.no_balls !== null && m.no_balls !== undefined)
          ? `${m.wides ?? 0}wd · ${m.no_balls ?? 0}nb`
          : "Extras not tracked";
        const batBdry = m.fours !== null && m.fours !== undefined
          ? `${m.fours}×4 · ${m.sixes ?? 0}×6`
          : "Boundaries not tracked";

        return `
          <article class="match-item ${isOpen ? "open" : ""}" id="match-${S.escapeHtml(m.uid)}" data-uid="${S.escapeHtml(m.uid)}">
            <button type="button" class="match-summary" aria-expanded="${isOpen ? "true" : "false"}">
              <span class="match-date num">${S.escapeHtml(S.formatShortDate(m.date))}</span>
              <span class="match-opp-wrap">
                <span class="match-opp">${S.escapeHtml(m.opponent)} ${resPill} ${tagBadge(m.highlight_tag)}</span>
                <span class="match-sub">${S.escapeHtml(m.tournament || m.format)}${m.venue ? ` · ${S.escapeHtml(m.venue)}` : ""}</span>
              </span>
              <span class="match-fig-primary num">${S.escapeHtml(bowlText)}</span>
              <span class="match-fig-secondary num">${S.escapeHtml(batText)}</span>
              <span class="match-fig-field num">${S.escapeHtml(fldText)}</span>
              <span class="match-source-cell">${levelPill} ${sourceBadge}</span>
              <span class="chevron" aria-hidden="true">▾</span>
            </button>
            <div class="match-details">
              <div class="detail-grid">
                <div class="detail-box">
                  <h4>Bowling Line</h4>
                  <p class="num">${m.bowled ? `<strong>${S.escapeHtml(bowlText)}</strong> · ${m.maidens ?? 0}m · Econ <strong>${econVal ?? "—"}</strong><br>${S.escapeHtml(dotTxt)}<br>${S.escapeHtml(bdryBowl)}<br>${S.escapeHtml(extrasTxt)}` : "Did not bowl in this match."}</p>
                </div>
                <div class="detail-box">
                  <h4>Batting Line</h4>
                  <p class="num">${m.batted ? `<strong>${S.escapeHtml(batText)}</strong> · ${S.escapeHtml(m.dismissal || (m.not_out ? "not out" : "out"))}<br>${S.escapeHtml(batBdry)}` : "Did not bat in this match."}</p>
                </div>
                <div class="detail-box">
                  <h4>Fielding & Match Info</h4>
                  <p class="num">Catches: ${m.catches ?? 0} · Run outs: ${m.run_outs ?? 0} · Stumpings: ${m.stumpings ?? 0}<br>Format: ${S.escapeHtml(m.format)} · Ball: ${S.escapeHtml(m.ball_type)}<br>Source: ${S.escapeHtml(m.app_name || m.source)}</p>
                </div>
              </div>
              ${m.diary_note ? `<div class="diary-note"><strong>Match Note</strong>${S.escapeHtml(m.diary_note)}</div>` : ""}
              ${photoUrl ? `<figure class="match-photo"><img src="${S.escapeHtml(photoUrl)}" alt="${S.escapeHtml(m.photo_caption || m.opponent)}"><figcaption>${S.escapeHtml(m.photo_caption || `${m.opponent} · ${S.formatShortDate(m.date)}`)}</figcaption></figure>` : ""}
              <div class="detail-footer">
                <span class="num">Record ID: ${S.escapeHtml(m.uid)}</span>
                ${proofUrl ? `<a class="btn" style="padding:0.35rem 0.7rem;font-size:0.78rem;" href="${S.escapeHtml(proofUrl)}" target="_blank" rel="noopener noreferrer">Verify Scorecard on CricHeroes ↗</a>` : `<span>Logged via ${S.escapeHtml(m.app_name || "manual scorebook")}</span>`}
              </div>
            </div>
          </article>
        `;
      })
      .join("");

    host.querySelectorAll(".match-summary").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = btn.closest(".match-item");
        const uid = item.getAttribute("data-uid");
        if (state.expandedUid === uid) {
          state.expandedUid = null;
          item.classList.remove("open");
          btn.setAttribute("aria-expanded", "false");
        } else {
          state.expandedUid = uid;
          host.querySelectorAll(".match-item.open").forEach((o) => {
            o.classList.remove("open");
            const b = o.querySelector(".match-summary");
            if (b) b.setAttribute("aria-expanded", "false");
          });
          item.classList.add("open");
          btn.setAttribute("aria-expanded", "true");
        }
      });
    });
  }

  function renderTimeline() {
    const items = state.milestones || [];
    el("timelineGrid").innerHTML = items
      .map(
        (item) => `
        <article class="timeline-card">
          <span class="timeline-date">${S.escapeHtml(item.date_label)} · ${S.escapeHtml(item.tag || "")}</span>
          <h3>${S.escapeHtml(item.title)}</h3>
          <div class="timeline-sub">${S.escapeHtml(item.subtitle || "")}</div>
          <p class="timeline-detail">${S.escapeHtml(item.detail || "")}</p>
        </article>`
      )
      .join("");
  }

  function renderPrintTable(list, stats) {
    el("printFilterSummary").textContent =
      `Filter: Ball=${state.filters.ball_type}, Level=${state.filters.level}, Format=${state.filters.format}, Season=${state.filters.season}` +
      (state.filters.verified ? ", Verified Links Only" : "") +
      ` · Printed ${new Date().toLocaleDateString("en-IN")}`;

    const rows = list.slice(0, 10);
    el("printMatchesBody").innerHTML = rows
      .map(
        (m) => `
        <tr>
          <td class="num">${S.escapeHtml(S.formatShortDate(m.date))}</td>
          <td>${S.escapeHtml(m.opponent)} (${S.escapeHtml(m.level)})</td>
          <td class="num">${S.escapeHtml(S.formatBowlingLine(m))}</td>
          <td class="num">${S.escapeHtml(S.formatBattingLine(m))}</td>
          <td class="num">${S.escapeHtml(S.formatFieldingLine(m))}</td>
          <td>${S.isVerifiedMatch(m) ? "CricHeroes Verified" : S.escapeHtml(m.app_name || "Manual")}</td>
        </tr>`
      )
      .join("");

    const verifiedLinks = (state.accounts || [])
      .filter((a) => a.enabled && S.safeUrl(a.profile_url))
      .map((a) => `${a.label}: ${a.profile_url}`);
    el("printFooterNote").textContent = verifiedLinks.length
      ? `Verified profiles — ${verifiedLinks.join(" | ")}`
      : `Total shown: ${stats.matches} match(es) (${stats.verified_matches} verified, ${stats.manual_matches} manual). Generated from github.com/Abhinay-028/cricket-portfolio.`;
  }

  function jumpToMatch(uid) {
    state.expandedUid = uid;
    renderMatchList(state.filteredMatches);
    const target = el(`match-${uid}`);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.classList.add("highlight-ring");
      setTimeout(() => target.classList.remove("highlight-ring"), 1800);
    }
  }

  function applyFiltersAndRender() {
    state.filteredMatches = S.filterAndSort(state.allMatches, state.filters);
    const stats = S.computeStats(state.filteredMatches);

    el("filterCount").textContent = `Showing ${state.filteredMatches.length} of ${state.allMatches.length} match${state.allMatches.length === 1 ? "" : "es"}`;

    document.querySelectorAll("#ballSegmented button").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-ball") === state.filters.ball_type);
    });
    el("verifiedToggle").classList.toggle("active", state.filters.verified);
    el("verifiedToggle").setAttribute("aria-pressed", String(state.filters.verified));

    renderKPIs(stats);
    C.renderFormChart(el("formChart"), stats.charts.form, jumpToMatch);
    C.renderEconBuckets(el("econBuckets"), stats.bowling.econ_buckets, stats.bowling.innings);
    C.renderCumulativeChart(el("cumulativeChart"), stats.charts.cumulative);
    renderMatchList(state.filteredMatches);
    renderPrintTable(state.filteredMatches, stats);
  }

  function resetFilters() {
    state.filters = {
      ball_type: "all",
      level: "all",
      format: "all",
      season: "all",
      verified: false,
      tag: "all",
      search: "",
      sort: "newest",
    };
    el("filterLevel").value = "all";
    el("filterFormat").value = "all";
    el("filterSeason").value = "all";
    el("filterTag").value = "all";
    el("sortSelect").value = "newest";
    el("searchInput").value = "";
    applyFiltersAndRender();
  }

  function wireControls() {
    document.querySelectorAll("#ballSegmented button").forEach((b) => {
      b.addEventListener("click", () => {
        state.filters.ball_type = b.getAttribute("data-ball") || "all";
        applyFiltersAndRender();
      });
    });

    el("filterLevel").addEventListener("change", (e) => {
      state.filters.level = e.target.value;
      applyFiltersAndRender();
    });
    el("filterFormat").addEventListener("change", (e) => {
      state.filters.format = e.target.value;
      applyFiltersAndRender();
    });
    el("filterSeason").addEventListener("change", (e) => {
      state.filters.season = e.target.value;
      applyFiltersAndRender();
    });
    el("verifiedToggle").addEventListener("click", () => {
      state.filters.verified = !state.filters.verified;
      applyFiltersAndRender();
    });
    el("resetFiltersBtn").addEventListener("click", resetFilters);

    el("filterTag").addEventListener("change", (e) => {
      state.filters.tag = e.target.value;
      applyFiltersAndRender();
    });
    el("sortSelect").addEventListener("change", (e) => {
      state.filters.sort = e.target.value;
      applyFiltersAndRender();
    });
    el("searchInput").addEventListener("input", (e) => {
      state.filters.search = e.target.value;
      applyFiltersAndRender();
    });

    el("printCvBtn").addEventListener("click", () => window.print());
  }

  async function init() {
    wireControls();
    await loadData();
    // Default to leather only if leather matches exist
    const hasLeather = state.allMatches.some((m) => m.ball_type === "leather");
    if (!hasLeather && state.allMatches.length > 0) {
      state.filters.ball_type = "all";
    }
    renderPreviewBanner();
    renderIdentity();
    populateSeasonOptions();
    renderTimeline();
    applyFiltersAndRender();
  }

  init();
})();
