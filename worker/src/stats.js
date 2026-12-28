import { safeHttpUrl } from "./auth.js";

export const VALID_SOURCES = new Set(["cricheroes_1", "cricheroes_2", "cricheroes_3", "manual"]);
export const VALID_FORMATS = new Set(["T20", "One-Day", "Custom", "Multi-Day"]);
export const VALID_LEVELS = new Set(["university", "club", "college", "friendly"]);
export const VALID_BALL_TYPES = new Set(["leather", "tennis", "soft"]);
export const VALID_RESULTS = new Set(["W", "L", "T", "NR"]);
export const VALID_HIGHLIGHTS = new Set(["best_spell", "milestone", "lesson"]);

export function oversToBalls(value) {
  if (value === null || value === undefined || value === "") return null;
  const s = String(value).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) {
    throw new Error(`Invalid overs format "${s}". Use e.g. 4, 3.4, or 0.5.`);
  }
  const parts = s.split(".");
  const whole = Number.parseInt(parts[0], 10);
  if (parts.length === 1) {
    if (whole > 100) throw new Error("Overs cannot exceed 100 in a single appearance.");
    return whole * 6;
  }
  const fracStr = parts[1];
  if (fracStr.length > 1) {
    throw new Error(`Invalid overs "${s}". Only one ball digit (0–5) is allowed after the decimal.`);
  }
  const extraBalls = Number.parseInt(fracStr, 10);
  if (extraBalls < 0 || extraBalls > 5) {
    throw new Error(`Invalid overs "${s}". Ball count after decimal must be between 0 and 5.`);
  }
  const total = whole * 6 + extraBalls;
  if (total > 600) throw new Error("Balls bowled cannot exceed 600 in a single appearance.");
  return total;
}

export function ballsToOvers(balls) {
  if (balls === null || balls === undefined || Number.isNaN(Number(balls))) return "0.0";
  const b = Math.max(0, Math.round(Number(balls)));
  return `${Math.floor(b / 6)}.${b % 6}`;
}

