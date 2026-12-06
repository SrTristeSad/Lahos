# Admin Service — local administrative foundation

Separate PostgreSQL database and role, Node 22+, port 4109 on 127.0.0.1 only. Not routed by public Gateway. No default password, no signup or shared authentication with Identity. Apply migrations/001_initial.sql, npm install and configure .env. Keep database credentials protected. Bootstrap the single owner offline from a trusted local terminal before starting the service:

```bash
read -rsp 'Admin password (at least 16 characters): ' ADMIN_PASSWORD; echo
printf '%s\n' "$ADMIN_PASSWORD" | npm run bootstrap -- owner
unset ADMIN_PASSWORD
npm start
```

Choose a strong unique password. Do not enter passwords in command arguments, logs or shell history. CLI bootstrap runs once, creates the first owner and an audit record. Do not bootstrap from a publicly exposed process. Use a private SSH tunnel for local testing (not a public reverse proxy). HTTP loopback only; no remote exposure or real user operations yet.

API /admin/v1: POST auth/login {username,password}, GET me, POST auth/logout. Separate admin_ tokens with hashed storage, 2-hour expiry, Argon2id passwords. Owner can GET/POST administrators (POST {username,password,role:moderator|auditor}) and PUT administrators/:id/disable. Owner cannot be disabled or created via API. Disabling revokes sessions in the same transaction. Owner/auditor can GET audit?cursor=decimal_id. Moderator currently only authenticates and has no privileged moderation action. No identity linkage to ordinary users. Audit records successful login/logout/bootstrap/admin creation/disable, no passwords or tokens. No API for editing/deleting audit records, but DB administrator can alter them; not tamper-proof. Login limit 5 attempts per existing username and 30 globally per 15 minutes, counting successes, with 2 concurrent password operations per process; targeted/global temporary lockout is possible. Provisional max 100 administrators. No role change, credential reset/rotation, MFA, session listing, failed-login audit, rate limit by IP, audit retention or owner recovery flow yet. Never expose service publicly before these are reviewed; database and host operators remain trusted. No social account suspension, moderation queues, reports, health dashboard or verification of age in this milestone. The visual admin panel is not implemented.

Run npm test with ADMIN_DATABASE_URL pointing to a disposable empty migrated test database. The integration suite creates test-only administrators, tests role denial, revocation, audit and Gateway isolation.
