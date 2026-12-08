#!/usr/bin/env python3
"""Local Linux installation and operations for Lahos. No Docker."""
import argparse
import contextlib
import fcntl
import hashlib
import io
import os
from pathlib import Path
import pwd
import grp
import re
import secrets
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import json
import lahos_backup as backup_tools
import lahos_monitor as monitor_tools
import lahos_media_review as media_review
import getpass
import time
import lahos_setup as setup_tools

ROOT = Path("/opt/lahos")
CONFIG = Path("/etc/lahos")
UNITS = Path("/etc/systemd/system")
BACKUPS = Path("/var/backups/lahos")
MEDIA = Path("/var/lib/lahos-media")
RESTORE_MARKER = Path("/etc/lahos/.restore-in-progress")
UPDATE_MARKER = Path("/etc/lahos/.update-in-progress")
RELEASES = Path("/opt/lahos-releases")
SERVICES = ("identity", "trust", "social", "messenger", "channels", "media",
            "discovery", "notifications", "admin", "mail", "gateway")
DATABASES = tuple(s for s in SERVICES if s not in ("discovery", "gateway", "mail"))
START_ORDER = ("identity", "trust", "media", "media-worker", "social", "messenger",
               "channels", "discovery", "notifications", "admin", "mail", "gateway")
PORTS = {s: 4101+i for i, s in enumerate(SERVICES[:-1])}
PORTS["gateway"] = 4100
PORTS["mail"] = 4110
LEGACY_SERVICES = tuple(s for s in SERVICES if s!="mail")
LEGACY_ORDER = tuple(s for s in START_ORDER if s!="mail")
MAIL_IDENTITY_ADDITIONS = {"ACCOUNT_MAIL_ENABLED":"false","ACCOUNT_CODE_KEY":"","ACCOUNT_MAIL_KEY":""}
HEALTH = {"identity": "/v1/health"}
HEX = re.compile(r"[a-f0-9]{64}")
MIGRATION = re.compile(r"[0-9]{3}_[a-z0-9_]+\.sql")
# Each credential has a single source; matching endpoints receive the same key.
LINKS = [
    [("identity", "SUBJECT_KEY")],
    *[[("identity", "SERVICE_KEY_"+s.upper()), (s, "IDENTITY_"+s.upper()+"_KEY")]
      for s in ("trust", "social", "messenger", "channels", "media", "notifications", "admin")],
    *[[("trust", "CALLER_KEY_"+s.upper()), (s, "TRUST_"+s.upper()+"_KEY")]
      for s in ("social", "messenger", "channels")],
    [("media", "CHANNELS_MEDIA_KEY"), ("channels", "CHANNELS_MEDIA_KEY")],
    [("media", "MESSENGER_MEDIA_KEY"), ("messenger", "MESSENGER_MEDIA_KEY")],
    [("messenger", "MESSENGER_NOTIFICATIONS_KEY"), ("notifications", "MESSENGER_NOTIFICATIONS_KEY")],
    [("messenger", "NOTIFICATIONS_MESSENGER_KEY"), ("notifications", "NOTIFICATIONS_MESSENGER_KEY")],
    [("trust", "ADMIN_REPORTS_KEY"), ("admin", "ADMIN_REPORTS_KEY")],
    *[[("admin", s.upper()+"_MODERATION_KEY"), (s, "ADMIN_MODERATION_KEY")]
      for s in ("social", "channels", "messenger")],
]

class Failure(Exception):
    pass

def run(args, **kwargs):
    return subprocess.run([str(x) for x in args], check=True, **kwargs)

def require_root():
    if os.geteuid() != 0:
        raise Failure("Execute com sudo.")

def require_tools():
    for name in ("git", "npm", "psql", "runuser", "useradd", "systemctl", "ffmpeg", "ffprobe"):
        if not shutil.which(name):
            raise Failure("Dependencia ausente: "+name)
    node = Path("/usr/bin/node")
    if not node.is_file() or int(run([node, "-p", "process.versions.node.split('.')[0]"], capture_output=True, text=True).stdout.strip()) < 22:
        raise Failure("Instale Node.js 22+ em /usr/bin/node antes de continuar.")

def service_user(service):
    return "lahos_"+("media" if service=="media-worker" else service)

def ensure_user(name):
    try:
        p = pwd.getpwnam(name)
    except KeyError:
        run(["useradd", "--system", "--user-group", "--no-create-home",
             "--home-dir", "/nonexistent", "--shell", "/usr/sbin/nologin", name])
        p = pwd.getpwnam(name)
    if p.pw_uid == 0 or p.pw_shell not in ("/usr/sbin/nologin", "/sbin/nologin", "/bin/false"):
        raise Failure("Usuario de sistema inseguro: "+name)
    return p

def read_env(path):
    result = {}
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        key, sep, value = line.partition("=")
        if not sep or not re.fullmatch(r"[A-Z][A-Z0-9_]*", key) or key in result or any(c.isspace() for c in value):
            raise Failure("Formato de ambiente invalido: "+str(path))
        result[key] = value
    return result

def make_config(source):
    envs = {s: read_env(source/"services"/s/".env.example") for s in SERVICES}
    for s, env in envs.items():
        env["HOST"] = "127.0.0.1"
        env["PORT"] = str(PORTS[s])
        env["NODE_ENV"] = "production"
        for key in list(env):
            if key.startswith("ALLOW_"):
                env[key] = "false"
        if s in DATABASES:
            env["DATABASE_URL"] = "postgresql://lahos_"+s+":"+secrets.token_hex(32)+"@127.0.0.1:5432/lahos_"+s
    for link in LINKS:
        key = secrets.token_hex(32)
        for s, name in link:
            envs[s][name] = key
    return envs

def configure():
    if CONFIG.exists():
        # Never silently rotate or fill a partially written configuration.
        load_config()
        print("Configuracao existente preservada.")
        return
    envs = make_config(ROOT)
    with tempfile.TemporaryDirectory(prefix=".lahos-config-", dir=CONFIG.parent) as d:
        temp = Path(d)/"config"
        temp.mkdir(mode=0o700)
        for s, env in envs.items():
            path = temp/(s+".env")
            with path.open("x") as file:
                file.write("".join(k+"="+v+"\n" for k,v in sorted(env.items())))
            path.chmod(0o600)
        temp.rename(CONFIG)
    print("Configuracao criada em /etc/lahos (root somente).")

