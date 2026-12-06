BEGIN;
CREATE TABLE administrators (
 id uuid PRIMARY KEY,
 username text NOT NULL UNIQUE CHECK(username ~ '^[a-z0-9][a-z0-9_.-]{2,63}$'),
 password_hash text NOT NULL,
 role text NOT NULL CHECK(role IN ('owner','moderator','auditor')),
 disabled_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(role<>'owner' OR disabled_at IS NULL)
);
CREATE UNIQUE INDEX administrators_single_owner ON administrators(role) WHERE role='owner';
CREATE TABLE admin_sessions (
 token_hash text PRIMARY KEY CHECK(length(token_hash)=64),
 administrator_id uuid NOT NULL REFERENCES administrators(id),
 expires_at timestamptz NOT NULL
);
CREATE INDEX admin_sessions_owner ON admin_sessions(administrator_id);
CREATE INDEX admin_sessions_expiry ON admin_sessions(expires_at);
CREATE TABLE admin_login_limits (
 username text PRIMARY KEY,
 window_start timestamptz NOT NULL,
 attempts integer NOT NULL CHECK(attempts BETWEEN 1 AND 6)
);
CREATE TABLE admin_global_limit (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 window_start timestamptz NOT NULL,
 attempts integer NOT NULL CHECK(attempts BETWEEN 1 AND 31)
);
CREATE TABLE admin_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 administrator_id uuid NOT NULL REFERENCES administrators(id),
 action text NOT NULL CHECK(action IN ('bootstrap','login','logout','administrator.create','administrator.disable')),
 target_id uuid REFERENCES administrators(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
