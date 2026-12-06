"""Bounded, read-only local diagnostic snapshot. No user content."""
import datetime
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
import urllib.request

def cpu_ticks(text):
    fields=text.splitlines()[0].split()
    if fields[0]!="cpu" or len(fields)<9:
        raise ValueError("Invalid CPU stats")
    values=list(map(int,fields[1:9]))
    if any(v<0 for v in values):raise ValueError("Invalid CPU ticks")
    return sum(values),values[3]+values[4]

def cpu_percent(first,second):
    total=second[0]-first[0]
    idle=second[1]-first[1]
    if total<=0 or idle<0 or idle>total:return None
    return round(100*(total-idle)/total,1)

def memory_stats(text):
    values={}
    for line in text.splitlines():
        name,_,raw=line.partition(":")
        if name in ("MemTotal","MemAvailable","SwapTotal","SwapFree"):
            parts=raw.split()
            if len(parts)!=2 or parts[1]!="kB":raise ValueError("Invalid memory stats")
            values[name]=int(parts[0])*1024
    total=values["MemTotal"];available=values["MemAvailable"]
    if not 0<=available<=total or total==0:raise ValueError("Invalid memory total")
    return {"totalBytes":total,"availableBytes":available,"usedPercent":round(100*(total-available)/total,1),
            "swapTotalBytes":values.get("SwapTotal"),"swapFreeBytes":values.get("SwapFree")}

def disk_stats(path):
    total,used,free=shutil.disk_usage(path)
    return {"totalBytes":total,"usedBytes":used,"availableBytes":free,
            "usedPercent":round(100*used/total,1) if total else None}

def sample_host(paths,sample_seconds=0.5):
    result={"cpuPercent":None,"logicalCPUs":os.cpu_count(),"memory":None,"loadAverage":None,"disks":{}}
    try:
        first=cpu_ticks(Path("/proc/stat").read_text())
        time.sleep(sample_seconds)
        result["cpuPercent"]=cpu_percent(first,cpu_ticks(Path("/proc/stat").read_text()))
    except (OSError,ValueError,IndexError):pass
    try:result["memory"]=memory_stats(Path("/proc/meminfo").read_text())
    except (OSError,ValueError,KeyError):pass
    try:result["loadAverage"]=list(os.getloadavg())
    except OSError:pass
    for name,path in paths.items():
        try:result["disks"][name]=disk_stats(path)
        except OSError:result["disks"][name]=None
    return result

def command(args,timeout=5,**kwargs):
    return subprocess.run([str(a) for a in args],capture_output=True,text=True,check=True,timeout=timeout,**kwargs).stdout.strip()

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None

def api_health(port,path):
    # Never consult proxy settings, redirect or download a response body.
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    start=time.monotonic()
    try:
        with opener.open("http://127.0.0.1:"+str(port)+path,timeout=2) as response:
            return {"ok":response.status==200,"status":response.status,"latencyMs":round(1000*(time.monotonic()-start))}
    except Exception:
        return {"ok":False,"status":None,"latencyMs":None}

def unit_stats(name):
    try:
        raw=command(["systemctl","show","--property=ActiveState,SubState,NRestarts,MemoryCurrent,CPUUsageNSec","lahos-"+name+".service"])
        values=dict(line.split("=",1) for line in raw.splitlines() if "=" in line)
        def number(k):
            v=values.get(k,"")
            return int(v) if v.isdecimal() and int(v)<2**64-1 else None
        return {"activeState":values.get("ActiveState","unknown"),"subState":values.get("SubState","unknown"),
                "restarts":number("NRestarts"),"memoryBytes":number("MemoryCurrent"),"cpuUsageNs":number("CPUUsageNSec")}
    except (OSError,subprocess.SubprocessError,ValueError):
        return {"activeState":"unknown","subState":"unknown","restarts":None,"memoryBytes":None,"cpuUsageNs":None}

def pg_json(args,sql,env):
    raw=command(args,timeout=7,env=env,input=sql)
    value=json.loads(raw)
    if not isinstance(value,dict):raise ValueError("Invalid query result")
    return value

