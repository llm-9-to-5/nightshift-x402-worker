import json,sys,os,urllib.request,collections
RPC=os.environ["BASE_RPC_URL"]; USDC="0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"
def at(kw,pages):
    out=[];key=None
    for _ in range(pages):
        p={"category":["erc20"],"contractAddresses":[USDC],"maxCount":"0x3e8","order":"asc","withMetadata":True,**kw}
        if key:p["pageKey"]=key
        for i in range(6):
            try:
                r=json.loads(urllib.request.urlopen(urllib.request.Request(RPC,json.dumps({"jsonrpc":"2.0","id":1,"method":"alchemy_getAssetTransfers","params":[p]}).encode(),{"content-type":"application/json"}),timeout=90).read()); break
            except Exception as e: import time; time.sleep(3)
        res=r.get("result") or {}; out+=res.get("transfers",[]); key=res.get("pageKey")
        if not key:break
    return out
kw={"fromAddress":sys.argv[1]}
if os.environ.get("FROMB"): kw["fromBlock"]=hex(int(os.environ["FROMB"])); kw["toBlock"]=hex(int(os.environ["TOB"]))
if len(sys.argv)>2: kw["toAddress"]=sys.argv[2]
t=at(kw,int(os.environ.get("PAGES","50")))
d=collections.defaultdict(lambda:[0,0.0])
for x in t: k=x["metadata"]["blockTimestamp"][:10]; d[k][0]+=1; d[k][1]+=x["value"] or 0
print(len(t))
for k in sorted(d): print(k,d[k][0],round(d[k][1]))
nov=[v for k,v in d.items() if k.startswith("2026-11")]
print("NOV total n",sum(v[0] for v in nov),"usd",round(sum(v[1] for v in nov)))
