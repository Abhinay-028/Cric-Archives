import {
  getCorsHeaders,
  jsonResponse,
  errorResponse,
  isAdmin,
  isSyncClient,
  safeHttpUrl,
} from "./auth.js";
import {
  validateAndNormalizeMatch,
  computeStats,
  filterAndSortMatches,
  dedupeKey,
  sourcePriority,
} from "./stats.js";

function ghConfig(env) {
  return {
    owner: env.GH_OWNER || "Abhinay-028",
    repo: env.GH_REPO || "cricket-portfolio",
    workflow: env.GH_WORKFLOW || "sync_stats.yml",
    branch: env.GH_BRANCH || "main",
  };
}

function ghHeaders(env) {
  const { owner, repo } = ghConfig(env);
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
    "X-GitHub-Api-Version": "2026-03-10",
    "User-Agent": `${owner}/${repo}-worker`,
    "Content-Type": "application/json",
  };
}

async function readJsonBody(request) {
  try {
    return await request.json();
  } catch {
    throw new Error("Invalid JSON request body.");
  }
}

async function loadAllMatches(db) {
  const res = await db
    .prepare("SELECT * FROM matches ORDER BY date DESC, updated_at DESC")
    .all();
  return res.results || [];
}

async function insertMatch(db, m) {
  await db
    .prepare(
      `INSERT INTO matches (
        uid, source, app_name, proof_url, date, tournament, opponent, venue,
        format, level, ball_type, result,
        batted, runs, balls_faced, not_out, fours, sixes, dismissal,
        bowled, balls_bowled, maidens, runs_conceded, wickets, dot_balls,
        fours_conceded, sixes_conceded, wides, no_balls,
        catches, run_outs, stumpings,
        diary_note, highlight_tag, photo_url, photo_caption,
        created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?
      )`
    )
    .bind(
      m.uid, m.source, m.app_name, m.proof_url, m.date, m.tournament, m.opponent, m.venue,
      m.format, m.level, m.ball_type, m.result,
      m.batted, m.runs, m.balls_faced, m.not_out, m.fours, m.sixes, m.dismissal,
      m.bowled, m.balls_bowled, m.maidens, m.runs_conceded, m.wickets, m.dot_balls,
      m.fours_conceded, m.sixes_conceded, m.wides, m.no_balls,
      m.catches, m.run_outs, m.stumpings,
      m.diary_note, m.highlight_tag, m.photo_url, m.photo_caption,
      m.created_at, m.updated_at
    )
    .run();
}

async function updateMatch(db, uid, m) {
  await db
    .prepare(
      `UPDATE matches SET
        source = ?, app_name = ?, proof_url = ?, date = ?, tournament = ?, opponent = ?, venue = ?,
        format = ?, level = ?, ball_type = ?, result = ?,
        batted = ?, runs = ?, balls_faced = ?, not_out = ?, fours = ?, sixes = ?, dismissal = ?,
        bowled = ?, balls_bowled = ?, maidens = ?, runs_conceded = ?, wickets = ?, dot_balls = ?,
        fours_conceded = ?, sixes_conceded = ?, wides = ?, no_balls = ?,
        catches = ?, run_outs = ?, stumpings = ?,
        diary_note = ?, highlight_tag = ?, photo_url = ?, photo_caption = ?,
        updated_at = ?
      WHERE uid = ?`
    )
    .bind(
      m.source, m.app_name, m.proof_url, m.date, m.tournament, m.opponent, m.venue,
      m.format, m.level, m.ball_type, m.result,
      m.batted, m.runs, m.balls_faced, m.not_out, m.fours, m.sixes, m.dismissal,
      m.bowled, m.balls_bowled, m.maidens, m.runs_conceded, m.wickets, m.dot_balls,
      m.fours_conceded, m.sixes_conceded, m.wides, m.no_balls,
      m.catches, m.run_outs, m.stumpings,
      m.diary_note, m.highlight_tag, m.photo_url, m.photo_caption,
      m.updated_at,
      uid
    )
    .run();
}

