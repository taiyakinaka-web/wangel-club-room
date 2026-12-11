CREATE TABLE report_versions (
  id INTEGER PRIMARY KEY,
  activity_id INTEGER NOT NULL REFERENCES activities(id),
  version INTEGER NOT NULL,
  author_id INTEGER NOT NULL REFERENCES users(id),
  created_on TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  settings TEXT NOT NULL,
  mountain_html TEXT NOT NULL,
  club_html TEXT NOT NULL,
  excel_parts TEXT NOT NULL,
  mountain_draft INTEGER NOT NULL CHECK(mountain_draft IN (0,1)),
  club_draft INTEGER NOT NULL CHECK(club_draft IN (0,1)),
  UNIQUE (activity_id, version)
);
