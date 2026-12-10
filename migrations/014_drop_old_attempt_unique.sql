-- 014: شيل قيد UNIQUE(student_id, exam_id) القديم من e2_attempts.
-- القيد ده (001_schema.sql) كان بيمنع أي محاولة تانية لنفس الطالب على نفس الامتحان،
-- فأي إعادة مسموح بيها كانت بترجع خطأ من الداتابيز.
--
-- SQLite مابيشيلش قيد من جدول موجود، فبنعيد بناء الجدول. النسخة دي بتشتغل وForeign Keys
-- مفعّلة وجوه Transaction واحدة (زي D1 بالظبط): مابنعطّلش FK ومابنستعملش PRAGMA
-- legacy_alter_table، لأن D1 مش بيسمح بتعطيل FK جوه معاملة. الترتيب بيخلّي كل خطوة سليمة:
--   1) جدول جديد للمحاولات + نقل الصفوف.
--   2) الجدولين اللي بيشاوروا على المحاولات (النتايج والأحداث) بيتعاد بناؤهم وهم
--      بيشاوروا على الجدول الجديد، فمايفضلش أي صف بيشاور على جدول هنمسحه.
--   3) مسح الجدول القديم (مفيش حاجة بتشاور عليه)، وبعدين إعادة تسمية الجديد.
--   4) إعادة كل الفهارس.
-- القيود الحقيقية بتفضل: ux_attempt_active (محاولة شغالة واحدة للطالب)
-- و ux_attempt_no (رقم محاولة مكرر لنفس الطالب والامتحان).
CREATE TABLE e2_attempts_new(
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
INSERT INTO e2_attempts_new(id, student_id, exam_id, exam_version_id, session_id, started_at, deadline_at, submitted_at, state, answers_json, plays_json, autosave_at, score, total, pct, review_state, reviewed_at, reviewed_by, group_id, teacher_id, attempt_no, retake_of, opened_by, opened_at, retake_allowed, retake_allowed_by, retake_allowed_at, answer_revision, retake_version_id)
  SELECT id, student_id, exam_id, exam_version_id, session_id, started_at, deadline_at, submitted_at, state, answers_json, plays_json, autosave_at, score, total, pct, review_state, reviewed_at, reviewed_by, group_id, teacher_id, attempt_no, retake_of, opened_by, opened_at, retake_allowed, retake_allowed_by, retake_allowed_at, answer_revision, retake_version_id FROM e2_attempts;
CREATE TABLE e2_results_new(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id INTEGER NOT NULL UNIQUE REFERENCES e2_attempts_new(id),
  student_id INTEGER NOT NULL,
  student_name TEXT NOT NULL,
  exam_id INTEGER NOT NULL,
  exam_version_id INTEGER NOT NULL,
  group_id INTEGER,
  group_name TEXT,
  teacher_id INTEGER,
  teacher_name TEXT,
  score INTEGER NOT NULL,
  total INTEGER NOT NULL,
  pct INTEGER NOT NULL,
  detail_json TEXT NOT NULL,
  plays_json TEXT,
  answers_json TEXT,
  submitted_at TEXT NOT NULL,
  template_version TEXT NOT NULL,
  created_at TEXT NOT NULL,
  pending_review INTEGER NOT NULL DEFAULT 0,
  manual_json TEXT,
  auto_score INTEGER,
  review_released INTEGER NOT NULL DEFAULT 0
);
INSERT INTO e2_results_new(id, attempt_id, student_id, student_name, exam_id, exam_version_id, group_id, group_name, teacher_id, teacher_name, score, total, pct, detail_json, plays_json, answers_json, submitted_at, template_version, created_at, pending_review, manual_json, auto_score, review_released) SELECT id, attempt_id, student_id, student_name, exam_id, exam_version_id, group_id, group_name, teacher_id, teacher_name, score, total, pct, detail_json, plays_json, answers_json, submitted_at, template_version, created_at, pending_review, manual_json, auto_score, review_released FROM e2_results;
DROP TABLE e2_results;
ALTER TABLE e2_results_new RENAME TO e2_results;
CREATE INDEX IF NOT EXISTS e2_results_exam ON e2_results(exam_id);
CREATE INDEX IF NOT EXISTS e2_results_group ON e2_results(group_id);
CREATE INDEX IF NOT EXISTS e2_results_teacher ON e2_results(teacher_id);
CREATE TABLE e2_attempt_events_new(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id INTEGER NOT NULL REFERENCES e2_attempts_new(id),
  ts TEXT NOT NULL,
  kind TEXT NOT NULL,
  meta TEXT
);
INSERT INTO e2_attempt_events_new(id, attempt_id, ts, kind, meta) SELECT id, attempt_id, ts, kind, meta FROM e2_attempt_events;
DROP TABLE e2_attempt_events;
ALTER TABLE e2_attempt_events_new RENAME TO e2_attempt_events;
CREATE INDEX IF NOT EXISTS e2_attempt_events_attempt ON e2_attempt_events(attempt_id);
DROP TABLE e2_attempts;
ALTER TABLE e2_attempts_new RENAME TO e2_attempts;
CREATE INDEX IF NOT EXISTS e2_attempts_state ON e2_attempts(state);
CREATE INDEX IF NOT EXISTS e2_attempts_student_exam ON e2_attempts(student_id, exam_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_attempt_active ON e2_attempts(student_id) WHERE state='active';
CREATE UNIQUE INDEX IF NOT EXISTS ux_attempt_no ON e2_attempts(student_id, exam_id, attempt_no);