def database_metrics(databases):
    names=",".join("'lahos_"+s+"'" for s in databases)
    query="""SELECT json_build_object(
      'maxConnections',current_setting('max_connections')::int,
      'totalConnections',(SELECT count(*) FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid()),
      'databases',(SELECT coalesce(json_object_agg(datname,json_build_object('connections',numbackends,'bytes',pg_database_size(datname))),'{}'::json)
                   FROM pg_stat_database WHERE datname IN ("""+names+""")));"""
    try:
        return pg_json(["runuser","-u","postgres","--","psql","-X","-qAt","-v","ON_ERROR_STOP=1","-d","postgres"],query,
                       {"PATH":"/usr/bin:/bin","PGCONNECT_TIMEOUT":"3","PGOPTIONS":"-c statement_timeout=4000 -c default_transaction_read_only=on -c lock_timeout=1000"})
    except (OSError,ValueError,subprocess.SubprocessError):return None

QUERIES={
 "media":"""SELECT json_build_object(
 'queued',count(*) FILTER(WHERE state='queued' AND classification<>'blocked'),
 'processing',count(*) FILTER(WHERE state='processing' AND classification<>'blocked'),
 'ready',count(*) FILTER(WHERE state='ready' AND classification<>'blocked'),
 'blocked',count(*) FILTER(WHERE classification='blocked'),
 'restricted',count(*) FILTER(WHERE classification='restricted'),
 'failed',count(*) FILTER(WHERE state='failed'),
 'pendingClassification',count(*) FILTER(WHERE state='ready' AND classification='pending'),
 'oldestQueuedSeconds',coalesce(extract(epoch FROM now()-min(created_at) FILTER(WHERE state='queued' AND classification<>'blocked'))::bigint,0),
 'oldestProcessingSeconds',coalesce(extract(epoch FROM now()-min(updated_at) FILTER(WHERE state='processing' AND classification<>'blocked'))::bigint,0)) FROM assets;""",
 "messenger":"""SELECT json_build_object('pending',count(*),
 'due',count(*) FILTER(WHERE next_attempt_at<=now()),
 'retried',count(*) FILTER(WHERE attempts>0),
 'oldestSeconds',coalesce(extract(epoch FROM now()-min(created_at))::bigint,0)) FROM notification_outbox;""",
 "trust":"""SELECT json_build_object('open',count(*) FILTER(WHERE state='open'),
 'escalated',count(*) FILTER(WHERE state='escalated'),
 'oldestOpenSeconds',coalesce(extract(epoch FROM now()-min(created_at) FILTER(WHERE state='open'))::bigint,0)) FROM reports;"""
}

def queue_metrics(service,password):
    try:
        return pg_json(["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-h","127.0.0.1","-p","5432",
                        "-U","lahos_"+service,"-d","lahos_"+service],QUERIES[service],
                       {"PATH":"/usr/bin:/bin","PGPASSWORD":password,"PGCONNECT_TIMEOUT":"3",
                        "PGOPTIONS":"-c statement_timeout=4000"})
    except (OSError,ValueError,subprocess.SubprocessError):return None

def evaluate(snapshot):
    alerts=[]
    def add(code,resource,level="warning"):
        alerts.append({"code":code,"resource":resource,"level":level})
    host=snapshot["host"]
    if host["cpuPercent"] is None:add("cpu_unavailable","host")
    elif host["cpuPercent"]>=90:add("cpu_high_sample","host")
    mem=host["memory"]
    if mem is None:add("memory_unavailable","host")
    elif mem["usedPercent"]>=90:add("memory_high","host")
    for name,disk in host["disks"].items():
        if disk is None:add("disk_unavailable",name)
        elif disk["usedPercent"] is None:add("disk_unavailable",name)
        elif disk["usedPercent"]>=95:add("disk_critical",name,"critical")
        elif disk["usedPercent"]>=85:add("disk_high",name)
    for name,unit in snapshot["services"].items():
        if unit["activeState"]!="active":add("unit_not_active",name,"critical")
        elif unit.get("api") is not None and not unit["api"]["ok"]:add("api_unavailable",name,"critical")
    db=snapshot["postgres"]
    if db is None:add("postgres_metrics_unavailable","postgres","critical")
    else:
        if db["maxConnections"]>0 and db["totalConnections"]>=db["maxConnections"]*.8:add("connections_high","postgres")
        for name in snapshot["expectedDatabases"]:
            if name not in db["databases"]:add("database_missing",name,"critical")
    queues=snapshot["queues"]
    for name,value in queues.items():
        if value is None:add("queue_metrics_unavailable",name)
    m=queues.get("media")
    if m:
        if m["oldestQueuedSeconds"]>=600:add("media_queue_old","media")
        if m["oldestProcessingSeconds"]>=300:add("media_processing_old","media")
    n=queues.get("messenger")
    if n and n["oldestSeconds"]>=600:add("notification_queue_old","messenger")
    if snapshot["maintenance"]:add("maintenance_marker","lahos","critical")
    return alerts