def load_config(legacy=False):
    if CONFIG.is_symlink() or not CONFIG.is_dir() or CONFIG.stat().st_uid!=0 or CONFIG.stat().st_mode & 0o077:
        raise Failure("Diretorio de configuracao deve pertencer a root, modo 0700.")
    envs={}
    for s in (LEGACY_SERVICES if legacy else SERVICES):
        path=CONFIG/(s+".env")
        if path.is_symlink() or not path.is_file() or path.stat().st_uid!=0 or path.stat().st_mode & 0o077:
            raise Failure("Arquivo ausente ou inseguro: "+str(path))
        envs[s]=read_env(path)
        if s=="mail" and (envs[s].get("MAIL_DELIVERY_ENABLED")!="false" or any(envs[s].get(k)!="" for k in ("MAIL_RELAY_URL","MAIL_RELAY_TOKEN","MAIL_SERVICE_KEY"))):
            raise Failure("Entrega de email ainda nao habilitada na instalacao gerenciada.")
        if not legacy and s=="identity" and (envs[s].get("ACCOUNT_MAIL_ENABLED")!="false" or any(envs[s].get(k)!="" for k in ("ACCOUNT_CODE_KEY","ACCOUNT_MAIL_KEY"))):
            raise Failure("Recuperacao de conta ainda nao habilitada na instalacao gerenciada.")
        if envs[s].get("HOST")!="127.0.0.1" or envs[s].get("PORT")!=str(PORTS[s]) or envs[s].get("NODE_ENV")!="production" or any(v!="false" for k,v in envs[s].items() if k.startswith("ALLOW_")):
            raise Failure("Configuracao fora do perfil local seguro: "+s)
    for link in LINKS:
        values=[envs[s].get(k,"") for s,k in link]
        if not HEX.fullmatch(values[0]) or len(set(values))!=1:
            raise Failure("Credencial interna ausente ou divergente: "+link[0][1])
    for s in DATABASES:
        db_password(s,envs[s])
    return envs

def db_password(s, env):
    match=re.fullmatch(r"postgresql://lahos_"+s+r":([a-f0-9]{64})@127\.0\.0\.1:5432/lahos_"+s,env.get("DATABASE_URL",""))
    if not match:
        raise Failure("URL do banco fora do formato gerenciado: "+s)
    return match.group(1)

def pg_admin(sql):
    return run(["runuser","-u","postgres","--","/usr/bin/psql","-X","-w","-qAt","-v","ON_ERROR_STOP=1","-h","/var/run/postgresql","-p","5432","-d","postgres"],
               env={"PATH":"/usr/bin:/bin:/usr/sbin:/sbin","LANG":"C.UTF-8","PGCONNECT_TIMEOUT":"5"},
               input=sql,text=True,capture_output=True,timeout=60).stdout.strip()

def db_query(s, env, sql):
    # Credentials are passed only to the child process environment, never argv.
    child_env={"PATH":"/usr/bin:/bin","PGPASSWORD":db_password(s,env),"PGCONNECT_TIMEOUT":"5"}
    try:
        return run(["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-h","127.0.0.1","-p","5432","-U","lahos_"+s,"-d","lahos_"+s],
                   env=child_env,input=sql,text=True,capture_output=True).stdout.strip()
    except subprocess.CalledProcessError as exc:
        # Do not print raw diagnostics that might contain data or credentials.
        raise Failure("Falha SQL em "+s+"; verifique PostgreSQL e migracoes.") from exc

def databases():
    envs=load_config()
    run(["systemctl","start","postgresql.service"])
    for s in DATABASES:
        name="lahos_"+s
        role=pg_admin("SELECT rolname FROM pg_roles WHERE rolname='"+name+"';")
        if not role:
            pg_admin("CREATE ROLE "+name+" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '"+db_password(s,envs[s])+"';")
        else:
            safe=pg_admin("SELECT (rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls AND NOT EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=pg_roles.oid))::int FROM pg_roles WHERE rolname='"+name+"';")
            if safe!="1":raise Failure("Papel PostgreSQL inseguro: "+name)
        owner=pg_admin("SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname='"+name+"';")
        if not owner:
            pg_admin("CREATE DATABASE "+name+" OWNER "+name+";")
        elif owner!=name:
            raise Failure("Banco existente pertence a outro papel: "+name)
        if db_query(s,envs[s],"SELECT current_user;")!=name:
            raise Failure("Credenciais de banco divergentes: "+s)
        pg_admin("REVOKE CONNECT,TEMPORARY ON DATABASE "+name+" FROM PUBLIC;")
        print("Banco pronto: "+name)

def migration_body(text):
    # All retained migrations use an explicit outer BEGIN/COMMIT. Remove
    # exactly that wrapper so the migration and ledger row commit together.
    match=re.fullmatch(r"\s*BEGIN;\s*(.*?)\s*COMMIT;\s*",text,re.S|re.I)
    if not match:
        raise Failure("Migracao sem transacao externa padronizada.")
    return match.group(1)

def migrate():
    envs=load_config()
    # Only operate offline: migrations must not race running workers.
    for unit in START_ORDER:
        result=subprocess.run(["systemctl","is-active","--quiet","lahos-"+unit+".service"])
        if result.returncode==0:
            raise Failure("Pare a Lahos antes de migrar.")
    for s in DATABASES:
        env=envs[s]
        exists=db_query(s,env,"SELECT to_regclass('public.lahos_schema_migrations') IS NOT NULL;")
        if exists=="f":
            count=db_query(s,env,"SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f');")
            if count!="0":raise Failure("Banco existente sem historico de migracoes: "+s+". Nao sera adotado automaticamente.")
            db_query(s,env,"CREATE TABLE lahos_schema_migrations (filename text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());")
        files=sorted((ROOT/"services"/s/"migrations").glob("*.sql"))
        seen={}
        for path in files:
            if not MIGRATION.fullmatch(path.name) or path.is_symlink():
                raise Failure("Nome de migracao invalido: "+str(path))
            seen[path.name]=hashlib.sha256(path.read_bytes()).hexdigest()
        applied=db_query(s,env,"SELECT filename||' '||sha256 FROM lahos_schema_migrations ORDER BY filename;")
        rows=dict(line.split(" ",1) for line in applied.splitlines() if line)
        for filename,sha in rows.items():
            if seen.get(filename)!=sha:raise Failure("Migracao aplicada ausente ou alterada: "+s+"/"+filename)
        # Refuse a historical gap; append-only migration sequence.
        if list(rows)!=list(seen)[:len(rows)]:raise Failure("Historico de migracoes fora de ordem: "+s)
        for path in files:
            if path.name in rows:continue
            body=migration_body(path.read_text())
            sql="BEGIN;\nSELECT pg_advisory_xact_lock(4101999);\n"+body+"\nINSERT INTO lahos_schema_migrations(filename,sha256) VALUES('"+path.name+"','"+seen[path.name]+"');\nCOMMIT;\n"
            db_query(s,env,sql)
            print("Aplicada: "+s+"/"+path.name)

