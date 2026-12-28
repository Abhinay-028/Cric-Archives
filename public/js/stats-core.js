(function (global) {
  "use strict";

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeUrl(value) {
    if (!value) return "";
    const trimmed = String(value).trim();
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.href;
      }
    } catch {
      return "";
    }
    return "";
  }

  function oversToBalls(value) {
    if (value === null || value === undefined || String(value).trim() === "") return null;
    const s = String(value).trim();
    if (!/^\d+(\.\d+)?$/.test(s)) {
      throw new Error(`Invalid overs "${s}". Use whole overs or e.g. 3.4.`);
    }
    const parts = s.split(".");
    const whole = Number.parseInt(parts[0], 10);
    if (parts.length === 1) {
      if (whole > 100) throw new Error("Overs cannot exceed 100.");
      return whole * 6;
    }
    if (parts[1].length > 1) {
      throw new Error(`Invalid overs "${s}". Use only one ball digit (0–5) after the dot.`);
    }
    const extra = Number.parseInt(parts[1], 10);
    if (extra < 0 || extra > 5) {
      throw new Error(`Invalid overs "${s}". Ball digit must be 0–5.`);
    }
    const total = whole * 6 + extra;
    if (total > 600) throw new Error("Balls bowled cannot exceed 600.");
    return total;
  }

  function ballsToOvers(balls) {
    if (balls === null || balls === undefined || Number.isNaN(Number(balls))) return "0.0";
    const b = Math.max(0, Math.round(Number(balls)));
    return `${Math.floor(b / 6)}.${b % 6}`;
  }

  function normalizeText(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function isVerifiedMatch(m) {
    return typeof m.source === "string" && m.source.startsWith("cricheroes") && Boolean(m.proof_url);
  }

  function sourcePriority(source) {
    return typeof source === "string" && source.startsWith("cricheroes") ? 2 : 1;
  }

  function dedupeKey(m) {
    const opp = normalizeText(m.opponent);
    const b = Number(m.balls_bowled || 0);
    if (b > 0) {
      return `${m.date}|${opp}|bowl|${b}|${Number(m.wickets || 0)}|${Number(m.runs_conceded || 0)}`;
    }
    return `${m.date}|${opp}|bat|${Number(m.runs || 0)}|${m.balls_faced ?? "x"}|${Number(m.wickets || 0)}`;
  }

  function disciplineTargetEcon(format) {
    if (format === "Multi-Day") return 3.5;
    if (format === "One-Day") return 4.5;
    return 6.0;
  }

  function computeStats(matches) {
    const byKey = new Map();
    for (const m of matches) {
      const k = dedupeKey(m);
      const prev = byKey.get(k);
      if (!prev || sourcePriority(m.source) > sourcePriority(prev.source)) {
        byKey.set(k, m);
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

    const econBuckets = { under_5: 0, b_5_to_6_5: 0, b_6_5_to_8: 0, over_8: 0 };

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
        if (econ <= disciplineTargetEcon(m.format)) disciplineHits++;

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
      fielding: { catches, run_outs, stumpings },
      charts: { form: formSeries.slice(-12), cumulative: cumulativeSeries },
    };
  }

  function filterAndSort(matches, opts) {
    const ballType = (opts.ball_type || "all").toLowerCase();
    const level = (opts.level || "all").toLowerCase();
    const format = opts.format || "all";
    const season = opts.season || "all";
    const verifiedOnly = Boolean(opts.verified);
    const tag = (opts.tag || "all").toLowerCase();
    const search = normalizeText(opts.search || "");
    const sort = opts.sort || "newest";

    let out = matches.filter((m) => {
      if (ballType !== "all" && m.ball_type !== ballType) return false;
      if (level !== "all" && m.level !== level) return false;
      if (format !== "all" && m.format !== format) return false;
      if (verifiedOnly && !isVerifiedMatch(m)) return false;
      if (tag !== "all" && (m.highlight_tag || "").toLowerCase() !== tag) return false;
      if (season !== "all" && season !== "last10" && !String(m.date || "").startsWith(season)) return false;
      if (search) {
        const hay = normalizeText(
          `${m.opponent} ${m.tournament || ""} ${m.venue || ""} ${m.diary_note || ""} ${m.app_name || ""} ${m.date}`
        );
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    if (season === "last10") {
      out = out.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10);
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
      out.sort((a, b) => b.date.localeCompare(a.date) || String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
    }
    return out;
  }

  function formatShortDate(iso) {
    if (!iso) return "—";
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
    if (!m) return String(iso);
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const mo = Number.parseInt(m[2], 10);
    return `${Number.parseInt(m[3], 10)} ${months[mo - 1] || m[2]} ${m[1].slice(2)}`;
  }

  function relativeTime(iso) {
    if (!iso) return null;
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return null;
    const diffMs = Date.now() - dt.getTime();
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 30) return `${days}d ago`;
    return formatShortDate(iso);
  }

  function formatBowlingLine(m) {
    if (!m.bowled || !Number(m.balls_bowled || 0)) return "DNBowl";
    return `${m.wickets ?? 0}/${m.runs_conceded ?? 0} (${ballsToOvers(m.balls_bowled)})`;
  }

  function formatBattingLine(m) {
    if (!m.batted) return "DNB";
    const star = m.not_out ? "*" : "";
    const balls = m.balls_faced !== null && m.balls_faced !== undefined ? ` (${m.balls_faced})` : "";
    return `${m.runs ?? 0}${star}${balls}`;
  }

  function formatFieldingLine(m) {
    const parts = [];
    if (Number(m.catches || 0) > 0) parts.push(`${m.catches}c`);
    if (Number(m.run_outs || 0) > 0) parts.push(`${m.run_outs}ro`);
    if (Number(m.stumpings || 0) > 0) parts.push(`${m.stumpings}st`);
    return parts.length ? parts.join(" ") : "—";
  }

  global.StatsCore = {
    escapeHtml,
    safeUrl,
    oversToBalls,
    ballsToOvers,
    normalizeText,
    isVerifiedMatch,
    computeStats,
    filterAndSort,
    formatShortDate,
    relativeTime,
    formatBowlingLine,
    formatBattingLine,
    formatFieldingLine,
  };
})(window);
