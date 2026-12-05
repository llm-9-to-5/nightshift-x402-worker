import json,sys,urllib.request,collections,time
RPC="https://polygon-bor-rpc.publicnode.com"; USDC="0x3c499c542cef5e3811e1192ce70d8cc03d5c3359"; TR="0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
def r(m,p):
    for i in range(6):
        try:
            j=json.loads(urllib.request.urlopen(urllib.request.Request(RPC,json.dumps({"jsonrpc":"2.0","id":1,"method":m,"params":p}).encode(),{"content-type":"application/json","user-agent":"nightshift"}),timeout=90).read())
            if "error" in j: raise Exception(j["error"])
            return j["result"]
        except Exception as e: err=e; time.sleep(3)
    raise Exception(str(err))
pad=lambda a:"0x"+"0"*24+a[2:].lower()
a=sys.argv[1]; s=int(sys.argv[2]); e=int(sys.argv[3]); side=sys.argv[4]  # in|out
STEP=int(sys.argv[5]) if len(sys.argv)>5 else 10000
c=collections.Counter(); n=collections.Counter()
for b in range(s,e+1,STEP):
    topics=[TR,None,pad(a)] if side=="in" else [TR,pad(a)]
    for l in r("eth_getLogs",[{"address":USDC,"topics":topics,"fromBlock":hex(b),"toBlock":hex(min(e,b+STEP-1))}]):
        o="0x"+(l["topics"][1] if side=="in" else l["topics"][2])[-40:]; v=int(l["data"],16)/1e6; c[o]+=v; n[o]+=1
print(a,side,"counterparties",len(c),"total",round(sum(c.values()),2),"n",sum(n.values()))
for o,v in c.most_common(6): print("  ",o,round(v,2),n[o])