def build_release(source, destination):
    require_tools()
    if destination.exists() or destination.is_symlink():
        raise Failure("Destino do release ja existe.")
    for s in SERVICES:
        ensure_user(service_user(s))
    build=ensure_user("lahos_build")
    # Install only tracked files from the chosen trusted commit, never local .env.
    commit=run(["git","-c","safe.directory="+str(source),"-C",source,"rev-parse","HEAD"],capture_output=True,text=True).stdout.strip()
    if not backup_tools.COMMIT.fullmatch(commit):raise Failure("Commit invalido.")
    data=run(["git","-c","safe.directory="+str(source),"-C",source,"archive","--format=tar",commit,"services","infrastructure","scripts","docs","README.md"],capture_output=True).stdout
    with tempfile.TemporaryDirectory(prefix=".lahos-install-",dir=ROOT.parent) as d:
        stage=Path(d)/"release"
        stage.mkdir()
        with tarfile.open(fileobj=io.BytesIO(data)) as archive:
            for member in archive.getmembers():
                if not (member.isfile() or member.isdir()) or Path(member.name).is_absolute() or ".." in Path(member.name).parts:
                    raise Failure("Arquivo nao permitido no pacote Git.")
            archive.extractall(stage,filter="data")
        # The build account can access the stage but not protected configuration.
        os.chmod(d,0o711)
        for path in [stage,*stage.rglob("*")]:
            os.chown(path,build.pw_uid,build.pw_gid,follow_symlinks=False)
        cache=stage/".npm-cache"
        cache.mkdir();os.chown(cache,build.pw_uid,build.pw_gid)
        for s in SERVICES:
            cwd=stage/"services"/s
            run(["runuser","-u","lahos_build","--","env","HOME="+str(stage),"npm_config_cache="+str(cache),"npm","install","--no-audit","--no-fund"],cwd=cwd)
            if s=="admin":
                run(["runuser","-u","lahos_build","--","env","HOME="+str(stage),"npm_config_cache="+str(cache),"npm","run","build:web"],cwd=cwd)
            if s=="identity":
                run(["runuser","-u","lahos_build","--","env","HOME="+str(stage),"npm_config_cache="+str(cache),"npm","run","build"],cwd=cwd)
        shutil.rmtree(cache)
        # Runtime service users cannot modify installed code. Do not follow
        # node_modules symlinks when changing ownership/permissions.
        for path in [stage,*stage.rglob("*")]:
            os.chown(path,0,0,follow_symlinks=False)
            if not path.is_symlink():
                path.chmod((stat.S_IMODE(path.stat().st_mode)&~0o022)| (0o755 if path.is_dir() else 0o444))
        (stage/".release-commit").write_text(commit+"\n")
        (stage/".release-commit").chmod(0o444)
        stage.rename(destination)
    return commit

def install(source):
    build_release(source,ROOT)
    print("Codigo instalado em /opt/lahos. Execute configure, databases, migrate e units.")

def units(legacy=False):
    load_config(legacy)
    for service in (LEGACY_ORDER if legacy else START_ORDER):
        name=service_user(service)
        ensure_user(name)
        content=(ROOT/"infrastructure"/"systemd"/("lahos-"+service+".service")).read_text()
        content=content.replace("User=lahos\n","User="+name+"\n").replace("Group=lahos\n","Group="+name+"\n")
        content=content.replace("[Unit]\n","[Unit]\nConditionPathExists=!/etc/lahos/.restore-in-progress\nConditionPathExists=!/etc/lahos/.update-in-progress\n")
        path=UNITS/("lahos-"+service+".service")
        if path.is_symlink():raise Failure("Unidade simbolica inesperada: "+str(path))
        fd,temp=tempfile.mkstemp(dir=UNITS,prefix=".lahos-unit-")
        try:
            with os.fdopen(fd,"w") as file:file.write(content)
            os.chmod(temp,0o644);os.replace(temp,path)
        finally:
            if os.path.exists(temp):os.unlink(temp)
    run(["systemctl","daemon-reload"])
    print("Unidades instaladas. Ainda nao iniciadas nem habilitadas.")

def unit_names(order=START_ORDER):
    return ["lahos-"+s+".service" for s in order]

def lifecycle(command):
    if command in ("start","enable") and (RESTORE_MARKER.exists() or UPDATE_MARKER.exists()):
        raise Failure("Restauracao incompleta; nao inicie nem habilite os servicos.")
    if command=="start":
        check_release_schema(load_config())
        for unit in unit_names():run(["systemctl","start",unit])
    elif command=="stop":
        # One stop transaction prevents new incoming requests first.
        for unit in unit_names(reversed(START_ORDER)):run(["systemctl","stop",unit])
    elif command=="enable":
        run(["systemctl","enable",*unit_names()])
    elif command=="disable":
        run(["systemctl","disable",*unit_names()])

def status():
    ok=True
    for s in START_ORDER:
        active=subprocess.run(["systemctl","is-active","lahos-"+s+".service"],capture_output=True,text=True).stdout.strip() or "unknown"
        health="-"
        if s in PORTS:
            health="ok" if monitor_tools.api_health(PORTS[s],HEALTH.get(s,"/health"))["ok"] else "failed"
        print(f"{s:16} {active:12} health={health}")
        ok=ok and active=="active" and health!="failed"
    return 0 if ok else 1

@contextlib.contextmanager
def exclusive():
    # This coordinates invocations on one host, not multiple machines.
    directory=Path("/run/lahosctl")
    directory.mkdir(mode=0o700,exist_ok=True)
    if directory.is_symlink() or directory.stat().st_uid!=0 or directory.stat().st_mode & 0o077:
        raise Failure("Diretorio de bloqueio inseguro.")
    fd=os.open(directory/"lock",os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,"a") as lock:
        try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError as exc:raise Failure("Outra operacao lahosctl esta em andamento.") from exc
        yield


