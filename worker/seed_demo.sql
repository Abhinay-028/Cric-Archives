-- OPTIONAL demo dataset for verifying UI filters, charts, and /api/stats locally.
-- Delete all demo rows before publishing real stats:
--   DELETE FROM matches WHERE uid LIKE 'demo-%';

INSERT OR REPLACE INTO matches (
  uid, source, app_name, proof_url, date, tournament, opponent, venue,
  format, level, ball_type, result,
  batted, runs, balls_faced, not_out, fours, sixes, dismissal,
  bowled, balls_bowled, maidens, runs_conceded, wickets, dot_balls,
  fours_conceded, sixes_conceded, wides, no_balls,
  catches, run_outs, stumpings,
  diary_note, highlight_tag, photo_url, photo_caption, created_at, updated_at
) VALUES
('demo-001', 'cricheroes_1', 'CricHeroes', 'https://cricheroes.com/', '2026-01-28',
 'South Zone Inter-University', 'Demo University XI', 'JSS Ground, Mysuru',
 'T20', 'university', 'leather', 'W',
 1, 14, 11, 1, 1, 0, 'not out',
 1, 24, 0, 19, 3, 12, 1, 0, 1, 0,
 1, 0, 0,
 'Sample entry: bowled through the middle overs; surface held slightly when slowed down.', 'best_spell', NULL, NULL,
 '2026-01-28T16:00:00Z', '2026-01-28T16:00:00Z'),

('demo-002', 'cricheroes_1', 'CricHeroes', 'https://cricheroes.com/', '2026-01-29',
 'South Zone Inter-University', 'Demo Coastal XI', 'Mysuru Stadium',
 'T20', 'university', 'leather', 'L',
 1, 9, 10, 0, 1, 0, 'c mid-off',
 1, 18, 0, 22, 1, 6, 2, 1, 0, 0,
 0, 0, 0,
 'Sample entry: pulled too flat during the batting surge; tighter length worked better in the final over.', 'lesson', NULL, NULL,
 '2026-01-29T16:00:00Z', '2026-01-29T16:00:00Z'),

('demo-003', 'cricheroes_2', 'CricHeroes', 'https://cricheroes.com/', '2025-11-16',
 'Vizag Club League', 'Demo Harbour CC', 'Gajuwaka Ground',
 'T20', 'club', 'leather', 'W',
 1, 22, 16, 1, 2, 1, 'not out',
 1, 24, 1, 17, 2, 13, 1, 0, 0, 0,
 1, 1, 0,
 'Sample entry: maiden first over forced the sweep; clean outfield catch at deep mid-wicket.', 'milestone', NULL, NULL,
 '2025-11-16T15:00:00Z', '2025-11-16T15:00:00Z'),

('demo-004', 'manual', 'Local Scorebook', NULL, '2026-03-08',
 'Campus Cup Practice', 'Demo Mechanical XI', 'REC Ground',
 'T20', 'college', 'leather', 'W',
 0, NULL, NULL, NULL, NULL, NULL, NULL,
 1, 22, 0, 20, 4, NULL, NULL, NULL, NULL, NULL,
 0, 0, 0,
 'Sample manual entry from secondary scoring app — dot balls not tracked (stored as NULL, not 0).', 'best_spell', NULL, NULL,
 '2026-03-08T15:00:00Z', '2026-03-08T15:00:00Z'),

('demo-005', 'cricheroes_3', 'CricHeroes', 'https://cricheroes.com/', '2026-02-14',
 'One-Day Invitational', 'Demo Dockyard CC', 'Visakhapatnam',
 'One-Day', 'club', 'leather', 'W',
 1, 31, 38, 0, 3, 0, 'lbw',
 1, 48, 2, 29, 2, 27, 2, 0, 1, 0,
 1, 0, 0,
 'Sample 8-over spell; kept attacking stumps with slip in place.', NULL, NULL, NULL,
 '2026-02-14T17:00:00Z', '2026-02-14T17:00:00Z'),

('demo-006', 'manual', 'CricClubs', NULL, '2026-04-05',
 'Evening Floodlight Series', 'Demo Hostel Strikers', 'Gajuwaka',
 'T20', 'friendly', 'tennis', 'W',
 1, 18, NULL, 1, NULL, NULL, 'not out',
 1, 12, 0, 13, 2, NULL, NULL, NULL, NULL, NULL,
 2, 0, 0,
 'Sample tennis-ball entry kept separate from Leather totals by default filter.', NULL, NULL, NULL,
 '2026-04-05T19:00:00Z', '2026-04-05T19:00:00Z');