function mergePreservingHumanFields(existing, incoming) {
  return {
    ...incoming,
    uid: existing.uid,
    created_at: existing.created_at || incoming.created_at,
    // Keep personal curation written in /admin unless incoming explicitly provides a value
    diary_note: incoming.diary_note ?? existing.diary_note,
    highlight_tag: incoming.highlight_tag ?? existing.highlight_tag,
    photo_url: incoming.photo_url ?? existing.photo_url,
    photo_caption: incoming.photo_caption ?? existing.photo_caption,
    // Keep optional tracked bowling/batting fields if scraper returned NULL
    dot_balls: incoming.dot_balls ?? existing.dot_balls,
    fours_conceded: incoming.fours_conceded ?? existing.fours_conceded,
    sixes_conceded: incoming.sixes_conceded ?? existing.sixes_conceded,
    wides: incoming.wides ?? existing.wides,
    no_balls: incoming.no_balls ?? existing.no_balls,
    fours: incoming.fours ?? existing.fours,
    sixes: incoming.sixes ?? existing.sixes,
    balls_faced: incoming.balls_faced ?? existing.balls_faced,
    venue: incoming.venue ?? existing.venue,
    tournament: incoming.tournament ?? existing.tournament,
  };
}

function parseAccountRow(row) {
  let displayNames = [];
  try {
    displayNames = JSON.parse(row.display_names_json || "[]");
    if (!Array.isArray(displayNames)) displayNames = [];
  } catch {
    displayNames = [];
  }
  return {
    id: row.id,
    label: row.label,
    display_names: displayNames,
    profile_url: row.profile_url || "",
    matches_url: row.matches_url || "",
    enabled: Boolean(row.enabled),
    last_synced_at: row.last_synced_at || null,
    last_status: row.last_status || null,
    last_found_count: row.last_found_count ?? 0,
    last_added_count: row.last_added_count ?? 0,
  };
}

async function handleGetProfile(env, cors) {
  const profile = await env.DB.prepare("SELECT * FROM profile WHERE id = 1").first();
  const milestonesRes = await env.DB.prepare(
    "SELECT id, sort_order, date_label, title, subtitle, detail, tag FROM milestones ORDER BY sort_order ASC, id ASC"
  ).all();
  const accountsRes = await env.DB.prepare(
    "SELECT * FROM cricheroes_accounts ORDER BY id ASC"
  ).all();
  const lastSync = await env.DB.prepare(
    "SELECT ran_at, status, added_count, found_count, account_label FROM sync_runs WHERE status IN ('ok','empty') ORDER BY id DESC LIMIT 1"
  ).first();
  const lastMatch = await env.DB.prepare(
    "SELECT date, updated_at FROM matches ORDER BY date DESC, updated_at DESC LIMIT 1"
  ).first();

  return jsonResponse(
    {
      profile: profile || null,
      milestones: milestonesRes.results || [],
      accounts: (accountsRes.results || []).map(parseAccountRow),
      freshness: {
        last_synced_at: lastSync?.ran_at || null,
        last_sync_status: lastSync?.status || null,
        last_match_date: lastMatch?.date || null,
        last_updated_at: lastMatch?.updated_at || null,
      },
    },
    200,
    cors
  );
}

async function handlePutProfile(request, env, cors) {
  if (!(await isAdmin(request, env))) return errorResponse("Unauthorized", 401, cors);
  let body;
  try {
    body = await readJsonBody(request);
  } catch (err) {
    return errorResponse(err.message, 400, cors);
  }

  const now = new Date().toISOString();
  const fullName = String(body.full_name || "Puranam Abhinay").trim().slice(0, 100);
  const displayName = String(body.display_name || fullName).trim().slice(0, 80);
  const headline = String(body.headline || "").trim().slice(0, 160);
  const role = String(body.role || "Spinner").trim().slice(0, 60);
  const bowlingStyle = String(body.bowling_style || "").trim().slice(0, 80);
  const battingHand = String(body.batting_hand || "").trim().slice(0, 60);
  const location = String(body.location || "").trim().slice(0, 120);
  const institution = String(body.institution || "").trim().slice(0, 140);
  const bio = String(body.bio || "").trim().slice(0, 800);
  const motto = String(body.motto || "").trim().slice(0, 180);
  const avatarUrl = safeHttpUrl(body.avatar_url) || "";
  const githubUrl = safeHttpUrl(body.github_url) || "";
  const linkedinUrl = safeHttpUrl(body.linkedin_url) || "";

  await env.DB.prepare(
    `UPDATE profile SET
      full_name = ?, display_name = ?, headline = ?, role = ?,
      bowling_style = ?, batting_hand = ?, location = ?, institution = ?,
      bio = ?, motto = ?, avatar_url = ?, github_url = ?, linkedin_url = ?, updated_at = ?
     WHERE id = 1`
  )
    .bind(
      fullName, displayName, headline, role,
      bowlingStyle, battingHand, location, institution,
      bio, motto, avatarUrl, githubUrl, linkedinUrl, now
    )
    .run();

  const updated = await env.DB.prepare("SELECT * FROM profile WHERE id = 1").first();
  return jsonResponse({ ok: true, profile: updated }, 200, cors);
}

