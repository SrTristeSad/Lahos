#!/usr/bin/env python3
"""Disposable native Linux integration lab. Never uses the installed database."""
import argparse
import base64
import hashlib
import hmac
import struct
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import urllib.parse
import uuid

import lahosctl as ctl
import lahos_benchmark as benchmark
import lahos_feed_scenario as feed_scenario

ROOT=Path(__file__).resolve().parents[1]
SERVICES=("identity","trust","media","social","channels","notifications","messenger","discovery","gateway")
PORTS={s:ctl.PORTS[s]+40000 for s in SERVICES}
PG_PORT=44110
BASE="http://127.0.0.1:"+str(PORTS["gateway"])
OWNER="lahos_lab_owner"

class LabError(Exception):
    pass

def require(condition,message):
    if not condition:
        raise LabError(message)

def child_env():
    # No inherited DATABASE_URL, PG*, provider keys, proxies or NODE_OPTIONS.
    return {"PATH":os.environ.get("PATH","/usr/bin:/bin"),
            "HOME":os.environ.get("HOME","/tmp"),"LANG":"C.UTF-8"}

def configuration(directory,mfa=False):
    envs=ctl.make_config(ROOT)
    for service in SERVICES:
        env=envs[service]
        env["NODE_ENV"]="test"
        env["PORT"]=str(PORTS[service])
        for k,v in list(env.items()):
            if k.endswith("_URL") and k!="DATABASE_URL":
                for name,port in PORTS.items():
                    if v=="http://127.0.0.1:"+str(ctl.PORTS[name]):
                        env[k]="http://127.0.0.1:"+str(port)
                        break
                else:
                    raise LabError("Unexpected upstream: "+service+"/"+k)
        if service in ctl.DATABASES:
            user="lab_"+service
            env["DATABASE_URL"]=f"postgresql://{user}:{secrets.token_hex(32)}@127.0.0.1:{PG_PORT}/{user}"
    envs["media"]["MEDIA_ROOT"]=str(directory/"media")
    envs["identity"]["AGE_VERIFIER_KEY"]=secrets.token_hex(32)
    if mfa:
        envs["identity"].update(MFA_TEST_ENABLED="true",MFA_ENCRYPTION_KEY=secrets.token_hex(32),MFA_RECOVERY_KEY=secrets.token_hex(32))
        envs["gateway"]["LAHOS_LAB_MFA"]="true"
    return {s:envs[s] for s in SERVICES}

def preflight(pg_bin):
    require(sys.platform.startswith("linux") and os.geteuid()!=0,"Run as a regular Linux user, never sudo.")
    for name in ("initdb","pg_ctl","psql"):
        require((pg_bin/name).is_file(),"Missing PostgreSQL binary: "+name)
    require(shutil.which("node") is not None,"Install Node.js 22+.")
    for service in SERVICES:
        path=entry(service)
        require(path.is_file(),"Build/install dependencies first: "+service)
        if service not in ("gateway","discovery"):
            require((path.parents[1]/"node_modules").is_dir(),"Run npm install first: "+service)
    # Do not reuse an existing service or database endpoint.
    for port in [*PORTS.values(),PG_PORT]:
        with socket.socket() as sock:
            try:
                sock.bind(("127.0.0.1",port))
            except OSError as exc:
                raise LabError("Required loopback port already in use: "+str(port)) from exc

def entry(service):
    return ROOT/"services"/service/("dist/main.js" if service=="identity" else "src/main.mjs")

