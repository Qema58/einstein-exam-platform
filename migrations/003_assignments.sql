-- phase 9: per-student exam assignments (several exams open at once for one student)
CREATE TABLE IF NOT EXISTS e2_assignments(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES e2_students(id),
  exam_id INTEGER NOT NULL REFERENCES e2_exams(id),
  exam_version_id INTEGER NOT NULL REFERENCES e2_exam_versions(id),
  opens_at_utc TEXT NOT NULL,
  latest_start_utc TEXT NOT NULL,
  duration_min INTEGER NOT NULL,
  closed_at TEXT,
  note TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS e2_assignments_student_exam ON e2_assignments(student_id, exam_id);
CREATE INDEX IF NOT EXISTS e2_assignments_student ON e2_assignments(student_id);