async function handlePutAccounts(request, env, cors) {
  if (!(await isAdmin(request, env))) return errorResponse("Unauthorized", 401, cors);
  let body;
  try {
    body = await readJsonBody(request);
  } catch (err) {
    return errorResponse(err.message, 400, cors);
  }

  const list = Array.isArray(body.accounts) ? body.accounts : [];
  const allowedIds = new Set(["cricheroes_1", "cricheroes_2", "cricheroes_3"]);

  for (const acc of list) {
    if (!allowedIds.has(acc.id)) continue;
    const label = String(acc.label || acc.id).trim().slice(0, 60);
    const profileUrl = safeHttpUrl(acc.profile_url) || "";
    let matchesUrl = safeHttpUrl(acc.matches_url) || "";
    if (!matchesUrl && profileUrl && profileUrl.includes("cricheroes.com/player-profile/")) {
      matchesUrl = profileUrl.replace(/\/+$/, "").replace(/\/(stats|matches|overview)$/i, "") + "/matches";
    }
    const rawNames = Array.isArray(acc.display_names)
      ? acc.display_names
      : String(acc.display_names || "").split(",");
    const names = rawNames.map((n) => String(n).trim()).filter(Boolean).slice(0, 10);
    const enabled = acc.enabled && profileUrl ? 1 : 0;

    await env.DB.prepare(
      `UPDATE cricheroes_accounts
       SET label = ?, display_names_json = ?, profile_url = ?, matches_url = ?, enabled = ?
       WHERE id = ?`
    )
      .bind(label, JSON.stringify(names), profileUrl, matchesUrl, enabled, acc.id)
      .run();
  }

  const updated = await env.DB.prepare("SELECT * FROM cricheroes_accounts ORDER BY id ASC").all();
  return jsonResponse({ ok: true, accounts: (updated.results || []).map(parseAccountRow) }, 200, cors);
}

async function handleGetMatches(request, env, cors) {
  const url = new URL(request.url);
  const all = await loadAllMatches(env.DB);
  const filtered = filterAndSortMatches(all, url.searchParams);
  const seasons = Array.from(new Set(all.map((m) => String(m.date || "").slice(0, 4)).filter(Boolean))).sort().reverse();
  return jsonResponse(
    {
      total: all.length,
      count: filtered.length,
      seasons,
      matches: filtered,
    },
    200,
    cors
  );
}

async function handleGetStats(request, env, cors) {
  const url = new URL(request.url);
  const all = await loadAllMatches(env.DB);
  const filtered = filterAndSortMatches(all, url.searchParams);
  const stats = computeStats(filtered);
  return jsonResponse({ total_in_db: all.length, ...stats }, 200, cors);
}

async function handleCreateMatch(request, env, cors) {
  if (!(await isAdmin(request, env))) return errorResponse("Unauthorized", 401, cors);
  let raw;
  try {
    raw = await readJsonBody(request);
  } catch (err) {
    return errorResponse(err.message, 400, cors);
  }

  let normalized;
  try {
    normalized = validateAndNormalizeMatch(raw, { defaultSource: "manual" });
  } catch (err) {
    return errorResponse(err.message, 400, cors);
  }

  // Deduplication check unless user explicitly sends force: true
  if (!raw.force) {
    const existingAll = await loadAllMatches(env.DB);
    const key = dedupeKey(normalized);
    const dup = existingAll.find((m) => dedupeKey(m) === key || m.uid === normalized.uid);
    if (dup) {
      return jsonResponse(
        {
          error: `Possible duplicate match found (${dup.date} vs ${dup.opponent}, source: ${dup.source}).`,
          duplicate: dup,
        },
        409,
        cors
      );
    }
  }

  await insertMatch(env.DB, normalized);
  return jsonResponse({ ok: true, match: normalized }, 201, cors);
}