def release_commit(root=None):
    path=(root or ROOT)/".release-commit"
    if path.is_symlink() or not path.is_file():
        raise Failure("Instalacao sem identificador de release; backup gerenciado indisponivel.")
    value=path.read_text().strip()
    if not backup_tools.COMMIT.fullmatch(value):
        raise Failure("Identificador de release invalido.")
    return value

def private_backup_root():
    BACKUPS.mkdir(mode=0o700,exist_ok=True)
    if BACKUPS.is_symlink() or not BACKUPS.is_dir() or BACKUPS.stat().st_uid!=0 or BACKUPS.stat().st_mode & 0o077:
        raise Failure("Diretorio de backups deve pertencer a root, modo 0700.")

def private_backup(name):
    if not backup_tools.NAME.fullmatch(name):
        raise Failure("Nome de backup invalido.")
    private_backup_root()
    path=BACKUPS/name
    if path.is_symlink() or not path.is_dir() or path.stat().st_uid!=0 or path.stat().st_mode & 0o077:
        raise Failure("Backup ausente ou inseguro.")
    # Root-only parent plus strict file ownership; reject unexpected links.
    for directory,dirs,files in os.walk(path,followlinks=False):
        for filename in dirs+files:
            child=Path(directory)/filename
            info=child.lstat()
            if info.st_uid!=0 or info.st_mode & 0o077 or not (stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode)) or (stat.S_ISREG(info.st_mode) and info.st_nlink!=1):
                raise Failure("Permissoes ou arquivo inseguro no backup.")
    return path

def require_offline(legacy=False):
    for unit in unit_names(LEGACY_ORDER if legacy else START_ORDER):
        state=subprocess.run(["systemctl","show","-p","ActiveState","--value",unit],capture_output=True,text=True,check=True).stdout.strip()
        if state not in ("inactive","failed"):
            raise Failure("Pare todos os servicos Lahos antes de continuar: "+unit)
    active=pg_admin("SELECT count(*) FROM pg_stat_activity WHERE datname IN ("+",".join("'lahos_"+s+"'" for s in DATABASES)+") AND pid<>pg_backend_pid();")
    if active!="0":raise Failure("Ha conexoes nos bancos Lahos; encerre clientes e workers manuais.")

def postgres_major():
    value=pg_admin("SHOW server_version_num;")
    return int(value)//10000

def schema_empty(s,env):
    return db_query(s,env,"SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%' AND c.relkind IN ('r','p','v','m','S','f');")=="0"

def check_release_schema(envs):
    for s in DATABASES:
        files=sorted((ROOT/"services"/s/"migrations").glob("*.sql"))
        expected=[p.name+" "+backup_tools.sha256(p) for p in files]
        actual=db_query(s,envs[s],"SELECT filename||' '||sha256 FROM lahos_schema_migrations ORDER BY filename;").splitlines()
        if actual!=expected:raise Failure("Esquema nao corresponde ao release: "+s)

def backup_all(legacy=False):
    if RESTORE_MARKER.exists() or UPDATE_MARKER.exists():raise Failure("Manutencao incompleta.")
    private_backup_root()
    envs=load_config(legacy)
    services=LEGACY_SERVICES if legacy else SERVICES
    if envs["media"].get("MEDIA_ROOT")!=str(MEDIA):raise Failure("MEDIA_ROOT fora do perfil gerenciado.")
    release=release_commit()
    require_offline(legacy)
    check_release_schema(envs)
    major=postgres_major()
    backup_tools.check_client_versions(major)
    now=backup_tools.timestamp()
    name="lahos-"+now+"-"+secrets.token_hex(4)
    final=BACKUPS/name
    with tempfile.TemporaryDirectory(prefix=".partial-",dir=BACKUPS) as d:
        stage=Path(d)/"snapshot"
        stage.mkdir(mode=0o700)
        (stage/"config").mkdir(mode=0o700)
        (stage/"databases").mkdir(mode=0o700)
        for service in services:
            dest=stage/"config"/(service+".env")
            shutil.copyfile(CONFIG/(service+".env"),dest)
            dest.chmod(0o600)
        for service in DATABASES:
            dump=stage/"databases"/(service+".dump")
            run(backup_tools.dump_args(service,dump),env=backup_tools.pg_env(db_password(service,envs[service])),capture_output=True)
            dump.chmod(0o600)
            run(["pg_restore","--list",dump],capture_output=True)
            print("Backup concluido: "+service)
        backup_tools.copy_media(MEDIA,stage/"media")
        manifest={"format":backup_tools.FORMAT,"release":release,"createdAt":now,"postgresMajor":major,"files":backup_tools.inventory(stage)}
        (stage/"manifest.json").write_text(json.dumps(manifest,sort_keys=True,indent=2)+"\n")
        (stage/"manifest.json").chmod(0o600)
        backup_tools.verify(stage,services,DATABASES,release)
        if final.exists():raise Failure("Nome de backup ja existe.")
        stage.rename(final)
    print("Backup criado: "+str(final))
    print("Os servicos permanecem parados. Arquivos NAO criptografados.")
    return name

def verify_backup(name):
    path=private_backup(name)
    manifest=backup_tools.verify(path,SERVICES,DATABASES)
    backup_tools.check_client_versions(manifest["postgresMajor"])
    for s in DATABASES:
        run(["pg_restore","--list",path/"databases"/(s+".dump")],capture_output=True)
    print("Integridade verificada. Release: "+manifest["release"])
    print("PostgreSQL major: "+str(manifest["postgresMajor"]))
    print("Verificacao nao substitui um teste de restauracao.")

def restore_config_from(path):
    if CONFIG.exists():
        load_config()
        for s in SERVICES:
            if (CONFIG/(s+".env")).read_bytes()!=(path/"config"/(s+".env")).read_bytes():
                raise Failure("Configuracao existente divergente; nao sera sobrescrita.")
        return
    with tempfile.TemporaryDirectory(prefix=".lahos-restore-config-",dir=CONFIG.parent) as d:
        stage=Path(d)/"config"
        stage.mkdir(mode=0o700)
        for s in SERVICES:
            target=stage/(s+".env")
            shutil.copyfile(path/"config"/(s+".env"),target)
            target.chmod(0o600)
        stage.rename(CONFIG)

