-- Students get the same readable password copy teachers already have.
-- Stored sealed (AES-GCM, PW_SEAL), never in clear; rows created before this stay NULL
-- and are shown as needing a new password.
ALTER TABLE e2_students ADD COLUMN pass_show TEXT;
