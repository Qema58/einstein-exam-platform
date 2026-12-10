#!/usr/bin/env python3
"""Bring a restored D1 backup up to the schema the worker needs.

Usage: python3 restore_sync.py path/to/restored.sqlite

Restoring an older dump gives the schema of that day. This adds every column and
index the current code expects that the dump does not have. Additive only: it
never drops or rewrites anything. Safe to run more than once.
"""
import sqlite3, sys

COLUMNS = {
    "e2_attempts": [
        ("group_id", "INTEGER"), ("teacher_id", "INTEGER"),
        ("attempt_no", "INTEGER NOT NULL DEFAULT 1"), ("retake_of", "INTEGER"),
        ("opened_by", "INTEGER"), ("opened_at", "TEXT"),
        ("retake_allowed", "INTEGER NOT NULL DEFAULT 0"), ("retake_allowed_by", "INTEGER"),
        ("retake_allowed_at", "TEXT"), ("answer_revision", "INTEGER NOT NULL DEFAULT 0"),
        ("retake_version_id", "INTEGER"),
    ],
    "e2_exams": [("created_by", "INTEGER"), ("shared_all", "INTEGER NOT NULL DEFAULT 0")],
    "e2_questions": [("code", "TEXT")],
    "e2_results": [("review_released", "INTEGER NOT NULL DEFAULT 0")],
    "e2_sections": [("code", "TEXT"), ("audio_json", "TEXT")],
}
INDEXES = [
    "CREATE INDEX IF NOT EXISTS e2_attempts_student_exam ON e2_attempts(student_id, exam_id, id)",
    "CREATE UNIQUE INDEX IF NOT EXISTS ux_attempt_active ON e2_attempts(student_id) WHERE state='active'",
    "CREATE UNIQUE INDEX IF NOT EXISTS ux_attempt_no ON e2_attempts(student_id, exam_id, attempt_no)",
]

def main(path):
    con = sqlite3.connect(path)
    added = []
    for table, cols in COLUMNS.items():
        have = {r[1] for r in con.execute("PRAGMA table_info(%s)" % table)}
        if not have:
            print("missing table:", table); continue
        for name, decl in cols:
            if name not in have:
                con.execute("ALTER TABLE %s ADD COLUMN %s %s" % (table, name, decl))
                added.append("%s.%s" % (table, name))
    for sql in INDEXES:
        con.execute(sql)
    con.commit()
    print("added %d column(s): %s" % (len(added), ", ".join(added) if added else "none"))

if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "restored.sqlite")