def restore_all(name,confirm):
    if confirm!=name:raise Failure("Confirme explicitamente o nome do backup com --confirm.")
    path=private_backup(name)
    manifest=backup_tools.verify(path,SERVICES,DATABASES,release_commit())
    if postgres_major()!=manifest["postgresMajor"]:raise Failure("Versao major do PostgreSQL divergente.")
    backup_tools.check_client_versions(manifest["postgresMajor"])
    require_offline()
    if RESTORE_MARKER.exists() or UPDATE_MARKER.exists():raise Failure("Manutencao anterior incompleta; inspecione o destino manualmente.")
    if MEDIA.is_symlink() or (MEDIA.exists() and (not MEDIA.is_dir() or any(MEDIA.iterdir()))):
        raise Failure("Destino de midia nao esta vazio.")
    # Refuse preexisting databases with objects, before copying config.
    for s in DATABASES:
        owner=pg_admin("SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname='lahos_"+s+"';")
        if owner:
            if owner!="lahos_"+s:raise Failure("Banco com proprietario divergente: "+s)
            if not CONFIG.exists():raise Failure("Banco existente sem configuracao local: "+s)
            env=load_config()[s]
            if not schema_empty(s,env):raise Failure("Banco de destino nao esta vazio: "+s)
        run(["pg_restore","--list",path/"databases"/(s+".dump")],capture_output=True)
    restore_config_from(path)
    envs=load_config()
    if envs["media"].get("MEDIA_ROOT")!=str(MEDIA):raise Failure("MEDIA_ROOT fora do perfil gerenciado.")
    # Persistent marker survives restart; no automatic destructive rollback.
    with RESTORE_MARKER.open("x") as file:file.write(name+"\n")
    RESTORE_MARKER.chmod(0o600)
    databases()
    require_offline()
    if not all(schema_empty(s,envs[s]) for s in DATABASES):raise Failure("Banco de destino nao esta vazio.")
    for s in DATABASES:
        run(backup_tools.restore_args(s,path/"databases"/(s+".dump")),env=backup_tools.pg_env(db_password(s,envs[s])),capture_output=True)
        print("Restaurado: "+s)
    check_release_schema(envs)
    media_user=ensure_user(service_user("media"))
    with tempfile.TemporaryDirectory(prefix=".lahos-media-restore-",dir=MEDIA.parent) as d:
        stage=Path(d)/"media"
        backup_tools.copy_media(path/"media",stage)
        for file in [stage,*stage.rglob("*")]:
            os.chown(file,media_user.pw_uid,media_user.pw_gid,follow_symlinks=False)
        if MEDIA.exists():MEDIA.rmdir()
        stage.rename(MEDIA)
    RESTORE_MARKER.unlink()
    print("Restauracao concluida. Instale as unidades, inicie e valide manualmente.")


def migration_manifest(root,service):
    files=sorted((root/"services"/service/"migrations").glob("*.sql"))
    if not files or any(p.is_symlink() or not MIGRATION.fullmatch(p.name) for p in files):
        raise Failure("Migracoes ausentes ou invalidas: "+service)
    return [p.name+" "+backup_tools.sha256(p) for p in files]

def compatible_history(actual,expected,append=False):
    return actual==expected[:len(actual)] if append else actual==expected

def check_candidate(root,envs,append):
    expected=make_config(root)
    for service in SERVICES:
        if set(expected[service])!=set(envs[service]):
            raise Failure("Configuracao mudou: "+service+"; requer revisao manual.")
        for key,value in expected[service].items():
            if key.endswith("_URL") and key!="DATABASE_URL" and value!=envs[service][key]:
                raise Failure("Endpoint mudou: "+service+"/"+key)
    for unit in START_ORDER:
        if not (root/"infrastructure/systemd"/("lahos-"+unit+".service")).is_file():
            raise Failure("Unidade ausente: "+unit)
    # Older releases without this protocol cannot be selected by rollback.
    if "def update_release(" not in (root/"scripts/lahosctl.py").read_text():
        raise Failure("Release sem protocolo de atualizacao.")
    for service in DATABASES:
        actual=db_query(service,envs[service],"SELECT filename||' '||sha256 FROM lahos_schema_migrations ORDER BY filename;").splitlines()
        if not compatible_history(actual,migration_manifest(root,service),append):
            raise Failure("Esquema incompativel: "+service)

def release_store():
    RELEASES.mkdir(mode=0o700,exist_ok=True)
    if RELEASES.is_symlink() or not RELEASES.is_dir() or RELEASES.stat().st_uid!=0 or RELEASES.stat().st_mode & 0o077:
        raise Failure("Diretorio de releases inseguro.")

def prepare_switch():
    if RESTORE_MARKER.exists() or UPDATE_MARKER.exists():
        raise Failure("Manutencao incompleta; recuperacao manual necessaria.")
    release_store()
    envs=load_config()
    require_offline()
    check_release_schema(envs)
    old=release_commit()
    if (RELEASES/old).exists() or (RELEASES/old).is_symlink():
        raise Failure("Release ativo ja arquivado.")
    return envs,old

def switch_release(candidate,old,new,action,envs):
    # Install maintenance conditions before creating the persistent marker.
    units()
    name=backup_all()
    require_offline()
    with UPDATE_MARKER.open("x") as file:
        json.dump({"old":old,"new":new,"backup":name,"action":action},file)
    UPDATE_MARKER.chmod(0o600)
    ROOT.rename(RELEASES/old)
    candidate.rename(ROOT)
    if release_commit()!=new:raise Failure("Identificador de release divergente.")
    if action=="update":migrate()
    check_release_schema(envs)
    units()
    UPDATE_MARKER.unlink()
    print("Release ativo: "+new+"; backup: "+name)
    print("Servicos permanecem parados. Valide antes de iniciar.")

def update_release(source):
    envs,old=prepare_switch()
    with tempfile.TemporaryDirectory(prefix=".lahos-update-",dir=ROOT.parent) as d:
        candidate=Path(d)/"candidate"
        new=build_release(source,candidate)
        if new==old:raise Failure("Commit ja instalado.")
        if (RELEASES/new).exists() or (RELEASES/new).is_symlink():
            raise Failure("Release ja arquivado; use rollback.")
        check_candidate(candidate,envs,True)
        switch_release(candidate,old,new,"update",envs)

def rollback_release(target,confirm):
    if target!=confirm or not backup_tools.COMMIT.fullmatch(target):
        raise Failure("Confirme o commit completo com --confirm.")
    envs,old=prepare_switch()
    candidate=RELEASES/target
    if target==old or candidate.is_symlink() or not candidate.is_dir() or candidate.stat().st_uid!=0 or candidate.stat().st_mode & 0o022 or release_commit(candidate)!=target:
        raise Failure("Release arquivado ausente ou inseguro.")
    check_candidate(candidate,envs,False)
    switch_release(candidate,old,target,"rollback",envs)

