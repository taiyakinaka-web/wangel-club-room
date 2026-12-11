CREATE TABLE users (
 id INTEGER PRIMARY KEY, subject TEXT UNIQUE, email TEXT NOT NULL COLLATE NOCASE UNIQUE,
 name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, owner INTEGER NOT NULL DEFAULT 0,
 leader INTEGER NOT NULL DEFAULT 0, finance INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0,
 student_no TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '',
 sex TEXT NOT NULL DEFAULT '', birthdate TEXT NOT NULL DEFAULT '', emergency_name TEXT NOT NULL DEFAULT '',
 emergency_phone TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE UNIQUE INDEX users_single_owner ON users(owner) WHERE owner=1;
--> statement-breakpoint
CREATE TABLE action_receipts (
 user_id INTEGER NOT NULL REFERENCES users(id), request_id TEXT NOT NULL, path TEXT NOT NULL, digest TEXT NOT NULL,
 day TEXT NOT NULL, PRIMARY KEY (user_id, request_id)
);
--> statement-breakpoint
CREATE TABLE write_guard (valid INTEGER PRIMARY KEY CONSTRAINT stale_record CHECK(valid=1));
