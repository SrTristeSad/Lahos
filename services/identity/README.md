# Identity Service — desenvolvimento local

Requisitos: Node.js 22+, npm, PostgreSQL, Linux. Não requer Docker.

No PostgreSQL, crie um usuário dedicado e um banco de dados de propriedade desse usuário. Use uma senha forte, sem registrá-la no Git.

```sh
sudo -u postgres createuser --pwprompt lahos_identity
sudo -u postgres createdb -O lahos_identity lahos_identity
cd services/identity
cp .env.example .env
# Edite DATABASE_URL com sua senha (codificada para URL se necessário).
psql -h 127.0.0.1 -U lahos_identity -d lahos_identity -v ON_ERROR_STOP=1 -f migrations/001_initial.sql
psql -h 127.0.0.1 -U lahos_identity -d lahos_identity -v ON_ERROR_STOP=1 -f migrations/002_login_limits.sql
npm install
npm run build
npm start
curl http://127.0.0.1:4101/v1/health
```

Rotas: POST /v1/auth/register (email,password,displayName); POST /v1/auth/login (email,password); POST /v1/auth/logout; GET e POST /v1/profiles (POST: displayName); DELETE /v1/profiles/:id; PUT /v1/preferences/interaction-profile (profileId). Rotas protegidas usam Authorization: Bearer TOKEN. A listagem de perfis é privada ao titular.

IDs aleatórios independentes; associação interna preservada quando um perfil alternativo é excluído. A preferência volta ao perfil público na exclusão. Tokens opacos aleatórios armazenados por hash; validade de 24h. A API não retorna ID interno da conta. A verificação de idade está sempre pendente até a integração real.

Esta base não está pronta para produção: faltam rate limiting por IP e global, recuperação de senha, verificação de email e idade, gateway TLS, expiração/limpeza de sessões, política de retenção LGPD e autorização entre serviços. Não exponha à internet. Use dados fictícios. A biometria e o modo Super Adulto não foram implementados.

Migração futura: preservar banco com pg_dump/pg_restore e configurações privadas. O endereço do serviço ficará configurável no gateway. Não compartilhar tabelas diretamente com outros serviços.


Atualização: aplique 002_login_limits.sql uma vez em bancos existentes. O limite inicial é de cinco tentativas por email em 15 minutos, incluindo logins bem-sucedidos; pode causar bloqueio temporário malicioso de uma conta. Ainda são necessários limites por IP e globais e proteção de cadastro. Limpar periodicamente login_limits antigos e sessões expiradas. O endpoint interno resolve somente perfis ativos do titular autenticado e retorna um identificador pseudônimo estável por serviço, não o ID da conta. Configure chaves distintas de 64 dígitos hexadecimais por serviço e preserve SUBJECT_KEY em backups protegidos; trocar essa chave altera os identificadores. Não exponha rotas internas ao gateway público. Use TLS ou rede privada autenticada entre máquinas. Não inclua subject em respostas públicas, logs de usuários ou interfaces de administração. O sistema de banimentos ainda não foi implementado.

Migration 003 adds indefinite account suspension and idempotent penalty history. SERVICE_KEY_ADMIN protects the internal account-penalty route, never routed via public Gateway. Login and account session resolution reject suspended accounts; existing sessions revoked in the same transaction as suspension. Reinstatement does not recreate sessions. Existing public content remains until separate moderation removes it. In-flight requests can race. See Admin README. Apply migration before restarting Identity.


## Migration 004: age verification protocol

Apply migration before restarting Identity. Existing age_verified_at values are cleared because previous builds had no verification evidence. GET /v1/age-verification returns only the authenticated account's state (not_started, pending, approved, rejected, expired, revoked), requestId, expiry for pending, and verifiedAt. POST /v1/age-verification/request accepts an empty body, returns the active request or starts a new one; pending expires after 30 minutes, max 3 new requests in rolling 24 hours, account-level. No self-attestation or document upload. Unconfigured AGE_VERIFIER_KEY returns 503 for new requests. Configure only when a real trusted adapter is integrated. No external provider, verification UI, provider session creation, callback signature checking, document verification, liveness or proof-of-possession implemented in this milestone.

Internal POST /internal/v1/age-verification/decision is NOT a public webhook or routed by Gateway. It accepts a trusted adapter's eventId UUID, requestId UUID and decision approved/rejected/revoked, protected by independent AGE_VERIFIER_KEY. The adapter must independently verify provider signatures, provider decision, account/request binding and age >=18 before delivering an approval; never expose the key to browsers/users or accept user claims. The event ID must remain stable across retries. Late/expired approvals rejected; approval cannot be restored by retrying an old event. Revocation clears age_verified_at and revokes all sessions, but the account can sign in again for re-verification. Existing services check ageVerified on social actions; account onboarding/profile management remains accessible to authenticated unverified users. No administrative override of approval. Approved results have no automatic expiry yet; retention/re-verification policy and real provider integration are pending. No date of birth, government ID, biometric data or document copies stored by this protocol. Opaque IDs, decisions and timestamps still require privacy/security review. Existing in-flight requests may complete. CI uses synthetic decisions only. Do not set production verifier key until independent adapter validation and transport security are deployed.


