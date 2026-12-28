#!/usr/bin/env python3
"""Unit tests for CricHeroes parser, overs arithmetic, and validation rules."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import sync_cricheroes as sc


class TestOversMath(unittest.TestCase):
    def test_valid_overs(self):
        self.assertEqual(sc.overs_to_balls("4"), 24)
        self.assertEqual(sc.overs_to_balls("3.4"), 22)
        self.assertEqual(sc.overs_to_balls("2.5"), 17)
        self.assertEqual(sc.overs_to_balls("0.0"), 0)
        self.assertEqual(sc.overs_to_balls("0.5"), 5)
        self.assertEqual(sc.balls_to_overs(22 + 17), "6.3")

    def test_invalid_overs(self):
        for bad in ("3.6", "3.9", "-1.0", "2.45", "abc"):
            with self.assertRaises(ValueError, msg=f"Should reject {bad}"):
                sc.overs_to_balls(bad)


class TestDateAndInference(unittest.TestCase):
    def test_date_formats(self):
        self.assertEqual(sc.parse_date_to_iso("2026-01-28T10:30:00Z"), "2026-01-28")
        self.assertEqual(sc.parse_date_to_iso("28 Jan 2026"), "2026-01-28")
        self.assertEqual(sc.parse_date_to_iso("Jan 29, 2026"), "2026-01-29")
        self.assertEqual(sc.parse_date_to_iso("16/11/2025"), "2025-11-16")

    def test_level_and_ball(self):
        self.assertEqual(sc.infer_level("South Zone Inter-University"), "university")
        self.assertEqual(sc.infer_level("Raghu Premier League"), "college")
        self.assertEqual(sc.infer_level("Vizag Club Championship"), "club")
        self.assertEqual(sc.infer_ball_type("Hard Tennis Cup"), "tennis")
        self.assertEqual(sc.infer_ball_type("Leather Ball League"), "leather")


class TestNameMatching(unittest.TestCase):
    def test_aliases(self):
        aliases = ["Puranam Abhinay", "Abhinay P", "Abhinay"]
        self.assertTrue(sc.name_matches("Puranam Abhinay (c)", aliases))
        self.assertTrue(sc.name_matches("abhinay puranam", aliases))
        self.assertTrue(sc.name_matches("Abhinay", aliases))
        self.assertFalse(sc.name_matches("Ravi Kumar", aliases))
        self.assertFalse(sc.name_matches("Abhi Rao", aliases))


class TestNextDataParser(unittest.TestCase):
    def test_parse_sample_scorecard(self):
        sample = {
            "props": {
                "pageProps": {
                    "matchDetails": {
                        "team_a_name": "JNTU-GV XI",
                        "team_b_name": "Mysuru University XI",
                        "tournament_name": "South Zone Inter-University",
                        "ground_name": "JSS Ground",
                        "match_start_time": "2026-01-28T09:00:00Z",
                        "ball_type": "Leather",
                        "overs": 20,
                    },
                    "scorecard": [
                        {
                            "team_name": "JNTU-GV XI",
                            "batting": [
                                {"player_name": "Puranam Abhinay", "runs": 14, "balls": 11, "fours": 1, "sixes": 0, "how_to_out": "not out"},
                            ],
                            "bowling": [],
                        },
                        {
                            "team_name": "Mysuru University XI",
                            "batting": [
                                {"player_name": "S. Nair", "runs": 22, "balls": 18, "how_to_out": "c Puranam Abhinay b K. Rao"},
                            ],
                            "bowling": [
                                {"player_name": "Puranam Abhinay", "overs": "3.4", "maidens": 0, "runs": 19, "wickets": 3, "zeros": 11, "fours": 1, "sixes": 0, "wide": 1, "noball": 0},
                            ],
                        },
                    ],
                }
            }
        }
        parsed = sc.parse_next_data_scorecard(
            sample,
            ["Puranam Abhinay", "Abhinay"],
            "cricheroes_1",
            "https://cricheroes.com/scorecard/98765432/match",
        )
        self.assertIsNotNone(parsed)
        self.assertEqual(parsed["uid"], "ch-98765432")
        self.assertEqual(parsed["opponent"], "Mysuru University XI")
        self.assertEqual(parsed["date"], "2026-01-28")
        self.assertEqual(parsed["level"], "university")
        self.assertEqual(parsed["format"], "T20")
        self.assertEqual(parsed["ball_type"], "leather")
        self.assertEqual(parsed["runs"], 14)
        self.assertEqual(parsed["not_out"], 1)
        self.assertEqual(parsed["balls_bowled"], 22)
        self.assertEqual(parsed["wickets"], 3)
        self.assertEqual(parsed["dot_balls"], 11)
        self.assertEqual(parsed["catches"], 1)
        self.assertEqual(sc.validate_match(parsed), [])


class TestDomFallbackParser(unittest.TestCase):
    def test_dom_tables(self):
        tables = [
            {
                "headers": ["Batter", "Dismissal", "R", "B", "4s", "6s", "SR"],
                "rows": [
                    ["Puranam Abhinay", "not out", "21", "15", "2", "1", "140.0"],
                ],
            },
            {
                "headers": ["Bowler", "O", "M", "R", "W", "0s", "WD", "NB"],
                "rows": [
                    ["Puranam Abhinay", "4.0", "1", "18", "2", "14", "0", "0"],
                ],
            },
        ]
        parsed = sc.parse_dom_tables_scorecard(
            tables,
            "Vizag XI vs Harbour CC | 16 Nov 2025 | T20 Leather",
            ["Puranam Abhinay"],
            "cricheroes_2",
            "https://cricheroes.com/scorecard/555111/match",
        )
        self.assertIsNotNone(parsed)
        self.assertEqual(parsed["opponent"], "Harbour CC")
        self.assertEqual(parsed["date"], "2025-11-16")
        self.assertEqual(parsed["runs"], 21)
        self.assertEqual(parsed["balls_bowled"], 24)
        self.assertEqual(parsed["maidens"], 1)
        self.assertEqual(parsed["dot_balls"], 14)
        self.assertEqual(sc.validate_match(parsed), [])


class TestValidation(unittest.TestCase):
    def test_rejects_impossible_stats(self):
        bad = {
            "date": "2026-01-28",
            "opponent": "Test XI",
            "batted": 1,
            "runs": 6,
            "balls_faced": 2,
            "fours": 2,
            "sixes": 0,
            "bowled": 1,
            "balls_bowled": 12,
            "maidens": 3,
            "runs_conceded": 5,
            "wickets": 11,
            "dot_balls": 14,
        }
        errs = sc.validate_match(bad)
        self.assertGreaterEqual(len(errs), 4)


if __name__ == "__main__":
    unittest.main()