async function handlePatchMatch(request, env, cors, uid) {
  if (!(await isAdmin(request, env))) return errorResponse("Unauthorized", 401, cors);
  const existing = await env.DB.prepare("SELECT * FROM matches WHERE uid = ?").bind(uid).first();
  if (!existing) return errorResponse("Match not found.", 404, cors);

  let raw;
  try {
    raw = await readJsonBody(request);
  } catch (err) {
    return errorResponse(err.message, 400, cors);
  }

  let normalized;
  try {
    normalized = validateAndNormalizeMatch(
      { ...existing, ...raw, uid, created_at: existing.created_at },
      { defaultSource: existing.source }
    );
  } catch (err) {
    return errorResponse(err.message, 400, cors);
  }

  await updateMatch(env.DB, uid, normalized);
  return jsonResponse({ ok: true, match: normalized }, 200, cors);
}

async function handleDeleteMatch(request, env, cors, uid) {
  if (!(await isAdmin(request, env))) return errorResponse("Unauthorized", 401, cors);
  const existing = await env.DB.prepare("SELECT uid FROM matches WHERE uid = ?").bind(uid).first();
  if (!existing) return errorResponse("Match not found.", 404, cors);
  await env.DB.prepare("DELETE FROM matches WHERE uid = ?").bind(uid).run();
  return jsonResponse({ ok: true, deleted: uid }, 200, cors);
}

async function handleSyncConfig(request, env, cors) {
  if (!(await isSyncClient(request, env))) return errorResponse("Unauthorized", 401, cors);
  const accountsRes = await env.DB.prepare("SELECT * FROM cricheroes_accounts ORDER BY id ASC").all();
  const knownUidsRes = await env.DB.prepare(
    "SELECT uid, proof_url FROM matches WHERE source LIKE 'cricheroes%'"
  ).all();
  return jsonResponse(
    {
      accounts: (accountsRes.results || []).map(parseAccountRow),
      known_uids: (knownUidsRes.results || []).map((r) => r.uid),
      known_urls: (knownUidsRes.results || []).map((r) => r.proof_url).filter(Boolean),
    },
    200,
    cors
  );
}

