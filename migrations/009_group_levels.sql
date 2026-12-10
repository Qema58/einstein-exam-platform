-- Groups get their own coarse level scale: A1, A2, B1, B2, C1.
-- Exams keep the fine sub-levels (A1.1, A1.2, A2.1, ...) in e2_levels.
CREATE TABLE IF NOT EXISTS e2_group_levels(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
INSERT OR IGNORE INTO e2_group_levels(code,name_ar,sort,created_at) VALUES
 ('A1','A1',1,datetime('now')),
 ('A2','A2',2,datetime('now')),
 ('B1','B1',3,datetime('now')),
 ('B2','B2',4,datetime('now')),
 ('C1','C1',5,datetime('now'));
ALTER TABLE e2_groups ADD COLUMN group_level_id INTEGER REFERENCES e2_group_levels(id);
-- map each existing group from its old fine level to the coarse one (A1.1 -> A1, B1.2 -> B1, ...)
UPDATE e2_groups SET group_level_id = (
  SELECT gl.id FROM e2_group_levels gl JOIN e2_levels l ON l.id = e2_groups.level_id
  WHERE gl.code = substr(l.code,1,2)
);
CREATE INDEX IF NOT EXISTS e2_groups_glevel ON e2_groups(group_level_id);
