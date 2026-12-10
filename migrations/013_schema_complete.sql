-- 013: كل الأعمدة والفهارس اللي الكود بيستخدمها وكانت متضافه على قاعدة الشغل بس.
-- من غيرها أي استعادة من نسخة قديمة أو بناء من 001..012 بيطلع سكيما ناقصة، والكود بيفشل:
--   attempts: مجموعة/مدرس المحاولة، رقم المحاولة، الإعادة، ورقم نسخة الإجابات (الحفظ الذرّي)
--   exams/questions/sections: الأكواد اللي الراوتر بيعتمد عليها في بناء الامتحان
--   results: علم إطلاق المراجعة
-- ملاحظة: على قاعدة شغالة الأعمدة دي موجودة بالفعل؛ الملف ده بيتطبق على قاعدة مستعادة/فاضية.
-- الملف additive فقط (ALTER TABLE ADD COLUMN) — مابيغيّرش ولا بيمسح أي بيانات.

ALTER TABLE e2_attempts ADD COLUMN group_id INTEGER;
ALTER TABLE e2_attempts ADD COLUMN teacher_id INTEGER;
ALTER TABLE e2_attempts ADD COLUMN attempt_no INTEGER NOT NULL DEFAULT 1;
ALTER TABLE e2_attempts ADD COLUMN retake_of INTEGER;
ALTER TABLE e2_attempts ADD COLUMN opened_by INTEGER;
ALTER TABLE e2_attempts ADD COLUMN opened_at TEXT;
ALTER TABLE e2_attempts ADD COLUMN retake_allowed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE e2_attempts ADD COLUMN retake_allowed_by INTEGER;
ALTER TABLE e2_attempts ADD COLUMN retake_allowed_at TEXT;
ALTER TABLE e2_attempts ADD COLUMN answer_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE e2_attempts ADD COLUMN retake_version_id INTEGER;

ALTER TABLE e2_exams ADD COLUMN created_by INTEGER;
ALTER TABLE e2_exams ADD COLUMN shared_all INTEGER NOT NULL DEFAULT 0;

ALTER TABLE e2_questions ADD COLUMN code TEXT;

ALTER TABLE e2_results ADD COLUMN review_released INTEGER NOT NULL DEFAULT 0;

ALTER TABLE e2_sections ADD COLUMN code TEXT;
ALTER TABLE e2_sections ADD COLUMN audio_json TEXT;

CREATE INDEX IF NOT EXISTS e2_attempts_student_exam ON e2_attempts(student_id, exam_id, id);

-- قيود التكرار: محاولة شغالة واحدة لكل طالب، ورقم محاولة ميتكررش لنفس الطالب/الامتحان.
CREATE UNIQUE INDEX IF NOT EXISTS ux_attempt_active ON e2_attempts(student_id) WHERE state='active';
CREATE UNIQUE INDEX IF NOT EXISTS ux_attempt_no ON e2_attempts(student_id, exam_id, attempt_no);