export function normalizeText(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function isVerifiedMatch(m) {
  return typeof m.source === "string" && m.source.startsWith("cricheroes") && Boolean(m.proof_url);
}

export function sourcePriority(source) {
  if (typeof source === "string" && source.startsWith("cricheroes")) return 2;
  return 1;
}

export function dedupeKey(m) {
  const opp = normalizeText(m.opponent);
  const b = Number(m.balls_bowled || 0);
  if (b > 0) {
    return `${m.date}|${opp}|bowl|${b}|${Number(m.wickets || 0)}|${Number(m.runs_conceded || 0)}`;
  }
  return `${m.date}|${opp}|bat|${Number(m.runs || 0)}|${m.balls_faced ?? "x"}|${Number(m.wickets || 0)}`;
}

function optInt(val, label, min = 0, max = 9999) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${label} must be a whole number between ${min} and ${max}.`);
  }
  return n;
}

function optBoolInt(val) {
  if (val === null || val === undefined || val === "") return null;
  return val === true || val === 1 || val === "1" || val === "true" ? 1 : 0;
}

function cleanStr(val, maxLen = 200) {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  if (!s) return null;
  return s.slice(0, maxLen);
}

function isValidIsoDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, mo, d] = s.split("-").map((x) => Number.parseInt(x, 10));
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function validateAndNormalizeMatch(raw, options = {}) {
  if (!raw || typeof raw !== "object") {
    throw new Error("Match payload must be a JSON object.");
  }

  const now = new Date().toISOString();
  const source = String(raw.source || options.defaultSource || "manual").trim();
  if (!VALID_SOURCES.has(source)) {
    throw new Error(`Invalid source "${source}".`);
  }

  const date = String(raw.date || "").trim();
  if (!isValidIsoDate(date)) {
    throw new Error(`Invalid date "${date}". Use YYYY-MM-DD.`);
  }

  const opponent = cleanStr(raw.opponent, 120);
  if (!opponent) {
    throw new Error("Opponent name is required.");
  }

  const format = String(raw.format || "T20").trim();
  if (!VALID_FORMATS.has(format)) {
    throw new Error(`Invalid format "${format}".`);
  }

  const level = String(raw.level || "club").trim().toLowerCase();
  if (!VALID_LEVELS.has(level)) {
    throw new Error(`Invalid level "${level}".`);
  }

  const ballType = String(raw.ball_type || "leather").trim().toLowerCase();
  if (!VALID_BALL_TYPES.has(ballType)) {
    throw new Error(`Invalid ball_type "${ballType}".`);
  }

  let result = cleanStr(raw.result, 10);
  if (result) {
    result = result.toUpperCase();
    if (!VALID_RESULTS.has(result)) {
      throw new Error(`Invalid result "${result}". Use W, L, T, or NR.`);
    }
  }

  const rawProof = raw.proof_url;
  const proofUrl = safeHttpUrl(rawProof);
  if (rawProof && String(rawProof).trim() && !proofUrl) {
    throw new Error("proof_url must be a valid http(s) URL.");
  }

  const rawPhoto = raw.photo_url;
  const photoUrl = safeHttpUrl(rawPhoto);
  if (rawPhoto && String(rawPhoto).trim() && !photoUrl) {
    throw new Error("photo_url must be a valid http(s) URL.");
  }

  // Batting (supports flat or nested raw.batting)
  const bat = raw.batting && typeof raw.batting === "object" ? raw.batting : raw;
  const batted = Boolean(bat.batted === true || bat.batted === 1 || bat.batted === "1" || bat.batted === "true") ? 1 : 0;
  let runs = null;
  let ballsFaced = null;
  let notOut = null;
  let fours = null;
  let sixes = null;
  let dismissal = null;

  if (batted) {
    runs = optInt(bat.runs ?? 0, "Batting runs", 0, 500);
    ballsFaced = optInt(bat.balls_faced ?? bat.balls, "Balls faced", 0, 1000);
    notOut = optBoolInt(bat.not_out ?? 0);
    fours = optInt(bat.fours, "Fours hit", 0, 125);
    sixes = optInt(bat.sixes, "Sixes hit", 0, 85);
    dismissal = cleanStr(bat.dismissal, 80) || (notOut ? "not out" : null);

    if ((fours ?? 0) * 4 + (sixes ?? 0) * 6 > runs) {
      throw new Error("Batting boundary runs (4s*4 + 6s*6) cannot exceed total runs scored.");
    }
    if (ballsFaced !== null && (fours ?? 0) + (sixes ?? 0) > ballsFaced) {
      throw new Error("Batting boundaries (4s + 6s) cannot exceed balls faced.");
    }
  }

  // Bowling (supports flat or nested raw.bowling; accepts overs OR integer balls_bowled)
  const bowl = raw.bowling && typeof raw.bowling === "object" ? raw.bowling : raw;
  const bowled = Boolean(bowl.bowled === true || bowl.bowled === 1 || bowl.bowled === "1" || bowl.bowled === "true") ? 1 : 0;
  let ballsBowled = null;
  let maidens = null;
  let runsConceded = null;
  let wickets = null;
  let dotBalls = null;
  let foursConceded = null;
  let sixesConceded = null;
  let wides = null;
  let noBalls = null;

  if (bowled) {
    if (bowl.balls_bowled !== undefined && bowl.balls_bowled !== null && bowl.balls_bowled !== "") {
      ballsBowled = optInt(bowl.balls_bowled, "Balls bowled", 0, 600);
    } else if (bowl.overs !== undefined && bowl.overs !== null && bowl.overs !== "") {
      ballsBowled = oversToBalls(bowl.overs);
    } else {
      throw new Error("Provide either balls_bowled or overs when bowled is checked.");
    }
    maidens = optInt(bowl.maidens ?? 0, "Maidens", 0, 100);
    runsConceded = optInt(bowl.runs_conceded ?? 0, "Runs conceded", 0, 500);
    wickets = optInt(bowl.wickets ?? 0, "Wickets", 0, 10);
    dotBalls = optInt(bowl.dot_balls, "Dot balls", 0, 600);
    foursConceded = optInt(bowl.fours_conceded, "Fours conceded", 0, 125);
    sixesConceded = optInt(bowl.sixes_conceded, "Sixes conceded", 0, 85);
    wides = optInt(bowl.wides, "Wides", 0, 100);
    noBalls = optInt(bowl.no_balls, "No-balls", 0, 100);

    if (maidens * 6 > ballsBowled) {
      throw new Error("Maidens cannot exceed total completed overs bowled.");
    }
    if (dotBalls !== null && dotBalls > ballsBowled) {
      throw new Error("Dot balls cannot exceed legal balls bowled.");
    }
    if ((foursConceded ?? 0) * 4 + (sixesConceded ?? 0) * 6 > runsConceded) {
      throw new Error("Conceded boundary runs (4s*4 + 6s*6) cannot exceed runs conceded.");
    }
  }

  // Fielding (supports flat or nested raw.fielding)
  const fld = raw.fielding && typeof raw.fielding === "object" ? raw.fielding : raw;
  const catches = optInt(fld.catches ?? 0, "Catches", 0, 20) ?? 0;
  const runOuts = optInt(fld.run_outs ?? 0, "Run outs", 0, 10) ?? 0;
  const stumpings = optInt(fld.stumpings ?? 0, "Stumpings", 0, 10) ?? 0;

  let highlightTag = cleanStr(raw.highlight_tag, 30);
  if (highlightTag) {
    highlightTag = highlightTag.toLowerCase();
    if (!VALID_HIGHLIGHTS.has(highlightTag)) {
      throw new Error(`Invalid highlight_tag "${highlightTag}".`);
    }
  }

  const uid =
    cleanStr(raw.uid, 80) ||
    (source === "manual"
      ? `man-${date.replace(/-/g, "")}-${crypto.randomUUID().slice(0, 8)}`
      : `ch-${crypto.randomUUID().slice(0, 12)}`);

  const defaultApp = source.startsWith("cricheroes") ? "CricHeroes" : "Manual Scorebook";

  return {
    uid,
    source,
    app_name: cleanStr(raw.app_name, 60) || defaultApp,
    proof_url: proofUrl,
    date,
    tournament: cleanStr(raw.tournament, 120),
    opponent,
    venue: cleanStr(raw.venue, 120),
    format,
    level,
    ball_type: ballType,
    result,
    batted,
    runs,
    balls_faced: ballsFaced,
    not_out: notOut,
    fours,
    sixes,
    dismissal,
    bowled,
    balls_bowled: ballsBowled,
    maidens,
    runs_conceded: runsConceded,
    wickets,
    dot_balls: dotBalls,
    fours_conceded: foursConceded,
    sixes_conceded: sixesConceded,
    wides,
    no_balls: noBalls,
    catches,
    run_outs: runOuts,
    stumpings,
    diary_note: cleanStr(raw.diary_note, 600),
    highlight_tag: highlightTag,
    photo_url: photoUrl,
    photo_caption: cleanStr(raw.photo_caption, 140),
    created_at: cleanStr(raw.created_at, 40) || now,
    updated_at: now,
  };
}

export function disciplineTargetEcon(format) {
  if (format === "Multi-Day") return 3.5;
  if (format === "One-Day") return 4.5;
  return 6.0;
}

export function computeStats(matches) {
  // Defensive deduplication at aggregation time (prefers verified CricHeroes over manual)
  const byKey = new Map();
  for (const m of matches) {
    const key = dedupeKey(m);
    const prev = byKey.get(key);
    if (!prev || sourcePriority(m.source) > sourcePriority(prev.source)) {
      byKey.set(key, m);
    }
  }
  const unique = Array.from(byKey.values()).sort((a, b) => a.date.localeCompare(b.date));

  let batInnings = 0;
  let notOuts = 0;
  let runsScored = 0;
  let srTrackedInnings = 0;
  let srRuns = 0;
  let srBalls = 0;
  let highestRuns = -1;
  let highestNotOut = false;
  let highestOpp = null;
  let highestDate = null;
  let fifties = 0;
  let hundreds = 0;
  let fours = 0;
  let sixes = 0;
  let boundaryTrackedInnings = 0;

  let bowlInnings = 0;
  let ballsBowled = 0;
  let maidens = 0;
  let runsConceded = 0;
  let wickets = 0;
  let threeW = 0;
  let fourW = 0;
  let fiveW = 0;
  let bestWkts = -1;
  let bestRuns = Infinity;
  let bestBalls = Infinity;
  let bestOpp = null;
  let bestDate = null;
  let bestUid = null;

  let dotTrackedSpells = 0;
  let dotSum = 0;
  let dotBallsDenom = 0;
  let disciplineHits = 0;
  let disciplineDenom = 0;

  const econBuckets = {
    under_5: 0,
    b_5_to_6_5: 0,
    b_6_5_to_8: 0,
    over_8: 0,
  };

  let catches = 0;
  let runOuts = 0;
  let stumpings = 0;
  let verifiedCount = 0;

  const formSeries = [];
  const cumulativeSeries = [];
  let runningWickets = 0;
  let runningRuns = 0;

  for (const m of unique) {
    if (isVerifiedMatch(m)) verifiedCount++;
    catches += Number(m.catches || 0);
    runOuts += Number(m.run_outs || 0);
    stumpings += Number(m.stumpings || 0);

    let matchEcon = null;
    let matchWkts = 0;

    if (m.batted === 1 || m.batted === true) {
      batInnings++;
      const r = Number(m.runs || 0);
      const no = m.not_out === 1 || m.not_out === true;
      runsScored += r;
      runningRuns += r;
      if (no) notOuts++;
      if (r >= 100) hundreds++;
      else if (r >= 50) fifties++;
      if (r > highestRuns || (r === highestRuns && no && !highestNotOut)) {
        highestRuns = r;
        highestNotOut = no;
        highestOpp = m.opponent;
        highestDate = m.date;
      }
      if (m.balls_faced !== null && m.balls_faced !== undefined && Number(m.balls_faced) > 0) {
        srTrackedInnings++;
        srRuns += r;
        srBalls += Number(m.balls_faced);
      }
      if (m.fours !== null && m.fours !== undefined && m.sixes !== null && m.sixes !== undefined) {
        boundaryTrackedInnings++;
        fours += Number(m.fours);
        sixes += Number(m.sixes);
      }
    }

    if ((m.bowled === 1 || m.bowled === true) && Number(m.balls_bowled || 0) > 0) {
      bowlInnings++;
      const b = Number(m.balls_bowled);
      const rc = Number(m.runs_conceded || 0);
      const w = Number(m.wickets || 0);
      const md = Number(m.maidens || 0);
      ballsBowled += b;
      runsConceded += rc;
      wickets += w;
      maidens += md;
      runningWickets += w;
      matchWkts = w;

      if (w >= 5) fiveW++;
      else if (w === 4) fourW++;
      else if (w === 3) threeW++;

      if (
        w > bestWkts ||
        (w === bestWkts && rc < bestRuns) ||
        (w === bestWkts && rc === bestRuns && b < bestBalls)
      ) {
        bestWkts = w;
        bestRuns = rc;
        bestBalls = b;
        bestOpp = m.opponent;
        bestDate = m.date;
        bestUid = m.uid;
      }

      const econ = rc / (b / 6);
      matchEcon = Number(econ.toFixed(2));
      disciplineDenom++;
      if (econ <= disciplineTargetEcon(m.format)) {
        disciplineHits++;
      }

      if (econ < 5.0) econBuckets.under_5++;
      else if (econ < 6.5) econBuckets.b_5_to_6_5++;
      else if (econ < 8.0) econBuckets.b_6_5_to_8++;
      else econBuckets.over_8++;

      if (m.dot_balls !== null && m.dot_balls !== undefined) {
        dotTrackedSpells++;
        dotSum += Number(m.dot_balls);
        dotBallsDenom += b;
      }
    }

    formSeries.push({
      uid: m.uid,
      date: m.date,
      opponent: m.opponent,
      format: m.format,
      wickets: matchWkts,
      economy: matchEcon,
      runs: m.batted ? Number(m.runs || 0) : null,
      balls_bowled: m.bowled ? Number(m.balls_bowled || 0) : 0,
      runs_conceded: m.bowled ? Number(m.runs_conceded || 0) : null,
      highlight_tag: m.highlight_tag || null,
    });

    cumulativeSeries.push({
      uid: m.uid,
      date: m.date,
      opponent: m.opponent,
      total_wickets: runningWickets,
      total_runs: runningRuns,
      highlight_tag: m.highlight_tag || null,
    });
  }

  const dismissals = batInnings - notOuts;
  const oversFloat = ballsBowled / 6;

  return {
    matches: unique.length,
    verified_matches: verifiedCount,
    manual_matches: unique.length - verifiedCount,
    batting: {
      innings: batInnings,
      not_outs: notOuts,
      runs: runsScored,
      highest: highestRuns >= 0 ? `${highestRuns}${highestNotOut ? "*" : ""}` : "—",
      highest_runs: highestRuns >= 0 ? highestRuns : null,
      highest_opponent: highestOpp,
      highest_date: highestDate,
      average: dismissals > 0 ? Number((runsScored / dismissals).toFixed(2)) : null,
      strike_rate: srBalls > 0 ? Number(((srRuns / srBalls) * 100).toFixed(2)) : null,
      sr_tracked_innings: srTrackedInnings,
      fifties,
      hundreds,
      fours: boundaryTrackedInnings > 0 ? fours : null,
      sixes: boundaryTrackedInnings > 0 ? sixes : null,
      boundary_tracked_innings: boundaryTrackedInnings,
    },
    bowling: {
      innings: bowlInnings,
      balls: ballsBowled,
      overs: ballsToOvers(ballsBowled),
      maidens,
      runs: runsConceded,
      wickets,
      wickets_per_match: bowlInnings > 0 ? Number((wickets / bowlInnings).toFixed(2)) : null,
      economy: oversFloat > 0 ? Number((runsConceded / oversFloat).toFixed(2)) : null,
      average: wickets > 0 ? Number((runsConceded / wickets).toFixed(2)) : null,
      strike_rate: wickets > 0 ? Number((ballsBowled / wickets).toFixed(2)) : null,
      best: bestWkts >= 0 ? `${bestWkts}/${bestRuns}` : "—",
      best_wickets: bestWkts >= 0 ? bestWkts : null,
      best_runs: bestWkts >= 0 ? bestRuns : null,
      best_overs: bestWkts >= 0 ? ballsToOvers(bestBalls) : null,
      best_opponent: bestOpp,
      best_date: bestDate,
      best_uid: bestUid,
      hauls: { three_w: threeW, four_w: fourW, five_w: fiveW },
      discipline_pct: disciplineDenom > 0 ? Number(((disciplineHits / disciplineDenom) * 100).toFixed(1)) : null,
      discipline_hits: disciplineHits,
      discipline_total: disciplineDenom,
      dot_ball_pct: dotBallsDenom > 0 ? Number(((dotSum / dotBallsDenom) * 100).toFixed(1)) : null,
      dot_balls_sum: dotTrackedSpells > 0 ? dotSum : null,
      dot_tracked_spells: dotTrackedSpells,
      econ_buckets: econBuckets,
    },
    fielding: {
      catches,
      run_outs: runOuts,
      stumpings,
    },
    charts: {
      form: formSeries.slice(-12),
      cumulative: cumulativeSeries,
    },
  };
}

export function filterAndSortMatches(matches, params) {
  const ballType = (params.get("ball_type") || "all").toLowerCase();
  const level = (params.get("level") || "all").toLowerCase();
  const format = params.get("format") || "all";
  const season = params.get("season") || "all";
  const verifiedOnly = params.get("verified") === "true" || params.get("verified") === "1";
  const tag = (params.get("tag") || "all").toLowerCase();
  const search = normalizeText(params.get("search") || "");
  const sort = params.get("sort") || "newest";

  let out = matches.filter((m) => {
    if (ballType !== "all" && m.ball_type !== ballType) return false;
    if (level !== "all" && m.level !== level) return false;
    if (format !== "all" && m.format !== format) return false;
    if (verifiedOnly && !isVerifiedMatch(m)) return false;
    if (tag !== "all" && (m.highlight_tag || "").toLowerCase() !== tag) return false;
    if (season !== "all" && season !== "last10") {
      if (!String(m.date || "").startsWith(season)) return false;
    }
    if (search) {
      const hay = normalizeText(
        `${m.opponent} ${m.tournament || ""} ${m.venue || ""} ${m.diary_note || ""} ${m.app_name || ""} ${m.date}`
      );
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  if (season === "last10") {
    out = out
      .slice()
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 10);
  }

  out = out.slice();
  if (sort === "oldest") {
    out.sort((a, b) => a.date.localeCompare(b.date));
  } else if (sort === "best_bowling") {
    out.sort((a, b) => {
      const wa = a.bowled ? Number(a.wickets || 0) : -1;
      const wb = b.bowled ? Number(b.wickets || 0) : -1;
      if (wb !== wa) return wb - wa;
      const ra = a.bowled ? Number(a.runs_conceded || 0) : Infinity;
      const rb = b.bowled ? Number(b.runs_conceded || 0) : Infinity;
      return ra - rb;
    });
  } else if (sort === "best_econ") {
    out.sort((a, b) => {
      const ea = a.bowled && a.balls_bowled > 0 ? a.runs_conceded / (a.balls_bowled / 6) : Infinity;
      const eb = b.bowled && b.balls_bowled > 0 ? b.runs_conceded / (b.balls_bowled / 6) : Infinity;
      return ea - eb;
    });
  } else if (sort === "highest_score") {
    out.sort((a, b) => {
      const ra = a.batted ? Number(a.runs || 0) : -1;
      const rb = b.batted ? Number(b.runs || 0) : -1;
      return rb - ra;
    });
  } else {
    out.sort((a, b) => b.date.localeCompare(a.date) || (b.updated_at || "").localeCompare(a.updated_at || ""));
  }

  return out;
}
