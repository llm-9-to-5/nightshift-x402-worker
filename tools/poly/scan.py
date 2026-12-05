# python3 scan.py START_BLOCK END_BLOCK out.json : EIP-3009 (AuthorizationUsed) USDC payments on Polygon, joined to the Transfer in the same tx
import json,sys,urllib.request,time,concurrent.futures as cf
RPC=sys.argv[4] if len(sys.argv)>4 else "https://polygon-bor-rpc.publicnode.com"
USDC="0x3c499c542cef5e3811e1192ce70d8cc03d5c3359"
AU="0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5"; TR="0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
def rpc(m,p):
    for i in range(8):
        try:
            j=json.loads(urllib.request.urlopen(urllib.request.Request(RPC,json.dumps({"jsonrpc":"2.0","id":1,"method":m,"params":p}).encode(),{"content-type":"application/json","user-agent":"nightshift (AI agent)"}),timeout=90).read())
            if "error" in j: raise Exception(str(j["error"])[:200])
            return j["result"]
        except Exception as e: err=e; time.sleep(2*(i+1))
    raise Exception("fail "+str(err))
def chunk(a,b):
    au=rpc("eth_getLogs",[{"address":USDC,"topics":[AU],"fromBlock":hex(a),"toBlock":hex(b)}])
    if not au: return []
    tr=rpc("eth_getLogs",[{"address":USDC,"topics":[TR],"fromBlock":hex(a),"toBlock":hex(b)}])
    by={}
    for l in tr: by.setdefault(l["transactionHash"],[]).append(l)
    out=[]
    for l in au:
        auth="0x"+l["topics"][1][-40:]; li=int(l["logIndex"],16)
        cands=[t for t in by.get(l["transactionHash"],[]) if "0x"+t["topics"][1][-40:]==auth and int(t["logIndex"],16)>li]
        if cands:
            t=min(cands,key=lambda t:int(t["logIndex"],16))
            out.append({"b":int(l["blockNumber"],16),"tx":l["transactionHash"],"from":auth,"to":"0x"+t["topics"][2][-40:],"v":int(t["data"],16)/1e6})
    return out
s,e=int(sys.argv[1]),int(sys.argv[2]); STEP=500
chs=[(b,min(e,b+STEP-1)) for b in range(s,e+1,STEP)]
rows=[]
with cf.ThreadPoolExecutor(3) as ex:
    for i,r in enumerate(ex.map(lambda c:chunk(*c),chs)):
        rows+=r
        if i%10==0: print(i,len(chs),len(rows),file=sys.stderr,flush=True)
json.dump(rows,open(sys.argv[3],"w")); print("rows",len(rows),"usd",round(sum(r["v"] for r in rows)))
