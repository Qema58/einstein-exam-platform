-- 014: شيل قيد UNIQUE(student_id, exam_id) القديم من e2_attempts.
-- القيد ده (001_schema.sql) كان بيمنع أي محاولة تانية لنفس الطالب على نفس الامتحان،
-- فأي إعادة مسموح بيها كانت بترجع خطأ من الداتابيز. SQLite مابيشيلش قيد من جدول موجود،
-- فبنعيد بناء الجدول: نفس الأعمدة من غير القيد، نقل الصفوف، مسح القديم، إعادة التسمية،
-- وإعادة إنشاء كل الفهارس. القيود الحقيقية: ux_attempt_active (محاولة شغالة واحدة للطالب)
-- و ux_attempt_no (رقم محاولة مكرر لنفس الطالب والامتحان).
PRAGMA foreign_keys=OFF;
PRAGMA legacy_alter_table=ON;
ALTER TABLE e2_attempts RENAME TO e2_attempts_old;
CREATE TABLE e2_attempts(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES e2_students(id),
  exam_id INTEGER NOT NULL REFERENCES e2_exams(id),
  exam_version_id INTEGER NOT NULL REFERENCES e2_exam_versions(id),
  session_id INTEGER REFERENCES e2_sessions(id),
  started_at TEXT NOT NULL,
  deadline_at TEXT,
  submitted_at TEXT,
  state TEXT NOT NULL DEFAULT 'active' CHECK(state IN ('active','submitted','expired','stopped')),
  answers_json TEXT,
  plays_json TEXT,
  autosave_at TEXT,
  score INTEGER,
  total INTEGER,
  pct INTEGER,
  review_state TEXT,
  reviewed_at TEXT,
  reviewed_by INTEGER,
  group_id INTEGER,
  teacher_id INTEGER,
  attempt_no INTEGER NOT NULL DEFAULT 1,
  retake_of INTEGER,
  opened_by INTEGER,
  opened_at TEXT,
  retake_allowed INTEGER NOT NULL DEFAULT 0,
  retake_allowed_by INTEGER,
  retake_allowed_at TEXT,
  answer_revision INTEGER NOT NULL DEFAULT 0,
  retake_version_id INTEGER
);
INSERT INTO e2_attempts(id, student_id, exam_id, exam_version_id, session_id, started_at, deadline_at, submitted_at, state, answers_json, plays_json, autosave_at, score, total, pct, review_state, reviewed_at, reviewed_by, group_id, teacher_id, attempt_no, retake_of, opened_by, opened_at, retake_allowed, retake_allowed_by, retake_allowed_at, answer_revision, retake_version_id)
  SELECT id, student_id, exam_id, exam_version_id, session_id, started_at, deadline_at, submitted_at, state, answers_json, plays_json, autosave_at, score, total, pct, review_state, reviewed_at, reviewed_by, group_id, teacher_id, attempt_no, retake_of, opened_by, opened_at, retake_allowed, retake_allowed_by, retake_allowed_at, answer_revision, retake_version_id FROM e2_attempts_old;
DROP TABLE e2_attempts_old;
CREATE INDEX IF NOT EXISTS e2_attempts_state ON e2_attempts(state);
CREATE INDEX IF NOT EXISTS e2_attempts_student_exam ON e2_attempts(student_id, exam_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_attempt_active ON e2_attempts(student_id) WHERE state='active';
CREATE UNIQUE INDEX IF NOT EXISTS ux_attempt_no ON e2_attempts(student_id, exam_id, attempt_no);
PRAGMA legacy_alter_table=OFF;
PRAGMA foreign_keys=ON;
