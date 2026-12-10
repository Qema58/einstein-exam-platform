-- Groups no longer carry a level: creation asks for the name only.
-- This placeholder row keeps e2_groups.level_id (NOT NULL) valid for new groups.
-- Existing groups keep whatever level_id they already have; nothing is rewritten.
INSERT INTO e2_levels(code,name_ar,name_de,sort,created_at)
VALUES('—','بدون مستوى','Ohne Niveau',99,datetime('now'))
ON CONFLICT(code) DO NOTHING;
