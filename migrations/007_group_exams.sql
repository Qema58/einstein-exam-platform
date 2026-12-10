-- Per-group exam availability: which exams each group may take.
-- Replaces the single per-teacher "exam_open" switch as the thing that decides
-- what a group's students can see. Scheduled sessions still work on top of it.
CREATE TABLE IF NOT EXISTS e2_group_exams(
  group_id INTEGER NOT NULL REFERENCES e2_groups(id),
  exam_id INTEGER NOT NULL REFERENCES e2_exams(id),
  open INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT,
  PRIMARY KEY(group_id, exam_id)
);
CREATE INDEX IF NOT EXISTS e2_group_exams_exam ON e2_group_exams(exam_id);