## Migration 005: restricted-mode authorization foundation

Development-only protocol, not a content feature. Apply migration 005 before restarting Identity. By default all restricted-mode internal endpoints are denied. Outside production, isolated synthetic tests may set ALLOW_RESTRICTED_MODE_DEV=true and a random independent 64-hex RESTRICTED_MODE_DEV_KEY. Never include this key in a mobile app, browser, client configuration or the public Gateway. NODE_ENV=production always denies these endpoints even if the dev flag is set. The regular Gateway has no restricted-mode routes; spoofed edition headers grant nothing.

Internal POST /internal/v1/restricted-mode/unlock {password} requires normal bearer session, verified age, unsuspended account, fresh password and trusted development key. Returns a separate opaque restrictedToken (only SHA-256 digest stored) tied to that normal session, expires at most 5 minutes or at normal session expiration, whichever is earlier. Max five attempts/account per 15 minutes, including successes; two concurrent unlock password operations per process. Issuing a new grant replaces the previous one for that session. POST /internal/v1/restricted-mode/check {restrictedToken} checks current session, grant, age and suspension. POST /internal/v1/restricted-mode/lock revokes grant and increments session generation without terminating normal login. Generation check prevents an unlock already verifying a password from succeeding after a committed lock; client must still cancel outstanding requests and discard late responses. Logout, global suspension, or age revocation delete normal sessions and cascade grant deletion. No refresh, biometrics, background monitoring, public unlock, classification, media release or production restricted-content authorization.

Future full-edition gateway must authenticate a trusted distribution/session policy, not a user-supplied header or static embedded secret. Server authorization cannot reliably determine whether a mobile app is in the foreground. Client must clear grant from memory on leaving the app, lock screen or background, send best-effort lock, discard late responses, avoid previews/notifications and require re-authentication on return; server expiry bounds disconnected revocation delay. No persistent grant storage on client. Regular/Play distribution must never provide restricted access or links. No production activation before provider verification, content policy enforcement and moderation are complete; no actual adult media support is introduced here.

## Private account security

GET /v1/auth/sessions returns up to 20 active session descriptors (independent UUID, createdAt nullable for legacy sessions, expiresAt, current). No token hash, IP, device fingerprint or profile association. DELETE /v1/auth/sessions/:id revokes an owned active session; POST /v1/auth/sessions/revoke-others revokes all except the caller. PUT /v1/auth/password accepts currentPassword and newPassword (12–128 characters), requires a different password and current password verification, with five attempts per account per 15 minutes and two concurrent change operations per service instance. Successful change atomically updates the Argon2id hash and deletes all sessions (including current); restricted grants cascade. Login prunes expired sessions and keeps at most 20 newest active sessions. No refresh token or new session is issued on change. These routes require authentication but not age approval; changing credentials does not modify age-verification state. Messenger revalidates every event and periodically (30 seconds); requests already authorized/in flight may finish. No email recovery, MFA or trusted provider yet. No public password reset route. Existing session identifiers are assigned randomly on migration; historical creation times remain unknown. Migration 007 required.

Successful password changes also reset the login attempt bucket for the authenticated account; unsuccessful changes do not reset it. The new credential must still pass the normal login rate limiter.

## Account challenges (private development contract)

Migration 008 adds independent email_verified_at and bounded challenge state per account/purpose. Eight cryptographically random digits, HMAC-SHA256 with a distinct 32-byte secret, expiry 10 minutes, at most five attempts, three issues per purpose per hour and no replacement before expiry. A valid code is consumed transactionally. Authenticated password change invalidates existing challenges. Recovery requires a previously confirmed email, revokes all sessions and grants, resets login/password-change limits and does not alter age approval. Historical accounts start with unverified email. No email change route.

Direct Identity routes only: GET /v1/auth/email-status (authenticated); POST /v1/auth/email-code (authenticated), POST /v1/auth/email-confirm {code} (authenticated); POST /v1/auth/recovery-request {email}, POST /v1/auth/recovery-confirm {email,code,newPassword}. Requests return generic 202 accepted without delivery confirmation; invalid/expired codes return 400. The code is never returned. Mail uses fixed local port 4110 with private credentials. Recovery timing can differ by account eligibility/delivery; not ready for public exposure. Neither Gateway nor Flutter nor LahosCTL enables these endpoints. All code operations require NODE_ENV other than production, ACCOUNT_MAIL_ENABLED=true and independent ACCOUNT_CODE_KEY and ACCOUNT_MAIL_KEY (64 lowercase hex). These are deliberately absent from managed configuration. Only use synthetic fixtures in isolated environments. Do not change production flags. Mail delivery failure preserves challenge cooldown; no automatic retry. No provider or real delivery validated. Process-wide two concurrent operations and 30 attempts/minute in addition to persistent account limits. PostgreSQL transaction prevents double consumption, but in-flight already authorized service requests may finish. No MFA, email change, automated cleanup or public reset yet. Test captures codes only within a fake local mail process with example.test addresses. 
