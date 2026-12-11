CREATE TABLE IF NOT EXISTS activities (
    id INTEGER PRIMARY KEY,
    creation_key TEXT UNIQUE,
    title TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    place TEXT NOT NULL,
    deadline TEXT NOT NULL,
    route TEXT NOT NULL DEFAULT '',
    equipment TEXT NOT NULL DEFAULT '',
    transport TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    applicant_id INTEGER REFERENCES users(id),
    responsible_id INTEGER REFERENCES users(id),
    finalized INTEGER NOT NULL DEFAULT 0 CHECK(finalized IN (0,1)),
    revision INTEGER NOT NULL DEFAULT 0,
    task_revision INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS roster (
    activity_id INTEGER NOT NULL REFERENCES activities(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL CHECK(status IN ('applied','cancelled')),
    confirmed INTEGER NOT NULL DEFAULT 0 CHECK(confirmed IN (0,1)),
    member_choice TEXT NOT NULL DEFAULT '' CHECK(member_choice IN ('','applied','cancelled')),
    member_at TEXT NOT NULL DEFAULT '',
    adjustment TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(activity_id,user_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS roster_by_user ON roster(user_id,activity_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS activity_tasks (
    id INTEGER PRIMARY KEY,
    activity_id INTEGER NOT NULL REFERENCES activities(id),
    position INTEGER NOT NULL,
    title TEXT NOT NULL,
    owner_id INTEGER REFERENCES users(id),
    due TEXT NOT NULL DEFAULT '',
    done INTEGER NOT NULL DEFAULT 0 CHECK(done IN (0,1)),
    done_on TEXT NOT NULL DEFAULT '',
    UNIQUE(activity_id,position)
);
--> statement-breakpoint
-- CHECK failures roll back the entire D1 batch if another user changed the form's data.
CREATE TABLE IF NOT EXISTS activity_write_guard (
    valid INTEGER PRIMARY KEY CONSTRAINT activity_update_conflict CHECK(valid=1)
);
