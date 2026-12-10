-- Manual grading of open questions + a record of the student's answers to them.
ALTER TABLE e2_attempts ADD COLUMN review_state TEXT;
ALTER TABLE e2_attempts ADD COLUMN reviewed_at TEXT;
ALTER TABLE e2_attempts ADD COLUMN reviewed_by INTEGER;
ALTER TABLE e2_results ADD COLUMN pending_review INTEGER NOT NULL DEFAULT 0;
ALTER TABLE e2_results ADD COLUMN manual_json TEXT;
ALTER TABLE e2_results ADD COLUMN auto_score INTEGER;
