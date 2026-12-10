-- ============================================================
-- منصة امتحانات أكاديمية اينشتاين — v2 schema
-- prefix e2_ ; coexists with live a11_* tables (untouched)
-- ============================================================
CREATE TABLE IF NOT EXISTS e2_meta(key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS e2_levels(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  name_de TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS e2_teachers(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  pass_sha TEXT NOT NULL,
  pass_algo TEXT NOT NULL DEFAULT 'pbkdf2-sha256-100k',
  role TEXT NOT NULL DEFAULT 'teacher' CHECK(role IN ('owner','teacher')),
  active INTEGER NOT NULL DEFAULT 1,
  exam_open INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS e2_teachers_one_owner ON e2_teachers(role) WHERE role='owner';

CREATE TABLE IF NOT EXISTS e2_groups(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  level_id INTEGER NOT NULL REFERENCES e2_levels(id),
  teacher_id INTEGER NOT NULL REFERENCES e2_teachers(id),
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX IF NOT EXISTS e2_groups_teacher ON e2_groups(teacher_id);
CREATE INDEX IF NOT EXISTS e2_groups_level ON e2_groups(level_id);

CREATE TABLE IF NOT EXISTS e2_students(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  pass_sha TEXT NOT NULL,
  pass_algo TEXT NOT NULL DEFAULT 'pbkdf2-sha256-100k',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS e2_memberships(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL REFERENCES e2_groups(id),
  student_id INTEGER NOT NULL REFERENCES e2_students(id),
  joined_at TEXT NOT NULL,
  removed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS e2_memberships_live ON e2_memberships(group_id, student_id) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS e2_memberships_student ON e2_memberships(student_id);

CREATE TABLE IF NOT EXISTS e2_exams(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  level_id INTEGER NOT NULL REFERENCES e2_levels(id),
  title_ar TEXT NOT NULL,
  title_de TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','archived')),
  current_version INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS e2_exam_versions(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  exam_id INTEGER NOT NULL REFERENCES e2_exams(id),
  version INTEGER NOT NULL,
  title_ar TEXT NOT NULL,
  title_de TEXT NOT NULL,
  total_points INTEGER NOT NULL DEFAULT 0,
  duration_min INTEGER NOT NULL DEFAULT 60,
  created_by INTEGER,
  created_at TEXT NOT NULL,
  published_at TEXT,
  UNIQUE(exam_id, version)
);

CREATE TABLE IF NOT EXISTS e2_sections(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version_id INTEGER NOT NULL REFERENCES e2_exam_versions(id),
  position INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'mixed',
  num_label TEXT NOT NULL DEFAULT '',
  title_ar TEXT NOT NULL DEFAULT '',
  title_de TEXT NOT NULL DEFAULT '',
  intro TEXT,
  audio_key TEXT,
  UNIQUE(version_id, position)
);

CREATE TABLE IF NOT EXISTS e2_questions(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  section_id INTEGER NOT NULL REFERENCES e2_sections(id),
  position INTEGER NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('mc','blanks','text','example')),
  points INTEGER NOT NULL DEFAULT 0,
  prompt_json TEXT NOT NULL,
  hint TEXT,
  UNIQUE(section_id, position)
);
CREATE INDEX IF NOT EXISTS e2_questions_section ON e2_questions(section_id);

CREATE TABLE IF NOT EXISTS e2_options(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES e2_questions(id),
  position INTEGER NOT NULL,
  label TEXT NOT NULL,
  image_key TEXT,
  UNIQUE(question_id, position)
);

-- answer keys live apart from the questions so no student route can ever select them
CREATE TABLE IF NOT EXISTS e2_question_keys(
  question_id INTEGER PRIMARY KEY REFERENCES e2_questions(id),
  key_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS e2_media(
  key TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS e2_media_chunks(
  media_key TEXT NOT NULL REFERENCES e2_media(key),
  idx INTEGER NOT NULL,
  data_b64 TEXT NOT NULL,
  PRIMARY KEY(media_key, idx)
);

CREATE TABLE IF NOT EXISTS e2_sessions(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL REFERENCES e2_groups(id),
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
CREATE INDEX IF NOT EXISTS e2_sessions_group ON e2_sessions(group_id);
CREATE INDEX IF NOT EXISTS e2_sessions_exam ON e2_sessions(exam_id);

CREATE TABLE IF NOT EXISTS e2_attempts(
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
  UNIQUE(student_id, exam_id)
);
CREATE INDEX IF NOT EXISTS e2_attempts_state ON e2_attempts(state);

CREATE TABLE IF NOT EXISTS e2_attempt_events(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id INTEGER NOT NULL REFERENCES e2_attempts(id),
  ts TEXT NOT NULL,
  kind TEXT NOT NULL,
  meta TEXT
);
CREATE INDEX IF NOT EXISTS e2_attempt_events_attempt ON e2_attempt_events(attempt_id);

CREATE TABLE IF NOT EXISTS e2_results(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id INTEGER NOT NULL UNIQUE REFERENCES e2_attempts(id),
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
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS e2_results_exam ON e2_results(exam_id);
CREATE INDEX IF NOT EXISTS e2_results_group ON e2_results(group_id);
CREATE INDEX IF NOT EXISTS e2_results_teacher ON e2_results(teacher_id);

CREATE TABLE IF NOT EXISTS e2_tokens(
  token_hash TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK(role IN ('owner','teacher','student')),
  subject_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT
);

CREATE TABLE IF NOT EXISTS e2_audit(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  actor_id INTEGER,
  action TEXT NOT NULL,
  target TEXT,
  meta TEXT,
  ip TEXT,
  ua TEXT
);
CREATE INDEX IF NOT EXISTS e2_audit_ts ON e2_audit(ts);

CREATE TABLE IF NOT EXISTS e2_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
