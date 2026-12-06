BEGIN;
CREATE TABLE login_limits (
 email_key text PRIMARY KEY,
 window_start timestamptz NOT NULL,
 attempts integer NOT NULL CHECK(attempts BETWEEN 1 AND 6)
);
CREATE INDEX login_limits_window ON login_limits(window_start);
COMMIT;
