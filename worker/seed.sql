-- Real player identity, documented milestones, and 3 empty CricHeroes account slots.
-- Safe to re-run (uses INSERT OR REPLACE / INSERT OR IGNORE without deleting matches).

INSERT OR IGNORE INTO profile (
  id, full_name, display_name, headline, role, bowling_style, batting_hand,
  location, institution, bio, motto, avatar_url, github_url, linkedin_url, updated_at
) VALUES (
  1,
  'Puranam Abhinay',
  'Puranam Abhinay',
  'Competitive Spinner · JNTU-GV South Zone · Form 3 Cricket',
  'Spinner',
  '',
  '',
  'Gajuwaka, Visakhapatnam',
  'Raghu Engineering College · B.Tech CSE (AI & ML)',
  'Spinner from Gajuwaka, Visakhapatnam. Represented JNTU-GV University at the South Zone Inter-University tournament in Mysuru, holds a Form 3 sports certificate in cricket, and plays college cricket while studying B.Tech CSE (AI & ML) at Raghu Engineering College.',
  '',
  '',
  'https://github.com/Abhinay-028',
  '',
  '2026-12-28T13:00:00Z'
);

-- Seed milestones only if table is empty so re-running never duplicates rows
INSERT INTO milestones (sort_order, date_label, title, subtitle, detail, tag)
SELECT 1, 'Nov 2025', 'Visakhapatnam Club Chapter', 'Vizag Star Lights CC',
       'Active in competitive local cricket and coordinated player registrations for Vizag Star Lights CC.', 'Club'
WHERE NOT EXISTS (SELECT 1 FROM milestones WHERE title = 'Visakhapatnam Club Chapter');

INSERT INTO milestones (sort_order, date_label, title, subtitle, detail, tag)
SELECT 2, 'Jan 2026', 'South Zone Inter-University', 'JNTU-GV University Team · Mysuru',
       'Traveled to JSS Science and Technology University (Jan 27–29, 2026) representing JNTU-GV in South Zone university cricket.', 'University'
WHERE NOT EXISTS (SELECT 1 FROM milestones WHERE title = 'South Zone Inter-University');

INSERT INTO milestones (sort_order, date_label, title, subtitle, detail, tag)
SELECT 3, '2026', 'Form 3 Sports Certificate', 'Cricket Credential',
       'Earned Form 3 sports certification recognizing competitive university-level representation in cricket.', 'Credential'
WHERE NOT EXISTS (SELECT 1 FROM milestones WHERE title = 'Form 3 Sports Certificate');

INSERT INTO milestones (sort_order, date_label, title, subtitle, detail, tag)
SELECT 4, 'Dec 2026', 'Raghu Premier League 2027', '2nd-Year CSM Department Squad',
       'Organizing registrations, data tracking, and squad selection for the 2nd-year CSM cricket team at Raghu Engineering College.', 'Leadership'
WHERE NOT EXISTS (SELECT 1 FROM milestones WHERE title = 'Raghu Premier League 2027');

INSERT OR IGNORE INTO cricheroes_accounts (id, label, display_names_json, profile_url, matches_url, enabled)
VALUES
  ('cricheroes_1', 'CricHeroes Account 1', '["Puranam Abhinay", "Abhinay Puranam", "Abhinay"]', '', '', 0),
  ('cricheroes_2', 'CricHeroes Account 2', '["Puranam Abhinay", "Abhinay Puranam", "Abhinay"]', '', '', 0),
  ('cricheroes_3', 'CricHeroes Account 3', '["Puranam Abhinay", "Abhinay Puranam", "Abhinay"]', '', '', 0);