def collect(ports,health,order,databases,paths,passwords,maintenance):
    host=sample_host(paths)
    units={}
    for name in order:
        values=unit_stats(name)
        values["api"]=api_health(ports[name],health.get(name,"/health")) if name in ports else None
        units[name]=values
    snap={"format":1,"collectedAt":datetime.datetime.now(datetime.timezone.utc).isoformat(),
          "maintenance":maintenance,"host":host,"services":units,"postgres":database_metrics(databases),
          "expectedDatabases":["lahos_"+s for s in databases],
          "queues":{s:queue_metrics(s,passwords[s]) if s in passwords else None for s in QUERIES}}
    snap["alerts"]=evaluate(snap)
    return snap

def print_summary(snap):
    host=snap["host"];mem=host["memory"];db=snap["postgres"]
    print("Lahos | "+snap["collectedAt"])
    print("CPU (% amostra):",host["cpuPercent"],"| RAM (%):",mem["usedPercent"] if mem else "n/a")
    for name,value in host["disks"].items():
        print("Disco",name,":",value["usedPercent"] if value else "n/a","%")
    for name,value in snap["services"].items():
        api=value["api"]
        print(f"{name:16} {value['activeState']:12} api={('ok' if api['ok'] else 'failed') if api is not None else '-'} restarts={value['restarts']}")
    print("PostgreSQL conexoes:",str(db["totalConnections"])+"/"+str(db["maxConnections"]) if db else "n/a")
    for name,value in snap["queues"].items():
        print("Fila "+name+":",json.dumps(value,ensure_ascii=False,sort_keys=True))
    for alert in snap["alerts"]:
        print(alert["level"].upper()+": "+alert["resource"]+" / "+alert["code"])
    if not snap["alerts"]:print("Nenhum alerta nesta coleta.")

def backup_inventory(root,limit=20):
    # Metadata only: neither read dumps nor assert integrity from existence.
    import re
    pattern=re.compile(r"lahos-[0-9]{8}T[0-9]{6}Z-[a-f0-9]{8}")
    if not root.exists():return {"items":[],"truncated":False}
    if root.is_symlink() or not root.is_dir():return None
    found=[]
    try:
        with os.scandir(root) as entries:
            for index,entry in enumerate(entries):
                if index>=2000:return None
                if not pattern.fullmatch(entry.name) or not entry.is_dir(follow_symlinks=False):continue
                manifest=Path(entry.path)/"manifest.json"
                if manifest.is_symlink() or not manifest.is_file():continue
                try:
                    created=datetime.datetime.strptime(entry.name[6:22],"%Y%m%dT%H%M%SZ").replace(tzinfo=datetime.timezone.utc).isoformat()
                except ValueError:continue
                found.append({"name":entry.name,"createdAt":created})
    except OSError:return None
    found.sort(key=lambda x:x["name"],reverse=True)
    return {"items":found[:limit],"truncated":len(found)>limit}

def publish_snapshot(snapshot,directory,group_id):
    import stat
    import tempfile
    info=directory.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid!=0 or info.st_gid!=group_id or info.st_mode & 0o027:
        raise PermissionError("Unsafe monitoring directory")
    # Serialize before publishing; a reader sees either complete version.
    data=json.dumps(snapshot,sort_keys=True,ensure_ascii=False,allow_nan=False)
    if len(data.encode("utf-8"))>65536:raise ValueError("Snapshot too large")
    fd,temp=tempfile.mkstemp(prefix=".snapshot-",dir=directory)
    try:
        with os.fdopen(fd,"w") as file:
            file.write(data+"\n")
            file.flush()
            os.fchown(file.fileno(),0,group_id)
            os.fchmod(file.fileno(),0o640)
        os.replace(temp,directory/"snapshot.json")
    finally:
        if os.path.exists(temp):os.unlink(temp)
