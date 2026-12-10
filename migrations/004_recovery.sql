-- جملة استرجاع كلمة سر المالك (متخزنة hashed زي كلمة السر)
ALTER TABLE e2_teachers ADD COLUMN recover_sha TEXT;
