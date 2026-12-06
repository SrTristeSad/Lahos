"""Read-only host checks and validation for a fresh managed Lahos installation."""
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys

REQUIRED=("git","npm","psql","pg_dump","pg_restore","runuser","useradd",
          "systemctl","ffmpeg","ffprobe")
APT_PACKAGES=("git","python3","postgresql-16","postgresql-client-16","ffmpeg",
              "ca-certificates","build-essential","pkg-config")

def command_output(args):
    try:
        result=subprocess.run(args,timeout=5,capture_output=True,text=True,
                              env={"PATH":"/usr/bin:/bin:/usr/sbin:/sbin","LANG":"C"})
        return result.stdout.strip() if result.returncode==0 else ""
    except (OSError,subprocess.SubprocessError):
        return ""

def host_checks(ports):
    checks=[]
    def add(name,ok,detail,blocking=True):
        checks.append({"check":name,"ok":bool(ok),"detail":detail,"blocking":blocking})
    try:
        release=dict(line.split("=",1) for line in Path("/etc/os-release").read_text().splitlines()
                     if "=" in line and not line.startswith("#"))
    except OSError:
        release={}
    add("ubuntu",release.get("ID","").strip('"')=="ubuntu" and release.get("VERSION_ID","").strip('"')=="24.04",
        "Ubuntu 24.04 LTS (perfil suportado)")
    add("python",sys.version_info>=(3,12),"Python 3.12 ou superior")
    add("systemd",Path("/run/systemd/system").is_dir(),"systemd ativo")
    for name in REQUIRED:
        add(name,shutil.which(name) is not None,"Executavel presente")
    node=command_output(["/usr/bin/node","-p","process.versions.node.split('.')[0]"])
    add("node",node.isdecimal() and int(node)>=22,"Node.js 22+ em /usr/bin/node")
    pg=Path("/usr/lib/postgresql/16/bin")
    add("postgresql16",all((pg/x).is_file() for x in ("postgres","pg_dump","pg_restore","psql")),
        "Servidor e clientes PostgreSQL 16")
    mem=0
    try:
        m=re.search(r"^MemTotal:\s+(\d+)\s+kB",Path("/proc/meminfo").read_text(),re.M)
        mem=int(m.group(1)) if m else 0
    except OSError:
        pass
    add("ram",mem>=3500000,"4 GiB recomendados para desenvolvimento; carga real nao medida",False)
    add("disk",shutil.disk_usage("/opt").free>=5*1024**3,"Pelo menos 5 GiB livres em /opt para codigo e build")
    add("data_disk",shutil.disk_usage("/var/lib").free>=5*1024**3,"Pelo menos 5 GiB livres em /var/lib (nao inclui crescimento futuro)")
    for port in sorted(ports):
        with socket.socket(socket.AF_INET,socket.SOCK_STREAM) as sock:
            try:
                sock.bind(("127.0.0.1",port))
                free=True
            except OSError:
                free=False
        add("port_"+str(port),free,"Porta loopback livre para instalacao nova")
    return checks

def failed(checks):
    return [row["check"] for row in checks if row["blocking"] and not row["ok"]]

def valid_commit(value):
    return isinstance(value,str) and re.fullmatch(r"[a-f0-9]{40}",value) is not None

def owner_credentials(username,password,confirmation):
    user=username.strip().lower()
    if not re.fullmatch(r"[a-z0-9][a-z0-9_.-]{2,63}",user):
        raise ValueError("Usuario invalido: 3 a 64 caracteres ASCII.")
    # Node checks UTF-16 code units; match it without silently truncating.
    length=len(password.encode("utf-16-le"))//2
    if not 16<=length<=128 or any(ord(c)<32 or ord(c)==127 for c in password):
        raise ValueError("Senha de 16 a 128 caracteres, sem caracteres de controle.")
    if password!=confirmation:
        raise ValueError("Senhas diferentes.")
    return user,password
