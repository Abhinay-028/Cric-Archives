#!/usr/bin/env python3
"""
Multi-account CricHeroes sync worker for Abhinay-028/cricket-portfolio.

- Pulls only Abhinay's personal match line (no full scorecards stored).
- Handles up to 3 CricHeroes accounts with multiple display-name aliases.
- Fail-closed: if CricHeroes blocks or returns unexpected empty data, logs status
  ('blocked' / 'error') to the Worker without wiping any existing D1 records.
- Supports:
    python scripts/sync_cricheroes.py                   # Full sync via Worker API
    python scripts/sync_cricheroes.py --dry-run         # Scrape & print without POSTing
    python scripts/sync_cricheroes.py --inspect <URL>   # Dump one scorecard's JSON & tables locally
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

try:
    import requests
except ImportError:
    requests = None

CONFIG_PATH = Path(__file__).resolve().parent.parent / "config" / "profiles.json"

MONTH_MAP = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}


# ---------------------------------------------------------------------------
# Pure math, normalization, validation & deduplication
# ---------------------------------------------------------------------------

def normalize_text(value: str | None) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(value or "").lower()).strip()


def overs_to_balls(overs_val: Any) -> int | None:
    if overs_val is None or str(overs_val).strip() in ("", "-", "—"):
        return None
    s = str(overs_val).strip()
    if not re.match(r"^\d+(\.\d+)?$", s):
        raise ValueError(f"Invalid overs format: {s!r}")
    if "." not in s:
        whole = int(s)
        if whole > 100:
            raise ValueError(f"Overs too large: {s!r}")
        return whole * 6
    whole_s, frac_s = s.split(".", 1)
    if len(frac_s) > 1 or int(frac_s) > 5:
        raise ValueError(f"Invalid ball digit in overs: {s!r}")
    total = int(whole_s) * 6 + int(frac_s)
    if total > 600:
        raise ValueError(f"Balls bowled too large: {total}")
    return total


def balls_to_overs(balls: int | None) -> str:
    if balls is None or balls < 0:
        return "0.0"
    return f"{balls // 6}.{balls % 6}"


def opt_int(val: Any) -> int | None:
    if val is None or str(val).strip() in ("", "-", "—", "null", "None"):
        return None
    cleaned = re.sub(r"[^\d-]", "", str(val).strip())
    if not cleaned or cleaned == "-":
        return None
    return int(cleaned)


def parse_date_to_iso(raw: str | None) -> str | None:
    if not raw:
        return None
    s = str(raw).strip()
    m_iso = re.search(r"(\d{4})-(\d{2})-(\d{2})", s)
    if m_iso:
        return f"{m_iso.group(1)}-{m_iso.group(2)}-{m_iso.group(3)}"

    # e.g., "28 Jan 2026" or "28 Jan, 2026"
    m_dmy = re.search(r"(\d{1,2})\s+([A-Za-z]{3,9}),?\s+(\d{4})", s)
    if m_dmy:
        day, mon_s, yr = int(m_dmy.group(1)), m_dmy.group(2).lower(), int(m_dmy.group(3))
        if mon_s in MONTH_MAP:
            return f"{yr:04d}-{MONTH_MAP[mon_s]:02d}-{day:02d}"

    # e.g., "Jan 28, 2026"
    m_mdy = re.search(r"([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})", s)
    if m_mdy:
        mon_s, day, yr = m_mdy.group(1).lower(), int(m_mdy.group(2)), int(m_mdy.group(3))
        if mon_s in MONTH_MAP:
            return f"{yr:04d}-{MONTH_MAP[mon_s]:02d}-{day:02d}"

    # e.g., "28/01/2026" or "28-01-2026"
    m_slash = re.search(r"(\d{1,2})[/-](\d{1,2})[/-](\d{4})", s)
    if m_slash:
        day, mo, yr = int(m_slash.group(1)), int(m_slash.group(2)), int(m_slash.group(3))
        if 1 <= mo <= 12 and 1 <= day <= 31:
            return f"{yr:04d}-{mo:02d}-{day:02d}"

    return None


def infer_ball_type(text: str) -> str:
    low = text.lower()
    if "tennis" in low or "soft ball" in low or "hard tennis" in low:
        return "tennis"
    if "soft" in low or "sponge" in low or "windball" in low:
        return "soft"
    return "leather"


def infer_format(overs_per_side: int | None, text: str = "") -> str:
    low = text.lower()
    if "multi" in low or "test" in low or "2-day" in low or "3-day" in low:
        return "Multi-Day"
    if overs_per_side is not None:
        if 25 <= overs_per_side <= 60:
            return "One-Day"
        if overs_per_side == 20:
            return "T20"
        return "Custom"
    if "one day" in low or "50 ov" in low or "40 ov" in low or "30 ov" in low:
        return "One-Day"
    if "t20" in low or "20 ov" in low:
        return "T20"
    return "T20"


def infer_level(tournament: str | None) -> str:
    low = (tournament or "").lower()
    if any(k in low for k in ("university", "inter-uni", "south zone", "jntu", "aiu")):
        return "university"
    if any(k in low for k in ("college", "campus", "rpl", "raghu", "department", "hostel")):
        return "college"
    if any(k in low for k in ("friendly", "practice", "net match", "intra")):
        return "friendly"
    return "club"


def name_matches(candidate: str | None, aliases: list[str]) -> bool:
    cand = normalize_text(candidate)
    if not cand:
        return False
    cand_tokens = set(cand.split())
    for alias in aliases:
        al = normalize_text(alias)
        if not al:
            continue
        if cand == al:
            return True
        # Require full alias phrase match for single-word aliases; allow token match for multi-word
        al_tokens = al.split()
        if len(al_tokens) >= 2 and set(al_tokens).issubset(cand_tokens):
            return True
        if len(al_tokens) == 1 and len(al) >= 5 and al in cand_tokens:
            return True
    return False


def extract_match_id_from_url(url: str) -> str:
    m = re.search(r"/scorecard/(\d+)", url)
    if m:
        return m.group(1)
    digest = hashlib.sha1(url.encode("utf-8")).hexdigest()[:10]
    return digest


def dedupe_key(m: dict[str, Any]) -> str:
    opp = normalize_text(m.get("opponent"))
    b = int(m.get("balls_bowled") or 0)
    if b > 0:
        return f"{m.get('date','')}|{opp}|bowl|{b}|{int(m.get('wickets') or 0)}|{int(m.get('runs_conceded') or 0)}"
    return f"{m.get('date','')}|{opp}|bat|{int(m.get('runs') or 0)}|{m.get('balls_faced') or 'x'}|{int(m.get('wickets') or 0)}"


def validate_match(m: dict[str, Any]) -> list[str]:
    errs: list[str] = []
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", str(m.get("date", ""))):
        errs.append("Invalid or missing date (expected YYYY-MM-DD).")
    if not str(m.get("opponent", "")).strip():
        errs.append("Missing opponent.")
    if m.get("batted"):
        r = int(m.get("runs") or 0)
        bf = m.get("balls_faced")
        f4 = m.get("fours") or 0
        s6 = m.get("sixes") or 0
        if f4 * 4 + s6 * 6 > r:
            errs.append("Batting boundary runs exceed total runs.")
        if bf is not None and f4 + s6 > bf:
            errs.append("Batting boundaries exceed balls faced.")
    if m.get("bowled"):
        b = m.get("balls_bowled")
        if b is None or b < 0 or b > 600:
            errs.append("Invalid balls_bowled.")
        else:
            md = int(m.get("maidens") or 0)
            rc = int(m.get("runs_conceded") or 0)
            wk = int(m.get("wickets") or 0)
            dots = m.get("dot_balls")
            f4c = m.get("fours_conceded") or 0
            s6c = m.get("sixes_conceded") or 0
            if wk < 0 or wk > 10:
                errs.append("Wickets out of range (0-10).")
            if md * 6 > b:
                errs.append("Maidens exceed completed overs.")
            if dots is not None and dots > b:
                errs.append("Dot balls exceed legal balls bowled.")
            if f4c * 4 + s6c * 6 > rc:
                errs.append("Conceded boundary runs exceed runs conceded.")
    return errs


# ---------------------------------------------------------------------------
# __NEXT_DATA__ & DOM scorecard parsers
# ---------------------------------------------------------------------------

def _iter_dicts(obj: Any):
    if isinstance(obj, dict):
        yield obj
        for v in obj.values():
            yield from _iter_dicts(v)
    elif isinstance(obj, list):
        for item in obj:
            yield from _iter_dicts(item)


def parse_next_data_scorecard(
    next_data: dict[str, Any],
    aliases: list[str],
    source_id: str,
    scorecard_url: str,
) -> dict[str, Any] | None:
    """
    Extracts personal appearance stats from a CricHeroes Next.js __NEXT_DATA__ JSON blob.
    Checks multiple field naming conventions used across CricHeroes web versions.
    """
    match_meta: dict[str, Any] = {}
    innings_list: list[dict[str, Any]] = []

    for d in _iter_dicts(next_data):
        if not match_meta and ("team_a" in d or "team_a_name" in d) and ("team_b" in d or "team_b_name" in d):
            match_meta = d
        if not innings_list and isinstance(d.get("scorecard"), list) and d["scorecard"]:
            first = d["scorecard"][0]
            if isinstance(first, dict) and ("batting" in first or "bowling" in first or "batters" in first):
                innings_list = d["scorecard"]
        if not innings_list and isinstance(d.get("innings"), list) and d["innings"]:
            first = d["innings"][0]
            if isinstance(first, dict) and ("batting" in first or "bowling" in first or "batters" in first):
                innings_list = d["innings"]

    if not innings_list and not match_meta:
        return None

    team_a = (
        match_meta.get("team_a_name")
        or (match_meta.get("team_a", {}).get("name") if isinstance(match_meta.get("team_a"), dict) else match_meta.get("team_a"))
        or ""
    )
    team_b = (
        match_meta.get("team_b_name")
        or (match_meta.get("team_b", {}).get("name") if isinstance(match_meta.get("team_b"), dict) else match_meta.get("team_b"))
        or ""
    )
    tournament = (
        match_meta.get("tournament_name")
        or (match_meta.get("tournament", {}).get("name") if isinstance(match_meta.get("tournament"), dict) else match_meta.get("tournament"))
        or ""
    )
    venue = (
        match_meta.get("ground_name")
        or match_meta.get("venue")
        or (match_meta.get("ground", {}).get("name") if isinstance(match_meta.get("ground"), dict) else None)
    )
    raw_date = (
        match_meta.get("match_start_time")
        or match_meta.get("start_date")
        or match_meta.get("match_date")
        or match_meta.get("date")
    )
    iso_date = parse_date_to_iso(str(raw_date)) if raw_date else None
    ball_type = infer_ball_type(str(match_meta.get("ball_type") or tournament or ""))
    overs_per_side = opt_int(match_meta.get("overs") or match_meta.get("match_overs"))
    match_format = infer_format(overs_per_side, str(match_meta.get("match_type") or tournament or ""))
    level = infer_level(tournament)

    batted = False
    runs = balls_faced = fours = sixes = None
    not_out = None
    dismissal = None
    my_team_name = ""

    bowled = False
    balls_bowled = maidens = runs_conceded = wickets = None
    dot_balls = fours_conceded = sixes_conceded = wides = no_balls = None

    catches = run_outs = stumpings = 0

    for inn in innings_list:
        inn_team = (
            inn.get("team_name")
            or (inn.get("team", {}).get("name") if isinstance(inn.get("team"), dict) else None)
            or ""
        )
        bat_rows = inn.get("batting") or inn.get("batters") or []
        bowl_rows = inn.get("bowling") or inn.get("bowlers") or []

        for row in bat_rows:
            if not isinstance(row, dict):
                continue
            p_name = row.get("name") or row.get("player_name") or (row.get("player", {}).get("name") if isinstance(row.get("player"), dict) else "")
            dis_text = str(row.get("how_to_out") or row.get("dismissal") or row.get("out_desc") or "").strip()

            # Count fielding credits mentioning our alias inside dismissal strings
            if dis_text:
                low_dis = dis_text.lower()
                for al in aliases:
                    al_norm = normalize_text(al)
                    if not al_norm or len(al_norm) < 4:
                        continue
                    if re.search(rf"\bc\s+(?:sub\s+)?{re.escape(al_norm)}\b", normalize_text(dis_text)):
                        catches += 1
                        break
                    if re.search(rf"\bst\s+{re.escape(al_norm)}\b", normalize_text(dis_text)):
                        stumpings += 1
                        break
                    if "run out" in low_dis and al_norm in normalize_text(dis_text):
                        run_outs += 1
                        break

            if name_matches(p_name, aliases):
                batted = True
                my_team_name = inn_team or my_team_name
                runs = opt_int(row.get("runs") if "runs" in row else row.get("r")) or 0
                balls_faced = opt_int(row.get("balls") if "balls" in row else row.get("balls_faced") or row.get("b"))
                fours = opt_int(row.get("fours") if "fours" in row else row.get("4s"))
                sixes = opt_int(row.get("sixes") if "sixes" in row else row.get("6s"))
                dismissal = dis_text or "not out"
                not_out = 1 if ("not out" in dismissal.lower() or dismissal == "*" or dismissal == "") else 0

        for row in bowl_rows:
            if not isinstance(row, dict):
                continue
            p_name = row.get("name") or row.get("player_name") or (row.get("player", {}).get("name") if isinstance(row.get("player"), dict) else "")
            if name_matches(p_name, aliases):
                raw_ov = row.get("overs") if "overs" in row else row.get("o")
                raw_balls = row.get("balls_bowled")
                b_cnt = opt_int(raw_balls) if raw_balls is not None else overs_to_balls(raw_ov)
                if b_cnt is not None and b_cnt > 0:
                    bowled = True
                    balls_bowled = (balls_bowled or 0) + b_cnt
                    maidens = (maidens or 0) + (opt_int(row.get("maidens") if "maidens" in row else row.get("m")) or 0)
                    runs_conceded = (runs_conceded or 0) + (opt_int(row.get("runs") if "runs" in row else row.get("runs_conceded") or row.get("r")) or 0)
                    wickets = (wickets or 0) + (opt_int(row.get("wickets") if "wickets" in row else row.get("w")) or 0)

                    d_val = opt_int(row.get("zeros") if "zeros" in row else row.get("dots") or row.get("dot_balls") or row.get("0s"))
                    if d_val is not None:
                        dot_balls = (dot_balls or 0) + d_val
                    fc_val = opt_int(row.get("fours") if "fours" in row else row.get("4s"))
                    if fc_val is not None:
                        fours_conceded = (fours_conceded or 0) + fc_val
                    sc_val = opt_int(row.get("sixes") if "sixes" in row else row.get("6s"))
                    if sc_val is not None:
                        sixes_conceded = (sixes_conceded or 0) + sc_val
                    wd_val = opt_int(row.get("wide") if "wide" in row else row.get("wides") or row.get("wd"))
                    if wd_val is not None:
                        wides = (wides or 0) + wd_val
                    nb_val = opt_int(row.get("noball") if "noball" in row else row.get("no_balls") or row.get("nb"))
                    if nb_val is not None:
                        no_balls = (no_balls or 0) + nb_val

    if not batted and not bowled and catches == 0 and run_outs == 0 and stumpings == 0:
        return None

    opponent = ""
    if my_team_name and team_a and team_b:
        if normalize_text(my_team_name) == normalize_text(team_a):
            opponent = team_b
        elif normalize_text(my_team_name) == normalize_text(team_b):
            opponent = team_a
    if not opponent:
        opponent = team_b or team_a or "Opponent XI"

    match_id = extract_match_id_from_url(scorecard_url)
    return {
        "uid": f"ch-{match_id}",
        "source": source_id,
        "app_name": "CricHeroes",
        "proof_url": scorecard_url,
        "date": iso_date or datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "tournament": tournament or None,
        "opponent": opponent,
        "venue": venue or None,
        "format": match_format,
        "level": level,
        "ball_type": ball_type,
        "result": None,
        "batted": int(batted),
        "runs": runs,
        "balls_faced": balls_faced,
        "not_out": not_out,
        "fours": fours,
        "sixes": sixes,
        "dismissal": dismissal,
        "bowled": int(bowled),
        "balls_bowled": balls_bowled,
        "maidens": maidens,
        "runs_conceded": runs_conceded,
        "wickets": wickets,
        "dot_balls": dot_balls,
        "fours_conceded": fours_conceded,
        "sixes_conceded": sixes_conceded,
        "wides": wides,
        "no_balls": no_balls,
        "catches": catches,
        "run_outs": run_outs,
        "stumpings": stumpings,
    }


def parse_dom_tables_scorecard(
    tables: list[dict[str, Any]],
    meta_text: str,
    aliases: list[str],
    source_id: str,
    scorecard_url: str,
) -> dict[str, Any] | None:
    """
    Fallback parser operating on normalized HTML tables extracted via Playwright:
    each table item = {"headers": [...], "rows": [[cell, ...], ...]}
    """
    batted = False
    runs = balls_faced = fours = sixes = None
    not_out = None
    dismissal = None

    bowled = False
    balls_bowled = maidens = runs_conceded = wickets = None
    dot_balls = fours_conceded = sixes_conceded = wides = no_balls = None

    catches = run_outs = stumpings = 0

    for tbl in tables:
        headers = [normalize_text(h) for h in tbl.get("headers", [])]
        rows = tbl.get("rows", [])
        if not headers or not rows:
            continue

        is_bowling = any(h in ("o", "ov", "overs") for h in headers) and any(h in ("w", "wkts", "wickets") for h in headers)
        is_batting = any(h in ("r", "runs") for h in headers) and any(h in ("b", "balls", "sr") for h in headers) and not is_bowling

        def col_idx(*candidates: str) -> int | None:
            for c in candidates:
                cn = normalize_text(c)
                if cn in headers:
                    return headers.index(cn)
            return None

        if is_batting:
            i_r = col_idx("r", "runs")
            i_b = col_idx("b", "balls")
            i_4 = col_idx("4s", "fours")
            i_6 = col_idx("6s", "sixes")
            for row in rows:
                if not row or len(row) < 2:
                    continue
                p_cell = str(row[0]).strip()
                dis_cell = str(row[1]).strip() if len(row) > 1 and not re.match(r"^\d+$", str(row[1]).strip()) else ""
                if name_matches(p_cell, aliases):
                    batted = True
                    runs = opt_int(row[i_r]) if i_r is not None and i_r < len(row) else 0
                    balls_faced = opt_int(row[i_b]) if i_b is not None and i_b < len(row) else None
                    fours = opt_int(row[i_4]) if i_4 is not None and i_4 < len(row) else None
                    sixes = opt_int(row[i_6]) if i_6 is not None and i_6 < len(row) else None
                    dismissal = dis_cell or "not out"
                    not_out = 1 if ("not out" in dismissal.lower() or dismissal == "*") else 0

        elif is_bowling:
            i_o = col_idx("o", "ov", "overs")
            i_m = col_idx("m", "maidens")
            i_r = col_idx("r", "runs")
            i_w = col_idx("w", "wkts", "wickets")
            i_0 = col_idx("0s", "dots", "dot balls")
            i_4 = col_idx("4s", "fours")
            i_6 = col_idx("6s", "sixes")
            i_wd = col_idx("wd", "wides")
            i_nb = col_idx("nb", "no balls")
            for row in rows:
                if not row or len(row) < 3:
                    continue
                p_cell = str(row[0]).strip()
                if name_matches(p_cell, aliases):
                    ov_raw = row[i_o] if i_o is not None and i_o < len(row) else None
                    b_cnt = overs_to_balls(ov_raw)
                    if b_cnt is not None and b_cnt > 0:
                        bowled = True
                        balls_bowled = (balls_bowled or 0) + b_cnt
                        maidens = (maidens or 0) + ((opt_int(row[i_m]) if i_m is not None and i_m < len(row) else None) or 0)
                        runs_conceded = (runs_conceded or 0) + ((opt_int(row[i_r]) if i_r is not None and i_r < len(row) else None) or 0)
                        wickets = (wickets or 0) + ((opt_int(row[i_w]) if i_w is not None and i_w < len(row) else None) or 0)
                        if i_0 is not None and i_0 < len(row):
                            dv = opt_int(row[i_0])
                            if dv is not None:
                                dot_balls = (dot_balls or 0) + dv
                        if i_4 is not None and i_4 < len(row):
                            fv = opt_int(row[i_4])
                            if fv is not None:
                                fours_conceded = (fours_conceded or 0) + fv
                        if i_6 is not None and i_6 < len(row):
                            sv = opt_int(row[i_6])
                            if sv is not None:
                                sixes_conceded = (sixes_conceded or 0) + sv
                        if i_wd is not None and i_wd < len(row):
                            wv = opt_int(row[i_wd])
                            if wv is not None:
                                wides = (wides or 0) + wv
                        if i_nb is not None and i_nb < len(row):
                            nv = opt_int(row[i_nb])
                            if nv is not None:
                                no_balls = (no_balls or 0) + nv

    if not batted and not bowled:
        return None

    iso_date = parse_date_to_iso(meta_text) or datetime.now(timezone.utc).strftime("%Y-%m-%d")
    match_id = extract_match_id_from_url(scorecard_url)

    # Best-effort opponent extraction from "<Team A> vs <Team B>"
    opponent = "Opponent XI"
    m_vs = re.search(r"([A-Za-z0-9 .'-]{2,40})\s+vs\.?\s+([A-Za-z0-9 .'-]{2,40})", meta_text, re.I)
    if m_vs:
        opponent = m_vs.group(2).strip()

    return {
        "uid": f"ch-{match_id}",
        "source": source_id,
        "app_name": "CricHeroes",
        "proof_url": scorecard_url,
        "date": iso_date,
        "tournament": None,
        "opponent": opponent,
        "venue": None,
        "format": infer_format(None, meta_text),
        "level": infer_level(meta_text),
        "ball_type": infer_ball_type(meta_text),
        "result": None,
        "batted": int(batted),
        "runs": runs,
        "balls_faced": balls_faced,
        "not_out": not_out,
        "fours": fours,
        "sixes": sixes,
        "dismissal": dismissal,
        "bowled": int(bowled),
        "balls_bowled": balls_bowled,
        "maidens": maidens,
        "runs_conceded": runs_conceded,
        "wickets": wickets,
        "dot_balls": dot_balls,
        "fours_conceded": fours_conceded,
        "sixes_conceded": sixes_conceded,
        "wides": wides,
        "no_balls": no_balls,
        "catches": catches,
        "run_outs": run_outs,
        "stumpings": stumpings,
    }


# ---------------------------------------------------------------------------
# Playwright live scraping helpers
# ---------------------------------------------------------------------------

def looks_blocked(title: str, body_text: str) -> bool:
    combined = f"{title}\n{body_text}".lower()
    markers = (
        "attention required",
        "verify you are human",
        "just a moment...",
        "access denied",
        "cf-browser-verification",
        "enable javascript and cookies",
    )
    return any(m in combined for m in markers)


def fetch_sync_config(api_base: str, sync_secret: str) -> tuple[list[dict[str, Any]], set[str], set[str]]:
    if requests is not None and api_base and sync_secret:
        url = f"{api_base.rstrip('/')}/api/sync/config"
        res = requests.get(
            url,
            headers={"Authorization": f"Bearer {sync_secret}"},
            timeout=20,
        )
        res.raise_for_status()
        payload = res.json()
        return (
            payload.get("accounts", []),
            set(payload.get("known_uids", [])),
            set(payload.get("known_urls", [])),
        )

    env_json = os.environ.get("CRICHEROES_PROFILES_JSON", "").strip()
    if env_json:
        return json.loads(env_json), set(), set()

    if CONFIG_PATH.exists():
        cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        return cfg.get("accounts", []), set(), set()

    return [], set(), set()


def scrape_account(page, account: dict[str, Any], known_urls: set[str], known_uids: set[str]):
    acc_id = account["id"]
    label = account.get("label") or acc_id
    aliases = account.get("display_names") or ["Puranam Abhinay", "Abhinay"]
    matches_url = (account.get("matches_url") or account.get("profile_url") or "").strip()

    if not account.get("enabled") or not matches_url:
        return [], {
            "account_id": acc_id,
            "account_label": label,
            "status": "skipped",
            "found_count": 0,
            "added_count": 0,
            "note": "Account disabled or profile URL not configured yet.",
        }

    if "cricheroes.com/player-profile/" in matches_url and not matches_url.rstrip("/").endswith("/matches"):
        matches_url = matches_url.rstrip("/").rsplit("/stats", 1)[0] + "/matches"

    print(f"[{label}] Visiting {matches_url} ...")
    page.goto(matches_url, wait_until="domcontentloaded", timeout=60000)
    page.wait_for_timeout(4500)

    title = page.title() or ""
    body_snippet = (page.inner_text("body") or "")[:1500]
    if looks_blocked(title, body_snippet):
        return [], {
            "account_id": acc_id,
            "account_label": label,
            "status": "blocked",
            "found_count": 0,
            "added_count": 0,
            "note": "Bot protection challenge detected. Existing D1 matches left untouched.",
        }

    links = page.eval_on_selector_all(
        "a[href*='/scorecard/']",
        "els => [...new Set(els.map(e => e.href))]",
    )
    print(f"[{label}] Found {len(links)} scorecard link(s).")

    if not links:
        return [], {
            "account_id": acc_id,
            "account_label": label,
            "status": "empty",
            "found_count": 0,
            "added_count": 0,
            "note": "No public scorecard links found on profile matches page.",
        }

    new_links = [
        lnk for lnk in links
        if lnk not in known_urls and f"ch-{extract_match_id_from_url(lnk)}" not in known_uids
    ]
    print(f"[{label}] {len(new_links)} new scorecard(s) to parse.")

    parsed_matches: list[dict[str, Any]] = []
    parse_errors = 0

    for link in new_links:
        try:
            page.goto(link, wait_until="domcontentloaded", timeout=60000)
            page.wait_for_timeout(3000)
            sc_title = page.title() or ""
            sc_body = (page.inner_text("body") or "")[:1500]
            if looks_blocked(sc_title, sc_body):
                print(f"[{label}] Blocked on scorecard {link}; stopping account safely.")
                return parsed_matches, {
                    "account_id": acc_id,
                    "account_label": label,
                    "status": "blocked",
                    "found_count": len(links),
                    "added_count": len(parsed_matches),
                    "note": "Blocked mid-sync while reading a scorecard.",
                }

            match_obj = None
            next_data_raw = page.evaluate(
                "() => document.getElementById('__NEXT_DATA__')?.textContent || null"
            )
            if next_data_raw:
                match_obj = parse_next_data_scorecard(
                    json.loads(next_data_raw), aliases, acc_id, link
                )

            if match_obj is None:
                tables = page.evaluate(
                    """() => [...document.querySelectorAll('table')].map(t => ({
                        headers: [...t.querySelectorAll('thead th, tr:first-child th')].map(c => c.innerText.trim()),
                        rows: [...t.querySelectorAll('tbody tr')].map(r => [...r.querySelectorAll('td, th')].map(c => c.innerText.trim()))
                    }))"""
                )
                meta_text = f"{sc_title}\n{(page.inner_text('body') or '')[:2000]}"
                match_obj = parse_dom_tables_scorecard(tables, meta_text, aliases, acc_id, link)

            if match_obj:
                errs = validate_match(match_obj)
                if errs:
                    print(f"[{label}] Skipped {link}: {errs}")
                    parse_errors += 1
                else:
                    parsed_matches.append(match_obj)
                    known_urls.add(link)
                    known_uids.add(match_obj["uid"])
            else:
                print(f"[{label}] Could not match player alias in {link}.")
                parse_errors += 1
        except Exception as exc:
            print(f"[{label}] Error on {link}: {exc}")
            parse_errors += 1

    status = "ok" if (parsed_matches or parse_errors == 0) else "error"
    note = (
        f"Parsed {len(parsed_matches)} new match(es)."
        if parse_errors == 0
        else f"Parsed {len(parsed_matches)} match(es); {parse_errors} scorecard(s) could not be parsed."
    )
    return parsed_matches, {
        "account_id": acc_id,
        "account_label": label,
        "status": status,
        "found_count": len(links),
        "added_count": len(parsed_matches),
        "note": note,
    }


def inspect_scorecard(url: str) -> None:
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()
        try:
            page.goto(url, wait_until="domcontentloaded", timeout=60000)
            page.wait_for_timeout(4000)
            next_raw = page.evaluate(
                "() => document.getElementById('__NEXT_DATA__')?.textContent || null"
            )
            if next_raw:
                Path("debug_next_data.json").write_text(next_raw, encoding="utf-8")
                print("Saved __NEXT_DATA__ to debug_next_data.json")
            Path("debug_scorecard.html").write_text(page.content(), encoding="utf-8")
            print("Saved HTML to debug_scorecard.html")
            print("Page title:", page.title())
        finally:
            browser.close()


def post_sync_results(api_base: str, sync_secret: str, matches: list[dict[str, Any]], reports: list[dict[str, Any]]):
    if requests is None:
        raise RuntimeError("requests package is required. Run: pip install -r scripts/requirements.txt")
    run_id = os.environ.get("GITHUB_RUN_ID", "")
    repo = os.environ.get("GITHUB_REPOSITORY", "Abhinay-028/cricket-portfolio")
    run_url = f"https://github.com/{repo}/actions/runs/{run_id}" if run_id else None

    url = f"{api_base.rstrip('/')}/api/sync"
    res = requests.post(
        url,
        headers={
            "Authorization": f"Bearer {sync_secret}",
            "Content-Type": "application/json",
        },
        json={"matches": matches, "reports": reports, "run_url": run_url},
        timeout=30,
    )
    res.raise_for_status()
    return res.json()


def main() -> int:
    parser = argparse.ArgumentParser(description="Sync 3 CricHeroes accounts to Cloudflare Worker D1.")
    parser.add_argument("--dry-run", action="store_true", help="Scrape and print JSON without POSTing to Worker.")
    parser.add_argument("--inspect", metavar="URL", help="Dump one live scorecard JSON/HTML locally for debugging.")
    args = parser.parse_args()

    if args.inspect:
        inspect_scorecard(args.inspect)
        return 0

    api_base = os.environ.get("API_BASE_URL", "").strip()
    sync_secret = os.environ.get("SYNC_SECRET", "").strip()

    accounts, known_uids, known_urls = fetch_sync_config(api_base, sync_secret)
    if not accounts:
        print("No CricHeroes accounts found in Worker D1 or config/profiles.json.")
        return 0

    enabled = [a for a in accounts if a.get("enabled") and (a.get("matches_url") or a.get("profile_url"))]
    if not enabled:
        msg = "All CricHeroes accounts are currently disabled or missing URLs. Configure them in /admin."
        print(msg)
        if not args.dry_run and api_base and sync_secret:
            post_sync_results(
                api_base,
                sync_secret,
                [],
                [{
                    "account_id": None,
                    "account_label": "All Accounts",
                    "status": "skipped",
                    "found_count": 0,
                    "added_count": 0,
                    "note": msg,
                }],
            )
        return 0

    from playwright.sync_api import sync_playwright

    all_new: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    reports: list[dict[str, Any]] = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36"
            )
        )
        page = context.new_page()
        try:
            for acc in accounts:
                matches, report = scrape_account(page, acc, known_urls, known_uids)
                reports.append(report)
                for m in matches:
                    k = dedupe_key(m)
                    if k not in seen_keys:
                        seen_keys.add(k)
                        all_new.append(m)
        finally:
            browser.close()

    print(f"Total unique new matches collected: {len(all_new)}")
    if args.dry_run:
        print(json.dumps({"matches": all_new, "reports": reports}, indent=2))
        return 0

    if not api_base or not sync_secret:
        print("Missing API_BASE_URL or SYNC_SECRET; skipping POST.", file=sys.stderr)
        return 1

    result = post_sync_results(api_base, sync_secret, all_new, reports)
    print("Worker response:", json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
