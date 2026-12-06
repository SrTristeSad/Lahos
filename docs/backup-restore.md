# Backup and recovery — Identity

Use a PostgreSQL client version compatible with the server. Configure PGHOST, PGPORT, PGUSER, PGDATABASE and a protected .pgpass (0600); avoid passwords in commands or Git. Run scripts with a dedicated authorized operator. Backups contain sensitive account information and session hashes; store them on encrypted storage and copy to an encrypted off-machine destination. The scripts do not themselves encrypt or transfer backups.

```sh
export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=lahos_identity PGDATABASE=lahos_identity
export BACKUP_DIR=/secure/backups/lahos
bash scripts/backup-identity.sh
```

Check the checksum with sha256sum -c using the generated .sha256 file. Create a separate empty database owned by the service role, then set PGDATABASE to that database and run:

```sh
CONFIRM_RESTORE="$PGDATABASE" bash scripts/restore-identity.sh /secure/backups/lahos/identity-TIMESTAMP.dump
```

The restore refuses nonempty targets and runs in a single transaction. For migration, stop writes before the final backup, restore and verify the new service, then change DATABASE_URL and restart. Preserve configuration securely; never share the backup publicly. Retain the old instance offline until validation. Session tokens remain valid until expiry unless explicitly revoked. For a compromised machine, revoke all sessions instead of preserving them.

Backup scheduling, off-site replication, encryption tooling, retention and a verified restore drill remain required before production.