def version():
    print("Ativo: "+release_commit())
    if RELEASES.exists():
        release_store()
        for path in sorted(RELEASES.iterdir()):
            if backup_tools.COMMIT.fullmatch(path.name) and path.is_dir() and not path.is_symlink():
                print("Arquivado: "+path.name)
    if UPDATE_MARKER.exists():
        print("ATENCAO: manutencao interrompida.")


def diagnose(as_json=False,publish=False):
    try:
        envs=load_config()
        passwords={s:db_password(s,envs[s]) for s in monitor_tools.QUERIES}
    except (Failure,OSError):
        passwords={}
    snap=monitor_tools.collect(PORTS,HEALTH,START_ORDER,DATABASES,
        {"system":Path("/"),"code":ROOT,"media":MEDIA,"backup":BACKUPS if BACKUPS.exists() else BACKUPS.parent},
        passwords,RESTORE_MARKER.exists() or UPDATE_MARKER.exists())
    if publish:
        try:snap["release"]=release_commit()
        except (Failure,OSError):snap["release"]=None
        snap["backups"]=monitor_tools.backup_inventory(BACKUPS)
        monitor_tools.publish_snapshot(snap,Path("/run/lahos-monitor"),grp.getgrnam("lahos_admin").gr_gid)
    if as_json:print(json.dumps(snap,sort_keys=True,ensure_ascii=False))
    else:monitor_tools.print_summary(snap)
    return 1 if snap["alerts"] else 0

def monitor_enable():
    load_config()
    if RESTORE_MARKER.exists() or UPDATE_MARKER.exists():
        raise Failure("Manutencao incompleta.")
    for suffix in ("service","timer"):
        name="lahos-monitor."+suffix
        source=ROOT/"infrastructure"/"systemd"/name
        target=UNITS/name
        if target.is_symlink():raise Failure("Unidade simbolica inesperada.")
        fd,temp=tempfile.mkstemp(dir=UNITS,prefix=".lahos-monitor-")
        try:
            with os.fdopen(fd,"w") as file:file.write(source.read_text())
            os.chmod(temp,0o644);os.replace(temp,target)
        finally:
            if os.path.exists(temp):os.unlink(temp)
    run(["systemctl","daemon-reload"])
    run(["systemctl","enable","--now","lahos-monitor.timer"])
    print("Monitoramento local habilitado. Consulte monitor logs.")

def monitor_action(action):
    if action=="disable":
        run(["systemctl","disable","--now","lahos-monitor.timer"])
        run(["systemctl","stop","lahos-monitor.service"])
    elif action=="status":
        run(["systemctl","status","lahos-monitor.timer","--no-pager"])
    elif action=="logs":
        run(["journalctl","-u","lahos-monitor.service","-n","20","--no-pager"])

def media_review_action(args):
    if RESTORE_MARKER.exists() or UPDATE_MARKER.exists():
        raise Failure("Manutencao anterior incompleta.")
    envs=load_config()
    # Never race the worker, downloads, classification or a release change.
    require_offline()
    check_release_schema(envs)
    if args.command=="media-review":
        sql=media_review.review_sql(args.classification,args.limit)
    elif args.command=="media-history":
        sql=media_review.history_sql(args.asset)
    else:
        # The reason is supplied interactively, not stored in shell history.
        reason=getpass.getpass("Justificativa da quarentena: ")
        sql=media_review.quarantine_sql(args.asset,args.operation,reason,args.confirm)
    raw=db_query("media",envs["media"],sql)
    print(json.dumps(media_review.parse_result(raw),ensure_ascii=True,indent=2))
    if args.command=="media-quarantine":
        print("Quarentena registrada; arquivos preservados. Nenhuma liberacao automatica.")

def host_check(as_json=False):
    checks=setup_tools.host_checks(PORTS.values())
    if as_json:
        print(json.dumps({"checks":checks,"ready":not setup_tools.failed(checks)},ensure_ascii=True,indent=2))
    else:
        for item in checks:
            label="OK" if item["ok"] else ("ERRO" if item["blocking"] else "AVISO")
            print(label,item["check"],"-",item["detail"])
        if setup_tools.failed(checks):
            print("Pacotes Ubuntu sugeridos: "+" ".join(setup_tools.APT_PACKAGES))
            print("Node.js 22+ deve ser instalado separadamente por fonte confiavel.")
    return 1 if setup_tools.failed(checks) else 0

def fresh_setup(source,confirmed,start=False):
    # Only initial installs; never use this command to update or recover.
    commit=run(["git","-c","safe.directory="+str(source),"-C",source,"rev-parse","HEAD"],capture_output=True,text=True).stdout.strip()
    if not setup_tools.valid_commit(confirmed) or commit!=confirmed:
        raise Failure("Confirme o SHA completo de HEAD confiavel com --confirm.")
    for path in (ROOT,CONFIG,MEDIA,RELEASES,*[UNITS/u for u in unit_names()],
                 UNITS/"lahos-monitor.timer",UNITS/"lahos-monitor.service"):
        if path.exists() or path.is_symlink():
            raise Failure("Instalacao ou dados existentes: "+str(path)+". Use os comandos de manutencao.")
    if host_check()!=0:
        raise Failure("Requisitos do host nao atendidos.")
    for unit in [*unit_names(),"lahos-monitor.timer","lahos-monitor.service"]:
        state=run(["systemctl","show","-p","LoadState","--value",unit],capture_output=True,text=True).stdout.strip()
        if state!="not-found":
            raise Failure("Unidade existente ou estado desconhecido: "+unit)
    # PostgreSQL must already be running. Never adopt existing roles/databases.
    if pg_admin("SELECT current_setting('server_version_num')::int/10000;")!="16":
        raise Failure("PostgreSQL local deve ser major 16.")
    names=",".join("'lahos_"+s+"'" for s in DATABASES)
    count=pg_admin("SELECT (SELECT count(*) FROM pg_roles WHERE rolname IN ("+names+"))+(SELECT count(*) FROM pg_database WHERE datname IN ("+names+"));")
    if count!="0":
        raise Failure("Papeis ou bancos Lahos existentes; nao sera feita adocao automatica.")
    print("Instalacao inicial do commit",commit,flush=True)
    # A failed stage preserves all state. No destructive rollback.
    for label,action in (("install",lambda:install(source)),("configure",configure),
                         ("databases",databases),("migrate",migrate),("units",units)):
        print("Etapa:",label,flush=True)
        action()
    check_release_schema(load_config())
    if start:
        lifecycle("start")
        if not wait_healthy():
            raise Failure("Inicio sem saude confirmada. Consulte status/logs; nao habilitado no boot.")
    print("Instalacao preparada. Inicializacao automatica nao foi habilitada.")
    print("Crie o primeiro administrador com admin-bootstrap; consulte status.")