class Lab:
    def __init__(self,pg_bin,mfa=False):
        self.pg_bin=pg_bin
        self.directory=Path(tempfile.mkdtemp(prefix="lahos-lab-",dir="/tmp"))
        self.data=self.directory/"postgres"
        self.socket_dir=self.directory/"socket"
        self.socket_dir.mkdir(mode=0o700)
        self.envs=configuration(self.directory,mfa)
        self.mfa=mfa
        self.children=[]
        self.pg_started=False
        self.opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())

    def command(self,args,*,sql=None,env=None,timeout=60):
        result=subprocess.run([str(x) for x in args],input=sql,text=True,
                              stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
                              cwd=self.directory,env=env or child_env(),timeout=timeout)
        require(result.returncode==0,"Command failed: "+Path(args[0]).name)

    def sql(self,statement,service=None):
        if service is None:
            args=[self.pg_bin/"psql","-X","-w","-v","ON_ERROR_STOP=1","-h",self.socket_dir,
                  "-p",str(PG_PORT),"-U",OWNER,"-d","postgres"]
            env=child_env()
        else:
            user="lab_"+service
            password=self.envs[service]["DATABASE_URL"].split(":",2)[2].split("@",1)[0]
            args=[self.pg_bin/"psql","-X","-w","-v","ON_ERROR_STOP=1","-h","127.0.0.1",
                  "-p",str(PG_PORT),"-U",user,"-d",user]
            env={**child_env(),"PGPASSWORD":password,"PGCONNECT_TIMEOUT":"3"}
        self.command(args,sql=statement,env=env)

    def start(self):
        self.command([self.pg_bin/"initdb","-D",self.data,"-U",OWNER,
                      "--auth-local=trust","--auth-host=scram-sha-256","--encoding=UTF8","--no-locale"])
        self.pg_started=True
        self.command([self.pg_bin/"pg_ctl","-D",self.data,"-l",self.directory/"postgres.log",
                      "-o",f"-h 127.0.0.1 -p {PG_PORT} -k {self.socket_dir} -c max_connections=80",
                      "-w","-t","20","start"],timeout=30)
        for service in SERVICES:
            if service not in ctl.DATABASES:
                continue
            name="lab_"+service
            password=self.envs[service]["DATABASE_URL"].split(":",2)[2].split("@",1)[0]
            require(len(password)==64 and all(c in "0123456789abcdef" for c in password),"Invalid lab password")
            self.sql(f"CREATE ROLE {name} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '{password}';")
            self.sql(f"CREATE DATABASE {name} OWNER {name};")
            self.sql(f"REVOKE CONNECT,TEMPORARY ON DATABASE {name} FROM PUBLIC;")
            for migration in sorted((ROOT/"services"/service/"migrations").glob("*.sql")):
                self.sql(migration.read_text(),service)
        for service in SERVICES:
            with (self.directory/(service+".log")).open("wb") as log:
                process=subprocess.Popen(["node",str(entry(service))],cwd=self.directory,
                          env={**child_env(),**self.envs[service]},stdout=log,stderr=subprocess.STDOUT)
            self.children.append(process)
            health="/v1/health" if service=="identity" else "/health"
            url="http://127.0.0.1:"+str(PORTS[service])
            for _ in range(100):
                require(process.poll() is None,"Service exited: "+service)
                try:
                    status,_=self.request("GET",health,base=url)
                    if status==200:
                        break
                except (OSError,LabError):
                    pass
                time.sleep(.2)
            else:
                raise LabError("Health timeout: "+service)
            print("OK:",service,flush=True)

    def request(self,method,path,body=None,account=None,profile=None,base=BASE,headers=None):
        require(path.startswith("/") and not path.startswith("//"),"Invalid request path")
        request_headers={"Accept":"application/json",**(headers or {})}
        if account:
            request_headers.update({"Authorization":"Bearer "+account["token"],
                                    "X-Profile-Id":profile or account["id"]})
        data=None
        if body is not None:
            request_headers["Content-Type"]="application/json"
            data=json.dumps(body).encode()
        request=urllib.request.Request(base+path,data=data,headers=request_headers,method=method)
        try:
            response=self.opener.open(request,timeout=8)
        except urllib.error.HTTPError as exc:
            response=exc
        with response:
            raw=response.read(1048577)
            require(len(raw)<=1048576,"Response too large")
            return response.status,json.loads(raw) if raw and "application/json" in response.headers.get("Content-Type","") else None

    def expect(self,method,path,code,**kwargs):
        status,value=self.request(method,path,**kwargs)
        require(status==code,f"{method} {path}: expected {code}, got {status}")
        return value

    def account(self,name):
        email="lab-"+uuid.uuid4().hex+"@example.test"
        password=secrets.token_hex(20)
        registration=self.expect("POST","/v1/auth/register",201,body={"email":email,"password":password,"displayName":name})
        login=self.expect("POST","/v1/auth/login",200,body={"email":email,"password":password})
        account={"email":email,"password":password,"id":registration["profileId"],"token":login["accessToken"]}
        self.expect("GET","/v1/social/feed",403,account=account)
        request=self.expect("POST","/v1/age-verification/request",200,body={},account=account)
        # Only this disposable cluster has the random synthetic provider key.
        event={"eventId":str(uuid.uuid4()),"requestId":request["requestId"],"decision":"approved"}
        self.expect("POST","/internal/v1/age-verification/decision",404,body=event)
        self.expect("POST","/internal/v1/age-verification/decision",200,body=event,
                    base="http://127.0.0.1:"+str(PORTS["identity"]),
                    headers={"X-Service-Key":self.envs["identity"]["AGE_VERIFIER_KEY"]})
        status=self.expect("GET","/v1/age-verification",200,account=account)
        require(status["ageVerified"] is True and status["state"]=="approved","Synthetic approval failed")
        return account

    def smoke(self):
        self.expect("GET","/v1/health",200)
        self.expect("GET","/v1/social/feed",401)
        a=self.account("Laboratorio A")
        b=self.account("Laboratorio B")
        alias=self.expect("POST","/v1/profiles",201,account=b,body={"displayName":"Laboratorio B alternativo"})["id"]
        post=self.expect("POST","/v1/social/posts",201,account=a,body={"text":"Publicacao sintetica de teste"})["id"]
        path="/v1/social/posts/"+post
        self.expect("POST","/v1/social/posts",403,account=b,profile=alias,body={"text":"Nao permitido"})
        self.expect("PUT",path+"/like",204,account=b,profile=alias)
        self.expect("PUT",path+"/like",204,account=b)
        self.expect("POST",path+"/comments",201,account=b,profile=alias,body={"text":"Comentario sintetico"})
        require(self.expect("GET",path,200,account=b)["likes"]==1,"Like must be unique per account")
        cards=self.expect("POST","/v1/social/profile-cards",200,account=a,body={"profileIds":[alias]})
        require(cards["items"][0]["profileId"]==alias and "accountId" not in cards["items"][0],"Profile resolution failed")
        channel=self.expect("POST","/v1/channels",201,account=a,body={"name":"Canal de teste","kind":"video"})["id"]
        ch="/v1/channels/"+channel
        self.expect("POST",ch+"/entries",201,account=a,body={"kind":"text","section":"community","title":"Teste","text":"Comunidade sintetica"})
        self.expect("PUT",ch+"/subscription",204,account=b)
        require(len(self.expect("GET",ch+"/entries?section=community",200,account=b)["items"])==1,"Community unavailable")
        group=self.expect("POST","/v1/messenger/groups",201,account=a,body={"name":"Supergrupo de teste"})["id"]
        g="/v1/messenger/groups/"+group
        self.expect("POST",g+"/join",204,account=b)
        message=self.expect("POST",g+"/messages",201,account=a,body={"text":"Mensagem sintetica"})["id"]
        self.expect("POST",g+"/messages/"+message+"/replies",201,account=b,body={"text":"Resposta sintetica"})
        require(len(self.expect("GET",g+"/messages",200,account=b)["items"])==1,"Group messages unavailable")
        chat=self.expect("POST","/v1/messenger/direct",201,account=a,body={"targetProfileId":b["id"]})["id"]
        direct="/v1/messenger/direct/"+chat
        msg=self.expect("POST",direct+"/messages",201,account=a,body={"text":"Conversa sintetica"})["id"]
        require(self.expect("GET",direct+"/messages",200,account=b)["items"][0]["id"]==msg,"Direct message unavailable")
        for _ in range(30):
            notifications=self.expect("GET","/v1/notifications?unread=true",200,account=b)["items"]
            if any(n["chatId"]==chat for n in notifications):
                break
            time.sleep(1)
        else:
            raise LabError("Notification outbox did not deliver")
        self.expect("PUT",direct+"/read",204,account=b,body={"messageId":str(msg)})
        self.expect("PUT","/v1/notifications/"+notifications[0]["id"]+"/read",204,account=b)
        media=self.expect("GET","/v1/media/capabilities",200,account=a)
        require(media["uploadEnabled"] is False and media["publicationEnabled"] is False,"Media gate opened")
        require(self.expect("GET","/v1/media/assets",200,account=a)["items"]==[],"Unexpected media")
        self.expect("POST","/v1/social/blocks/add",204,account=a,body={"targetProfileId":b["id"]})
        self.expect("GET","/v1/social/profiles/"+alias,404,account=a)
        self.expect("POST","/v1/social/blocks/remove",204,account=a,body={"targetProfileId":b["id"]})
        self.expect("GET","/v1/social/profiles/"+alias,200,account=a)
        for user in (a,b):
            self.expect("POST","/v1/auth/logout",204,account=user)
            self.expect("GET","/v1/age-verification",401,account=user)
        print("PASS: age gate, profiles, feed, channels, groups, direct messages, notifications, media gate, blocks, logout.",flush=True)
        return a,b

    def smoke_mfa(self):
        path="/v1/auth/mfa/"
        self.expect("GET",path+"status",401)
        a=self.account("Laboratorio MFA")
        status=self.expect("GET",path+"status",200,account=a)
        require(status["available"] is True and status["enabled"] is False,"MFA unavailable")
        pending=self.expect("POST",path+"begin",200,account=a,body={"password":a["password"]})
        uri=urllib.parse.urlsplit(pending["uri"])
        require(uri.scheme=="otpauth" and uri.netloc=="totp","Unexpected authenticator URI")
        secret=base64.b32decode(urllib.parse.parse_qs(uri.query)["secret"][0])
        counter=int(time.time())//30
        def totp(step):
            digest=hmac.new(secret,struct.pack(">Q",step),hashlib.sha1).digest()
            offset=digest[-1]&15
            return str((int.from_bytes(digest[offset:offset+4],"big")&0x7fffffff)%1000000).zfill(6)
        confirmed=self.expect("POST",path+"confirm",200,account=a,body={"factorId":pending["factorId"],"code":totp(counter)})
        codes=confirmed["recoveryCodes"]
        require(len(codes)==10 and len(set(codes))==10 and confirmed["reauthenticate"] is True,"Recovery set invalid")
        self.expect("GET","/v1/age-verification",401,account=a)
        credentials={"email":a["email"],"password":a["password"]}
        challenge=self.expect("POST","/v1/auth/login",200,body=credentials)
        require(challenge["mfaRequired"] is True and "accessToken" not in challenge,"Password-only login granted")
        ch=challenge["challenge"]
        self.expect("GET","/v1/age-verification",401,headers={"Authorization":"Bearer "+ch})
        self.expect("POST",path+"login",401,body={"challenge":ch,"code":totp(counter)})
        result=self.expect("POST",path+"login",200,body={"challenge":ch,"code":codes[0]})
        a["token"]=result["accessToken"]
        self.expect("POST",path+"login",401,body={"challenge":ch,"code":codes[0]})
        require(self.expect("GET","/v1/age-verification",200,account=a)["ageVerified"] is True,"Age state changed")
        self.expect("GET","/v1/social/feed",200,account=a)
        second=self.expect("POST","/v1/auth/login",200,body=credentials)["challenge"]
        self.expect("POST",path+"login",401,body={"challenge":second,"code":codes[0]})
        self.expect("POST",path+"disable",204,account=a,body={"password":a["password"],"code":codes[1]})
        self.expect("GET","/v1/age-verification",401,account=a)
        self.expect("POST",path+"login",401,body={"challenge":second,"code":codes[2]})
        login=self.expect("POST","/v1/auth/login",200,body=credentials)
        require("accessToken" in login and "mfaRequired" not in login,"Disable did not restore normal login")
        a["token"]=login["accessToken"]
        self.expect("POST","/v1/auth/logout",204,account=a)
        print("PASS: Gateway MFA enrollment, token revocation, login challenge, replay, recovery code, age gate and disable.",flush=True)

    def close(self):
        for process in reversed(self.children):
            if process.poll() is None:
                process.terminate()
        for process in reversed(self.children):
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
        if self.pg_started and (self.data/"postmaster.pid").exists():
            try:
                self.command([self.pg_bin/"pg_ctl","-D",self.data,"-m","fast","-w","-t","20","stop"],timeout=30)
            except (LabError,subprocess.TimeoutExpired):
                print("PostgreSQL shutdown unconfirmed. Private lab directory preserved:",self.directory,file=sys.stderr)
                return False
        shutil.rmtree(self.directory)
        return True

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pg-bin",type=Path,default=Path("/usr/lib/postgresql/16/bin"))
    parser.add_argument("--mfa",action="store_true",help="Enable synthetic MFA routes only in the disposable lab.")
    parser.add_argument("--serve",action="store_true",help="Keep disposable synthetic fixtures available on loopback until Ctrl+C.")
    parser.add_argument("--benchmark",action="store_true",help="Run bounded synthetic read workload after smoke tests.")
    parser.add_argument("--requests",type=int,default=120)
    parser.add_argument("--workers",type=int,default=4)
    parser.add_argument("--benchmark-output",type=Path)
    parser.add_argument("--feed-scenario",type=int,default=0,metavar="POSTS",help="Exercise feed pagination using 40..1000 synthetic posts.")
    args=parser.parse_args()
    require(not args.benchmark or not args.serve,"Benchmark and interactive serve are mutually exclusive.")
    require(args.benchmark or args.benchmark_output is None,"Output requires --benchmark.")
    if args.benchmark:benchmark.limits(args.requests,args.workers)
    require(args.feed_scenario==0 or 40<=args.feed_scenario<=1000,"Feed scenario requires 40..1000 posts.")
    require(not args.feed_scenario or not args.serve,"Feed scenario is not interactive.")
    if args.benchmark_output is not None:require(not args.benchmark_output.exists() and not args.benchmark_output.is_symlink(),"Benchmark output already exists.")
    require(not args.serve or sys.stdin.isatty(),"Interactive terminal required for --serve.")
    preflight(args.pg_bin)
    if args.serve:
        require(input("Disposable lab only. Type LAB to continue: ")=="LAB","Cancelled.")
    lab=Lab(args.pg_bin,args.mfa)
    code=0
    try:
        lab.start()
        users=lab.smoke()
        if args.mfa:lab.smoke_mfa()
        else:lab.expect("GET","/v1/auth/mfa/status",404)
        if args.benchmark:
            report=benchmark.run(lab,SERVICES,PG_PORT,OWNER,child_env,args.requests,args.workers)
            print(benchmark.write_report(report,args.benchmark_output),flush=True)
            require(report["http"]["successful"]==report["http"]["requests"],"Benchmark observed failed requests; inspect status counts.")
        if args.feed_scenario:
            print("FEED SCENARIO:",json.dumps(feed_scenario.run(lab,args.feed_scenario),sort_keys=True),flush=True)
        if args.serve:
            print("Synthetic lab Gateway:",BASE)
            for user in users:
                print("Synthetic login:",user["email"],user["password"])
            print("Ctrl+C destroys the temporary lab; do not enter real data.",flush=True)
            while True:
                require(all(p.poll() is None for p in lab.children),"A lab service exited")
                time.sleep(2)
    except KeyboardInterrupt:
        code=0 if args.serve else 1
    except (LabError,OSError,ValueError,KeyError,subprocess.SubprocessError) as exc:
        print("Lab failed:",str(exc),file=sys.stderr)
        code=1
    finally:
        if not lab.close():
            code=1
    return code

if __name__=="__main__":
    os.umask(0o077)
    try:
        sys.exit(main())
    except (LabError,OSError,ValueError,subprocess.SubprocessError) as exc:
        print("Lab failed:",str(exc),file=sys.stderr)
        sys.exit(1)
