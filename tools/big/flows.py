import json,sys,os,urllib.request,collections
RPC=os.environ["BASE_RPC_URL"]; USDC="0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"
def at(**kw):
    out=[];key=None
    for _ in range(int(os.environ.get("PAGES","3"))):
        p={"category":["erc20"],"contractAddresses":[USDC],"maxCount":"0x3e8","order":"desc","withMetadata":True,**kw}
        if key:p["pageKey"]=key
        r=json.loads(urllib.request.urlopen(urllib.request.Request(RPC,json.dumps({"jsonrpc":"2.0","id":1,"method":"alchemy_getAssetTransfers","params":[p]}).encode(),{"content-type":"application/json"}),timeout=90).read())
        res=r.get("result") or {}; out+=res.get("transfers",[]); key=res.get("pageKey")
        if not key:break
    return out
a=sys.argv[1].lower()
for d,kw in (("IN",{"toAddress":a}),("OUT",{"fromAddress":a})):
    t=at(**kw); c=collections.Counter(); n=collections.Counter()
    for x in t:
        o=x["from"] if d=="IN" else x["to"]; c[o]+=x["value"] or 0; n[o]+=1
    span=(t[-1]["metadata"]["blockTimestamp"][:16],t[0]["metadata"]["blockTimestamp"][:16]) if t else None
    print(d,len(t),"transfers",span,"total",round(sum(c.values())))
    for o,v in c.most_common(6): print("   ",o,round(v),n[o])
