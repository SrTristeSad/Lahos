"""Offline backup helpers. Only trusted local administrator backups."""
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile

NAME = re.compile(r"lahos-[0-9]{8}T[0-9]{6}Z-[a-f0-9]{8}")
SHA = re.compile(r"[a-f0-9]{64}")
COMMIT = re.compile(r"[a-f0-9]{40}")
FORMAT = 1

class BackupError(Exception):
    pass

def sha256(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024*1024), b""):
            h.update(chunk)
    return h.hexdigest()

def inventory(root):
    """Inventory regular files; reject links and special files."""
    result = {}
    for directory, dirs, files in os.walk(root, followlinks=False):
        base = Path(directory)
        for name in dirs + files:
            path = base / name
            st = path.lstat()
            if stat.S_ISLNK(st.st_mode) or not (stat.S_ISDIR(st.st_mode) or stat.S_ISREG(st.st_mode)):
                raise BackupError("Link ou arquivo especial no backup.")
            if stat.S_ISREG(st.st_mode):
                if st.st_nlink != 1:
                    raise BackupError("Hard link no backup.")
                relative = path.relative_to(root).as_posix()
                if relative != "manifest.json":
                    result[relative] = {"size": st.st_size, "sha256": sha256(path)}
    return result

def verify(root, services, databases, release=None):
    manifest_path = root / "manifest.json"
    if manifest_path.is_symlink() or not manifest_path.is_file() or manifest_path.stat().st_size > 16*1024*1024:
        raise BackupError("Manifesto ausente ou invalido.")
    try:
        manifest = json.loads(manifest_path.read_text())
        if set(manifest) != {"format","release","createdAt","files","postgresMajor"} or manifest["format"] != FORMAT:
            raise ValueError()
        if not COMMIT.fullmatch(manifest["release"]) or type(manifest["postgresMajor"]) is not int or manifest["postgresMajor"] < 12:
            raise ValueError()
        if not isinstance(manifest["files"], dict):
            raise ValueError()
    except (ValueError, TypeError, KeyError) as exc:
        raise BackupError("Manifesto invalido.") from exc
    if release is not None and manifest["release"] != release:
        raise BackupError("Instale exatamente o commit do backup antes de restaurar.")
    actual = inventory(root)
    if actual != manifest["files"]:
        raise BackupError("Integridade do backup invalida.")
    required = {"config/"+s+".env" for s in services} | {"databases/"+s+".dump" for s in databases}
    if not required.issubset(actual) or any(p not in required and not p.startswith("media/") for p in actual):
        raise BackupError("Estrutura do backup invalida.")
    for d in ("config","databases","media"):
        if not (root/d).is_dir() or (root/d).is_symlink():
            raise BackupError("Diretorio de backup ausente.")
    return manifest

def copy_media(source, destination):
    destination.mkdir(mode=0o700)
    if not source.exists():
        return
    if source.is_symlink() or not source.is_dir():
        raise BackupError("Diretorio de midia invalido.")
    for directory, dirs, files in os.walk(source, followlinks=False):
        base = Path(directory)
        target = destination / base.relative_to(source)
        for name in dirs:
            path = base/name
            if path.is_symlink() or not path.is_dir():
                raise BackupError("Diretorio de midia inseguro.")
            (target/name).mkdir(mode=0o700)
        for name in files:
            path = base/name
            st = path.lstat()
            if not stat.S_ISREG(st.st_mode) or st.st_nlink != 1:
                raise BackupError("Arquivo de midia inseguro.")
            shutil.copyfile(path,target/name,follow_symlinks=False)
            (target/name).chmod(0o600)

def dump_args(service, destination):
    return [shutil.which("pg_dump") or "pg_dump","--format=custom","--no-owner","--no-acl","--file",str(destination),
            "-h","127.0.0.1","-p","5432","-U","lahos_"+service,"-d","lahos_"+service]

def restore_args(service, source):
    return [shutil.which("pg_restore") or "pg_restore","--single-transaction","--exit-on-error","--no-owner","--no-acl",
            "-h","127.0.0.1","-p","5432","-U","lahos_"+service,"-d","lahos_"+service,str(source)]

def pg_env(password):
    return {"PATH":"/usr/bin:/bin","PGPASSWORD":password,"PGCONNECT_TIMEOUT":"5"}

def timestamp():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")

def check_client_versions(major):
    for name in ("pg_dump","pg_restore"):
        result=subprocess.run([name,"--version"],capture_output=True,text=True,check=True)
        match=re.search(r"PostgreSQL\)\s+(\d+)(?:\.\d+)?",result.stdout)
        if not match or int(match.group(1))!=major:
            raise BackupError("Cliente "+name+" deve ter a mesma versao principal do servidor: "+str(major))