async function handleSyncIngest(request, env, cors) {
  if (!(await isSyncClient(request, env))) return errorResponse("Unauthorized", 401, cors);
  let body;
  try {
    body = await readJsonBody(request);
  } catch (err) {
    return errorResponse(err.message, 400, cors);
  }

  const now = new Date().toISOString();
  const runUrl = safeHttpUrl(body.run_url) || null;
  const incomingMatches = Array.isArray(body.matches) ? body.matches : [];
  const accountReports = Array.isArray(body.reports) ? body.reports : [];

  const existingAll = await loadAllMatches(env.DB);
  const byUid = new Map(existingAll.map((m) => [m.uid, m]));
  const byKey = new Map(existingAll.map((m) => [dedupeKey(m), m]));

  let added = 0;
  let updated = 0;
  let skipped = 0;
  const errors = [];

  for (const raw of incomingMatches) {
    let normalized;
    try {
      normalized = validateAndNormalizeMatch(raw, { defaultSource: raw.source || "cricheroes_1" });
    } catch (err) {
      errors.push({ uid: raw?.uid || null, opponent: raw?.opponent || null, error: err.message });
      continue;
    }

    const existingByUid = byUid.get(normalized.uid);
    const key = dedupeKey(normalized);
    const existingByKey = byKey.get(key);

    if (existingByUid) {
      const merged = mergePreservingHumanFields(existingByUid, normalized);
      await updateMatch(env.DB, existingByUid.uid, merged);
      byUid.set(existingByUid.uid, merged);
      byKey.set(key, merged);
      updated++;
      continue;
    }

    if (existingByKey) {
      if (sourcePriority(normalized.source) > sourcePriority(existingByKey.source)) {
        // Upgrade manual entry to verified CricHeroes entry while preserving human diary notes!
        const merged = mergePreservingHumanFields(existingByKey, normalized);
        await updateMatch(env.DB, existingByKey.uid, merged);
        byUid.set(existingByKey.uid, merged);
        byKey.set(key, merged);
        updated++;
      } else {
        skipped++;
      }
      continue;
    }

    await insertMatch(env.DB, normalized);
    byUid.set(normalized.uid, normalized);
    byKey.set(key, normalized);
    added++;
  }

  // Record per-account sync run logs (fail-closed: blocked/error runs never wipe data)
  const validStatuses = new Set(["ok", "blocked", "error", "skipped", "empty"]);
  for (const r of accountReports) {
    const status = validStatuses.has(r.status) ? r.status : "error";
    const foundCount = Number.isInteger(r.found_count) ? r.found_count : 0;
    const addedCount = Number.isInteger(r.added_count) ? r.added_count : added;
    const updatedCount = Number.isInteger(r.updated_count) ? r.updated_count : 0;
    const skippedCount = Number.isInteger(r.skipped_count) ? r.skipped_count : 0;
    const accountId = typeof r.account_id === "string" ? r.account_id : null;
    const accountLabel = String(r.account_label || accountId || "Sync").slice(0, 80);
    const note = r.note ? String(r.note).slice(0, 400) : null;

    await env.DB.prepare(
      `INSERT INTO sync_runs (
        account_id, account_label, ran_at, found_count, added_count, updated_count, skipped_count, status, note, run_url
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(accountId, accountLabel, now, foundCount, addedCount, updatedCount, skippedCount, status, note, runUrl)
      .run();

    if (accountId && ["cricheroes_1", "cricheroes_2", "cricheroes_3"].includes(accountId)) {
      await env.DB.prepare(
        `UPDATE cricheroes_accounts
         SET last_synced_at = ?, last_status = ?, last_found_count = ?, last_added_count = ?
         WHERE id = ?`
      )
        .bind(now, status, foundCount, addedCount, accountId)
        .run();
    }
  }

  if (accountReports.length === 0) {
    await env.DB.prepare(
      `INSERT INTO sync_runs (account_id, account_label, ran_at, found_count, added_count, updated_count, skipped_count, status, note, run_url)
       VALUES (NULL, 'Batch Sync', ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        now,
        incomingMatches.length,
        added,
        updated,
        skipped,
        errors.length ? "error" : "ok",
        errors.length ? `${errors.length} rows rejected` : null,
        runUrl
      )
      .run();
  }

  return jsonResponse({ ok: true, added, updated, skipped, rejected: errors }, 200, cors);
}

async function handleTriggerSync(request, env, cors) {
  if (!(await isAdmin(request, env))) return errorResponse("Unauthorized", 401, cors);
  if (!env.GITHUB_DISPATCH_TOKEN) {
    return errorResponse("GITHUB_DISPATCH_TOKEN secret is not configured on this Worker.", 503, cors);
  }

  const { owner, repo, workflow, branch } = ghConfig(env);

  // Prevent starting a second run if one is already queued or running
  const activeRes = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${workflow}/runs?per_page=1`,
    { headers: ghHeaders(env) }
  );
  if (activeRes.ok) {
    const { workflow_runs = [] } = await activeRes.json();
    const latest = workflow_runs[0];
    if (latest && latest.status !== "completed") {
      return jsonResponse(
        {
          already_running: true,
          run_id: latest.id,
          status: latest.status,
          run_url: latest.html_url,
        },
        202,
        cors
      );
    }
  }

  const ghRes = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${workflow}/dispatches`,
    {
      method: "POST",
      headers: ghHeaders(env),
      body: JSON.stringify({
        ref: branch,
        return_run_details: true,
      }),
    }
  );

  if (ghRes.status !== 200 && ghRes.status !== 204) {
    const detail = await ghRes.text();
    return errorResponse("GitHub workflow dispatch failed.", 502, cors, detail.slice(0, 300));
  }

  const data = ghRes.status === 200 ? await ghRes.json() : {};
  return jsonResponse(
    {
      already_running: false,
      run_id: data.workflow_run_id ?? null,
      status: "queued",
      run_url: data.html_url ?? `https://github.com/${owner}/${repo}/actions/workflows/${workflow}`,
    },
    202,
    cors
  );
}

