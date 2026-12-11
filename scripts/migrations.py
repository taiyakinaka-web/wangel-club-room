"""Prepare Drizzle's SQLite statement journal without splitting SQL triggers at internal semicolons."""
from pathlib import Path
import sqlite3
import json

def statements(script):
    buffer = ""
    for char in script:
        buffer += char
        if char == ";" and sqlite3.complete_statement(buffer):
            cleaned = "\n".join(line for line in buffer.strip().splitlines()
                                if not line.strip().startswith("-- statement-breakpoint")).strip()
            yield cleaned
            buffer = ""
    if buffer.strip() and any(not s.lstrip().startswith("--") for s in buffer.strip().splitlines()):
        raise ValueError("Incomplete SQL statement")

root = Path(__file__).resolve().parents[1]
out = root / "drizzle"
(out / "meta").mkdir(parents=True, exist_ok=True)
entries = []
with sqlite3.connect(":memory:") as conn:
    conn.execute("PRAGMA foreign_keys=ON")
    for idx, src in enumerate(sorted((root/"migrations").glob("*.sql"))):
        parts = list(statements(src.read_text(encoding="utf-8-sig")))
        for query in parts:
            conn.execute(query)
        tag = src.stem
        (out / (tag+".sql")).write_text("\n--> statement-breakpoint\n".join(parts)+"\n",encoding="utf-8")
        entries.append(dict(idx=idx,version="6",when=1796500000000+idx,tag=tag,breakpoints=True))
    assert conn.execute("PRAGMA foreign_key_check").fetchone() is None
(out/"meta"/"_journal.json").write_text(json.dumps(dict(version="7",dialect="sqlite",entries=entries), indent=2)+"\n",encoding="utf-8")
