"""Bounded, synthetic read-only workload for the disposable Lahos lab."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import json
import math
import os
from pathlib import Path
import platform
import subprocess
import threading
import time

READS=(
    ("profiles","/v1/profiles"),
    ("feed","/v1/social/feed"),
    ("following","/v1/social/following-feed"),
    ("channels","/v1/channels"),
    ("media-capabilities","/v1/media/capabilities"),
    ("groups","/v1/messenger/groups"),
    ("direct","/v1/messenger/direct"),
    ("notifications","/v1/notifications"),
)

def limits(requests,workers):
    if not 8<=requests<=2048 or not 1<=workers<=32 or workers>requests:
        raise ValueError("Benchmark requires 8..2048 requests and 1..32 workers.")

def percentile(values,p):
    if not values:return None
    ordered=sorted(values)
    return round(ordered[max(0,math.ceil(len(ordered)*p)-1)],3)

def summarize(rows,elapsed):
    statuses=Counter(str(status) for _,status,_ in rows)
    groups={}
    for name in sorted({name for name,_,_ in rows}):
        selected=[(status,ms) for route,status,ms in rows if route==name]
        successful=[ms for status,ms in selected if status==200]
        groups[name]={"requests":len(selected),"statuses":dict(sorted(Counter(str(s) for s,_ in selected).items())),
                      "p50Ms":percentile(successful,.5),"p95Ms":percentile(successful,.95)}
    successful=[ms for _,status,ms in rows if status==200]
    return {"requests":len(rows),"successful":len(successful),"statuses":dict(sorted(statuses.items())),
            "elapsedSeconds":round(elapsed,3),"requestsPerSecond":round(len(rows)/max(elapsed,.000001),2),
            "successfulPerSecond":round(len(successful)/max(elapsed,.000001),2),
            "p50Ms":percentile(successful,.5),"p95Ms":percentile(successful,.95),
            "p99Ms":percentile(successful,.99),"maxMs":round(max(successful),3) if successful else None,
            "routes":groups}

def process_sample(pid):
    try:
        stat=(Path("/proc")/str(pid)/"stat").read_text()
        fields=stat[stat.rfind(")")+2:].split()
        # /proc stat fields 14,15,22,24; fields starts at 3.
        return (int(fields[19]),int(fields[11])+int(fields[12]),
                max(0,int(fields[21]))*os.sysconf("SC_PAGE_SIZE"))
    except (OSError,ValueError,IndexError):return None

def process_tree(root):
    pending=[root];seen=set()
    while pending:
        pid=pending.pop()
        if pid in seen:continue
        seen.add(pid)
        try:
            children=(Path("/proc")/str(pid)/"task"/str(pid)/"children").read_text().split()
            pending.extend(int(child) for child in children)
        except (OSError,ValueError):pass
    return seen

def snapshot(lab,services):
    result={}
    for name,process in zip(services,lab.children,strict=True):
        sample=process_sample(process.pid) if process.poll() is None else None
        result[name]={(process.pid,sample[0]):(sample[1],sample[2])} if sample else {}
    postgres={}
    try:
        root=int((lab.data/"postmaster.pid").read_text().splitlines()[0])
        for pid in process_tree(root):
            sample=process_sample(pid)
            if sample:postgres[(pid,sample[0])]=(sample[1],sample[2])
    except (OSError,ValueError,IndexError):pass
    result["postgres"]=postgres
    return result

def usage(samples):
    if not samples:return {}
    result={}
    ticks=os.sysconf("SC_CLK_TCK")
    for name in samples[0][1]:
        present=[(stamp,groups[name]) for stamp,groups in samples if groups[name]]
        if not present:
            result[name]={"samples":0,"peakRssBytes":None,"averageCpuPercent":None}
            continue
        peak=max(sum(row[1] for row in group.values()) for _,group in present)
        cpu_seconds=0.0;observed=0.0
        for (before,left),(after,right) in zip(present,present[1:]):
            common=left.keys()&right.keys()
            if not common:continue
            cpu_seconds+=sum(max(0,right[key][0]-left[key][0]) for key in common)/ticks
            observed+=after-before
        result[name]={"samples":len(present),"peakRssBytes":peak,
                      "averageCpuPercent":round(100*cpu_seconds/observed,2) if observed>0 else None}
    return result

def database_stats(lab,services,pg_port,owner,clean_env):
    # Query only the lab's private Unix socket. Never read PG* from the shell.
    names=["lab_"+name for name in services if "DATABASE_URL" in lab.envs[name]]
    sql="SELECT datname,pg_database_size(datname),(SELECT count(*) FROM pg_stat_activity a WHERE a.datname=d.datname) FROM pg_database d WHERE datname IN ("+",".join("'"+name+"'" for name in names)+") ORDER BY datname;"
    result=subprocess.run([str(lab.pg_bin/"psql"),"-X","-w","-At","-F","|","-v","ON_ERROR_STOP=1",
                           "-h",str(lab.socket_dir),"-p",str(pg_port),"-U",owner,"-d","postgres"],
                          input=sql,text=True,capture_output=True,cwd=lab.directory,env=clean_env(),timeout=10)
    if result.returncode!=0:raise ValueError("Lab database metrics unavailable")
    values={}
    for line in result.stdout.splitlines():
        name,size,connections=line.split("|")
        if name not in names:raise ValueError("Unexpected lab database")
        values[name.removeprefix("lab_")]={"bytes":int(size),"connections":int(connections)}
    if len(values)!=len(names):raise ValueError("Incomplete lab database metrics")
    return values

def run(lab,services,pg_port,owner,clean_env,requests,workers):
    limits(requests,workers)
    # Warm the database and caches with synthetic content. Measured traffic is
    # read-only; authentication and seed operations are outside the timed phase.
    users=[lab.account("Benchmark A"),lab.account("Benchmark B")]
    for i in range(20):
        lab.expect("POST","/v1/social/posts",201,account=users[i%2],body={"text":"Publicacao sintetica "+str(i)})
    for _,path in READS:lab.expect("GET",path,200,account=users[0])
    baseline=database_stats(lab,services,pg_port,owner,clean_env)
    samples=[]
    done=threading.Event()
    def sample():
        samples.append((time.monotonic(),snapshot(lab,services)))
    def sampler():
        while not done.wait(.25):sample()
    sample()
    thread=threading.Thread(target=sampler,daemon=True)
    def request(i):
        name,path=READS[i%len(READS)]
        started=time.perf_counter()
        try:
            status,_=lab.request("GET",path,account=users[(i//len(READS))%2])
        except Exception:
            # No exception text, response content, credentials or account IDs
            # enter the report. Failed transport is counted separately.
            status="transport"
        return name,status,(time.perf_counter()-started)*1000
    thread.start()
    started=time.perf_counter()
    try:
        with ThreadPoolExecutor(max_workers=workers) as executor:
            rows=list(executor.map(request,range(requests)))
        elapsed=time.perf_counter()-started
    finally:
        done.set();thread.join();sample()
    after=database_stats(lab,services,pg_port,owner,clean_env)
    for user in users:lab.expect("POST","/v1/auth/logout",204,account=user)
    return {"format":1,"scope":"disposable synthetic read workload",
            "host":{"logicalCpus":os.cpu_count(),"architecture":platform.machine()},
            "configuration":{"requests":requests,"workers":workers,"seedPosts":20,"syntheticAccounts":2,"sampleIntervalMs":250},
            "http":summarize(rows,elapsed),"processes":usage(samples),
            "databases":{"before":baseline,"after":after},
            "limitations":["RSS is sampled, PostgreSQL RSS sums processes and can double-count shared pages.",
                           "CPU percent is per logical core; exited/new processes between samples may be missed.",
                           "Database connections are snapshots, not peaks. HTTP client uses fresh requests.",
                           "No media worker, admin, mail, WebSocket traffic, production TLS or real user data.",
                           "Not a capacity prediction or load-test certification."]}

def write_report(report,path):
    raw=json.dumps(report,sort_keys=True,indent=2,allow_nan=False)+"\n"
    if path is not None:
        # Never overwrite an existing artifact, symlink or user file.
        with Path(path).open("x",encoding="utf-8") as stream:stream.write(raw)
    return raw