async function handleSyncStatus(request, env, cors) {
  if (!(await isAdmin(request, env))) return errorResponse("Unauthorized", 401, cors);
  if (!env.GITHUB_DISPATCH_TOKEN) {
    return errorResponse("GITHUB_DISPATCH_TOKEN secret is not configured.", 503, cors);
  }

  const url = new URL(request.url);
  const runId = url.searchParams.get("run_id") || "";
  if (!/^\d+$/.test(runId)) {
    return errorResponse("Invalid run_id.", 400, cors);
  }

  const { owner, repo } = ghConfig(env);
  const ghRes = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/actions/runs/${runId}`,
    { headers: ghHeaders(env) }
  );
  if (!ghRes.ok) {
    return errorResponse("Could not read workflow run status from GitHub.", 502, cors);
  }

  const run = await ghRes.json();
  const recentLogs = await env.DB.prepare(
    "SELECT id, account_id, account_label, ran_at, found_count, added_count, updated_count, skipped_count, status, note, run_url FROM sync_runs ORDER BY id DESC LIMIT 5"
  ).all();

  return jsonResponse(
    {
      run_id: run.id,
      status: run.status,
      conclusion: run.conclusion,
      run_url: run.html_url,
      recent_logs: recentLogs.results || [],
    },
    200,
    cors
  );
}

async function handleAdminSyncRuns(request, env, cors) {
  if (!(await isAdmin(request, env))) return errorResponse("Unauthorized", 401, cors);
  const logs = await env.DB.prepare(
    "SELECT id, account_id, account_label, ran_at, found_count, added_count, updated_count, skipped_count, status, note, run_url FROM sync_runs ORDER BY id DESC LIMIT 25"
  ).all();
  return jsonResponse({ runs: logs.results || [] }, 200, cors);
}

async function handleAdminExport(request, env, cors) {
  if (!(await isAdmin(request, env))) return errorResponse("Unauthorized", 401, cors);
  const [profile, milestones, accounts, matches, syncRuns] = await Promise.all([
    env.DB.prepare("SELECT * FROM profile WHERE id = 1").first(),
    env.DB.prepare("SELECT * FROM milestones ORDER BY sort_order ASC, id ASC").all(),
    env.DB.prepare("SELECT * FROM cricheroes_accounts ORDER BY id ASC").all(),
    env.DB.prepare("SELECT * FROM matches ORDER BY date DESC").all(),
    env.DB.prepare("SELECT * FROM sync_runs ORDER BY id DESC LIMIT 100").all(),
  ]);
  return jsonResponse(
    {
      exported_at: new Date().toISOString(),
      profile,
      milestones: milestones.results || [],
      accounts: (accounts.results || []).map(parseAccountRow),
      matches: matches.results || [],
      sync_runs: syncRuns.results || [],
    },
    200,
    cors
  );
}

export default {
  async fetch(request, env) {
    const cors = getCorsHeaders(request, env);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    if (!env.DB) {
      return errorResponse("D1 database binding (DB) is not configured.", 500, cors);
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const method = request.method.toUpperCase();

    try {
      // Public routes
      if (method === "GET" && path === "/api/health") {
        const countRow = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM matches").first();
        return jsonResponse({ ok: true, db: "connected", matches: countRow?.cnt ?? 0 }, 200, cors);
      }
      if (method === "GET" && path === "/api/profile") {
        return await handleGetProfile(env, cors);
      }
      if (method === "GET" && path === "/api/matches") {
        return await handleGetMatches(request, env, cors);
      }
      if (method === "GET" && path === "/api/stats") {
        return await handleGetStats(request, env, cors);
      }

      // Admin routes (Bearer ADMIN_KEY)
      if (method === "PUT" && path === "/api/profile") {
        return await handlePutProfile(request, env, cors);
      }
      if (method === "PUT" && path === "/api/accounts") {
        return await handlePutAccounts(request, env, cors);
      }
      if (method === "POST" && path === "/api/matches") {
        return await handleCreateMatch(request, env, cors);
      }
      if (path.startsWith("/api/matches/")) {
        const uid = decodeURIComponent(path.slice("/api/matches/".length));
        if (!uid) return errorResponse("Missing match uid.", 400, cors);
        if (method === "PATCH") return await handlePatchMatch(request, env, cors, uid);
        if (method === "DELETE") return await handleDeleteMatch(request, env, cors, uid);
      }
      if (method === "POST" && path === "/api/sync/trigger") {
        return await handleTriggerSync(request, env, cors);
      }
      if (method === "GET" && path === "/api/sync/status") {
        return await handleSyncStatus(request, env, cors);
      }
      if (method === "GET" && path === "/api/admin/sync-runs") {
        return await handleAdminSyncRuns(request, env, cors);
      }
      if (method === "GET" && path === "/api/admin/export") {
        return await handleAdminExport(request, env, cors);
      }

      // GitHub Actions Sync client routes (Bearer SYNC_SECRET)
      if (method === "GET" && path === "/api/sync/config") {
        return await handleSyncConfig(request, env, cors);
      }
      if (method === "POST" && path === "/api/sync") {
        return await handleSyncIngest(request, env, cors);
      }

      return errorResponse(`Route not found: ${method} ${path}`, 404, cors);
    } catch (err) {
      return errorResponse("Internal server error.", 500, cors, String(err?.message || err));
    }
  },
};
