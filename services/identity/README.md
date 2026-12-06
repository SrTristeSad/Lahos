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
