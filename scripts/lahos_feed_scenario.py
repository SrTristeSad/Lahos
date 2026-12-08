"""Exercise real feed pagination and blocking in the disposable lab."""
import time
from urllib.parse import urlencode

def require(condition,message):
    if not condition:raise ValueError(message)

def scan(lab,user,path,max_pages):
    cursor=None
    seen=set()
    cursors=set()
    items=[]
    empty=0
    started=time.perf_counter()
    for _ in range(max_pages):
        url=path+("?" + urlencode({"cursor":cursor}) if cursor else "")
        page=lab.expect("GET",url,200,account=user)
        batch=page["items"]
        require(len(batch)<=20,"Oversized feed page")
        if not batch:empty+=1
        for item in batch:
            require(item["id"] not in seen,"Duplicate feed item")
            seen.add(item["id"])
            items.append(item)
        cursor=page["nextCursor"]
        if cursor is None:
            return items,{"pages":len(cursors)+1,"emptyPages":empty,"items":len(items),
                          "elapsedMs":round((time.perf_counter()-started)*1000,3)}
        require(cursor not in cursors,"Repeated feed cursor")
        cursors.add(cursor)
    raise ValueError("Feed pagination did not terminate")

def run(lab,posts):
    require(40<=posts<=1000,"Feed scenario requires 40..1000 posts")
    reader=lab.account("Feed reader")
    authors=[lab.account("Feed author A"),lab.account("Feed author B")]
    path="/v1/social/following-feed"
    for author in authors:
        lab.expect("PUT","/v1/social/follows/"+author["id"],204,account=reader)
    expected=[]
    # API inserts, not direct SQL: exercise actual authorization and writes.
    for i in range(posts):
        author=authors[i%2]
        item=lab.expect("POST","/v1/social/posts",201,account=author,body={"text":"Synthetic feed fixture "+str(i)})
        expected.append((item["id"],author["id"]))
    # Delete one known item before pagination.
    deleted,owner=expected.pop(0)
    lab.expect("DELETE","/v1/social/posts/"+deleted,204,account=next(a for a in authors if a["id"]==owner))
    bound=(posts+19)//20+2
    normal,normal_stats=scan(lab,reader,path,bound)
    require({i["id"] for i in normal}=={i for i,_ in expected},"Following feed lost or included unexpected items")
    require(all(i["profileId"] in {a["id"] for a in authors} for i in normal),"Unexpected author")
    blocked=authors[0]["id"]
    lab.expect("POST","/v1/social/blocks/add",204,account=reader,body={"targetProfileId":blocked})
    visible,blocked_stats=scan(lab,reader,path,bound)
    require({i["id"] for i in visible}=={i for i,a in expected if a!=blocked},"Blocked feed content leaked or visible posts lost")
    lab.expect("POST","/v1/social/blocks/remove",204,account=reader,body={"targetProfileId":blocked})
    restored,restored_stats=scan(lab,reader,path,bound)
    require([i["id"] for i in restored]==[i["id"] for i in normal],"Feed order changed after unblock")
    # All rows hidden: cursor must still advance even when items is empty.
    for author in authors:
        lab.expect("POST","/v1/social/blocks/add",204,account=reader,body={"targetProfileId":author["id"]})
    hidden,hidden_stats=scan(lab,reader,path,bound)
    require(not hidden and hidden_stats["emptyPages"]>1,"Fully blocked feed did not paginate")
    for user in [reader,*authors]:
        lab.expect("POST","/v1/auth/logout",204,account=user)
    return {"seedPosts":posts,"deletedPosts":1,"normal":normal_stats,"blocked":blocked_stats,
            "restored":restored_stats,"allBlocked":hidden_stats}