def wait_healthy(timeout=90):
    deadline=time.monotonic()+timeout
    while time.monotonic()<deadline:
        if all(subprocess.run(["systemctl","is-active","--quiet",unit],timeout=5).returncode==0
               for unit in unit_names()) and all(monitor_tools.api_health(port,HEALTH.get(service,"/health"))["ok"]
                                               for service,port in PORTS.items()):
            return True
        time.sleep(2)
    return False

def admin_bootstrap(username):
    if RESTORE_MARKER.exists() or UPDATE_MARKER.exists():
        raise Failure("Manutencao incompleta.")
    if not sys.stdin.isatty():
        raise Failure("Use um terminal interativo para criar o administrador.")
    envs=load_config()
    check_release_schema(envs)
    if db_query("admin",envs["admin"],"SELECT count(*) FROM administrators;")!="0":
        raise Failure("Ja existe administrador. Bootstrap nao altera credenciais.")
    account=ensure_user(service_user("admin"))
    if account.pw_uid==0:
        raise Failure("Usuario administrativo inseguro.")
    try:
        user,password=setup_tools.owner_credentials(username,getpass.getpass("Senha do administrador: "),
                                                  getpass.getpass("Confirme a senha: "))
    except ValueError as exc:
        raise Failure(str(exc)) from exc
    # The Node bootstrap enforces a transaction lock and unique first owner.
    # No password or DATABASE_URL in argv, output, or shell history.
    env={"PATH":"/usr/bin:/bin:/usr/sbin:/sbin","LANG":"C.UTF-8",
         "HOME":"/nonexistent","DATABASE_URL":envs["admin"]["DATABASE_URL"],"NODE_ENV":"production"}
    result=subprocess.run(["runuser","-u",service_user("admin"),"--","/usr/bin/node",
                           str(ROOT/"services/admin/src/bootstrap.mjs"),user],
                          cwd=ROOT/"services/admin",env=env,input=password+"\n",
                          text=True,capture_output=True,timeout=30)
    if result.returncode!=0:
        raise Failure("Bootstrap falhou. Confira banco, usuario e existencia de administrador.")
    print("Primeiro administrador criado. Painel em http://127.0.0.1:4109 via tunel SSH.")

def mail_upgrade_config(old_envs,candidate):
    """Only add the exact dormant mail configuration; preserve every old value."""
    if set(old_envs)!=set(LEGACY_SERVICES):
        raise Failure("Topologia de origem nao suportada.")
    expected=make_config(candidate)
    result={name:dict(env) for name,env in old_envs.items()}
    if set(result["identity"]) & set(MAIL_IDENTITY_ADDITIONS):
        raise Failure("Configuracao Mail parcial ou preexistente.")
    result["identity"].update(MAIL_IDENTITY_ADDITIONS)
    result["mail"]=expected["mail"]
    if result["mail"]!={"PORT":"4110","HOST":"127.0.0.1","NODE_ENV":"production",
                       "MAIL_DELIVERY_ENABLED":"false","MAIL_SERVICE_KEY":"",
                       "MAIL_RELAY_URL":"","MAIL_RELAY_TOKEN":""}:
        raise Failure("Contrato Mail inesperado no candidato.")
    for service in SERVICES:
        if set(result[service])!=set(expected[service]):
            raise Failure("Alteracao de configuracao nao suportada: "+service)
        for key,value in expected[service].items():
            if key.endswith("_URL") and key!="DATABASE_URL" and result[service][key]!=value:
                raise Failure("Endpoint alterado: "+service+"/"+key)
    return result

def write_upgrade_env(name,values,original=None):
    path=CONFIG/(name+".env")
    if original is None:
        if path.exists() or path.is_symlink():raise Failure("Arquivo ja existente: "+name)
    elif path.is_symlink() or path.read_bytes()!=original:
        raise Failure("Configuracao alterada durante manutencao: "+name)
    fd,temp=tempfile.mkstemp(prefix=".mail-upgrade-",dir=CONFIG)
    try:
        with os.fdopen(fd,"w") as file:
            if original is not None:
                file.write(original.decode("utf-8"))
                if not original.endswith(b"\n"):file.write("\n")
            file.write("".join(k+"="+v+"\n" for k,v in sorted(values.items())))
            file.flush()
            os.fsync(file.fileno())
        os.chmod(temp,0o600)
        if original is None:
            os.link(temp,path)
        else:
            os.replace(temp,path)
        directory=os.open(CONFIG,os.O_RDONLY|os.O_DIRECTORY)
        try:os.fsync(directory)
        finally:os.close(directory)
    finally:
        if os.path.exists(temp):os.unlink(temp)

