-- Teachers are soft-deleted so their archived groups and old results keep a valid
-- teacher reference (e2_groups.teacher_id and e2_results.group_id are NOT NULL FKs).
ALTER TABLE e2_teachers ADD COLUMN deleted_at TEXT;
