-- Owner wants each teacher's username and password visible in the teachers list,
-- so the password has to be stored in a form that can be read back (the login
-- hash cannot be reversed). Column holds an AES-GCM sealed value, never the raw
-- password. Rows created before this column get their password set once by the
-- owner with the existing "باسورد جديد" button.
ALTER TABLE e2_teachers ADD COLUMN pass_show TEXT;