def upgrade_mail(source,confirmed):
    if RESTORE_MARKER.exists() or UPDATE_MARKER.exists():
        raise Failure("Manutencao incompleta; recuperacao manual necessaria.")
    if not setup_tools.valid_commit(confirmed):
        raise Failure("Confirme o SHA completo do candidato confiavel.")
    old=release_commit()
    if old==confirmed:raise Failure("Commit ja instalado.")
    if (ROOT/"services/mail").exists() or (CONFIG/"mail.env").exists() or (CONFIG/"mail.env").is_symlink():
        # Standalone Mail source exists in some pre-integration releases;
        # only the managed unit/config determines whether it is installed.
        if (CONFIG/"mail.env").exists() or (CONFIG/"mail.env").is_symlink():
            raise Failure("Mail ja configurado ou instalacao parcial.")
    if (UNITS/"lahos-mail.service").exists() or (UNITS/"lahos-mail.service").is_symlink():
        raise Failure("Unidade Mail preexistente.")
    state=run(["systemctl","show","-p","LoadState","--value","lahos-mail.service"],capture_output=True,text=True).stdout.strip()
    if state!="not-found":raise Failure("Unidade Mail externa ou estado desconhecido.")
    for unit in ("lahos-monitor.timer","lahos-monitor.service"):
        state=run(["systemctl","show","-p","ActiveState","--value",unit],capture_output=True,text=True).stdout.strip()
        if state not in ("inactive","failed"):raise Failure("Desative o monitor antes da atualizacao.")
    # Refuse a different application listening on the new port.
    import socket
    with socket.socket() as sock:
        try:sock.bind(("127.0.0.1",4110))
        except OSError as exc:raise Failure("Porta Mail 4110 ocupada.") from exc
    envs=load_config(legacy=True)
    if set(p.name for p in CONFIG.iterdir())!={s+".env" for s in LEGACY_SERVICES}:
        raise Failure("Arquivos de configuracao inesperados.")
    original=(CONFIG/"identity.env").read_bytes()
    require_offline(legacy=True)
    check_release_schema(envs)
    release_store()
    if any((RELEASES/sha).exists() or (RELEASES/sha).is_symlink() for sha in (old,confirmed)):
        raise Failure("Release ja arquivado.")
    with tempfile.TemporaryDirectory(prefix=".lahos-mail-upgrade-",dir=ROOT.parent) as d:
        candidate=Path(d)/"candidate"
        # Pin the selected commit before invoking build, and check the result.
        selected=run(["git","-c","safe.directory="+str(source),"-C",source,"rev-parse","HEAD"],capture_output=True,text=True).stdout.strip()
        if selected!=confirmed:raise Failure("HEAD nao corresponde ao SHA confirmado.")
        new=build_release(source,candidate)
        if new!=confirmed:raise Failure("Candidato mudou durante compilacao.")
        expanded=mail_upgrade_config(envs,candidate)
        check_candidate(candidate,expanded,True)
        # Refresh existing units with maintenance conditions before the marker.
        units(legacy=True)
        name=backup_all(legacy=True)
        require_offline(legacy=True)
        with UPDATE_MARKER.open("x") as file:
            json.dump({"old":old,"new":new,"backup":name,"action":"upgrade-mail"},file)
            file.flush()
            os.fsync(file.fileno())
        UPDATE_MARKER.chmod(0o600)
        directory=os.open(CONFIG,os.O_RDONLY|os.O_DIRECTORY)
        try:os.fsync(directory)
        finally:os.close(directory)
        # No destructive rollback. Marker persists if any following step fails.
        write_upgrade_env("identity",MAIL_IDENTITY_ADDITIONS,original)
        write_upgrade_env("mail",expanded["mail"])
        ROOT.rename(RELEASES/old)
        candidate.rename(ROOT)
        if release_commit()!=new:raise Failure("Identificador de release divergente.")
        migrate()
        check_release_schema(load_config())
        units()
        UPDATE_MARKER.unlink()
        print("Topologia Mail adicionada; backup anterior: "+name)
        print("Entrega desabilitada. Servicos parados; valide antes de iniciar.")

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    sub=parser.add_subparsers(dest="command",required=True)
    install_parser=sub.add_parser("install",help="instala codigo de checkout Git confiavel")
    install_parser.add_argument("--source",type=Path,default=Path(__file__).resolve().parents[1])
    host=sub.add_parser("host-check");host.add_argument("--json",action="store_true")
    setup=sub.add_parser("setup");setup.add_argument("--source",type=Path,default=Path(__file__).resolve().parents[1]);setup.add_argument("--confirm",required=True);setup.add_argument("--start",action="store_true")
    admin=sub.add_parser("admin-bootstrap");admin.add_argument("username")
    for cmd in ("configure","databases","migrate","units","start","stop","enable","disable","status"):
        sub.add_parser(cmd)
    logs=sub.add_parser("logs");logs.add_argument("service",choices=START_ORDER)
    sub.add_parser("backup")
    sub.add_parser("version")
    diag=sub.add_parser("diagnose");diag.add_argument("--json",action="store_true");diag.add_argument("--publish",action="store_true")
    monitor=sub.add_parser("monitor");monitor.add_argument("action",choices=("enable","disable","status","logs"))
    update=sub.add_parser("update");update.add_argument("--source",type=Path,required=True)
    mail=sub.add_parser("upgrade-mail");mail.add_argument("--source",type=Path,required=True);mail.add_argument("--confirm",required=True)
    rollback=sub.add_parser("rollback");rollback.add_argument("commit");rollback.add_argument("--confirm",required=True)
    verify=sub.add_parser("verify-backup");verify.add_argument("name")
    restore=sub.add_parser("restore");restore.add_argument("name");restore.add_argument("--confirm",required=True)
    review=sub.add_parser("media-review");review.add_argument("--classification",choices=media_review.STATES,default="pending");review.add_argument("--limit",type=int,default=50)
    history=sub.add_parser("media-history");history.add_argument("asset")
    quarantine=sub.add_parser("media-quarantine");quarantine.add_argument("asset");quarantine.add_argument("--operation",required=True);quarantine.add_argument("--confirm",required=True)
    args=parser.parse_args()
    if args.command=="host-check":return host_check(args.json)
    require_root()
    if args.command=="status":return status()
    if args.command=="monitor" and args.action!="enable":
        monitor_action(args.action);return 0
    if args.command=="logs":
        run(["journalctl","-u","lahos-"+args.service+".service","-n","100","--no-pager"]);return 0
    with exclusive():
        if args.command=="setup":fresh_setup(args.source.resolve(),args.confirm,args.start)
        elif args.command=="admin-bootstrap":admin_bootstrap(args.username)
        elif args.command=="install":install(args.source.resolve())
        elif args.command in ("start","stop","enable","disable"):lifecycle(args.command)
        elif args.command=="backup":backup_all()
        elif args.command=="version":version()
        elif args.command=="diagnose":return diagnose(args.json,args.publish)
        elif args.command=="monitor":monitor_enable()
        elif args.command=="update":update_release(args.source.resolve())
        elif args.command=="upgrade-mail":upgrade_mail(args.source.resolve(),args.confirm)
        elif args.command=="rollback":rollback_release(args.commit,args.confirm)
        elif args.command=="verify-backup":verify_backup(args.name)
        elif args.command=="restore":restore_all(args.name,args.confirm)
        elif args.command in ("media-review","media-history","media-quarantine"):media_review_action(args)
        else:{"configure":configure,"databases":databases,"migrate":migrate,"units":units}[args.command]()
    return 0

if __name__=="__main__":
    os.umask(0o077)
    try:sys.exit(main())
    except (Failure,media_review.ReviewError,backup_tools.BackupError,subprocess.SubprocessError,OSError) as exc:
        # A failed postgres admin command can include password SQL in stderr;
        # never print captured subprocess output.
        print("Erro:",str(exc),file=sys.stderr)
        sys.exit(1)
