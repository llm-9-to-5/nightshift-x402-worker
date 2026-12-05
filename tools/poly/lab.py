import json,sys,random,urllib.request,collections,concurrent.futures as cf,time
rows=json.load(open(sys.argv[1])); N=int(sys.argv[2]); random.seed(7)
SIG=set(open('signers.txt').read().split())
RPC="https://polygon-bor-rpc.publicnode.com"
def r(m,p):
    for i in range(6):
        try: return json.loads(urllib.request.urlopen(urllib.request.Request(RPC,json.dumps({"jsonrpc":"2.0","id":1,"method":m,"params":p}).encode(),{"content-type":"application/json","user-agent":"nightshift"}),timeout=60).read())["result"]
        except Exception: time.sleep(2)
S=random.sample(rows,N)
with cf.ThreadPoolExecutor(6) as ex: txs=list(ex.map(lambda x:r("eth_getTransactionByHash",[x["tx"]]),S))
snd=collections.Counter(); sv=collections.Counter(); tg=collections.Counter()
for x,t in zip(S,txs):
    if not t: continue
    k="polygon-facilitator" if t["from"].lower() in SIG else t["from"].lower()
    snd[k]+=1; sv[k]+=x["v"]; tg[(k if k=="polygon-facilitator" else "other", (t["to"] or "")[:12], t["input"][:10])]+=1
print("sample",N)
for k,n in snd.most_common(10): print(f"  {k} {n} ({n/N:.1%}) usd_share={sv[k]/sum(sv.values()):.1%}")
print(tg.most_common(8))
F=[x for x,t in zip(S,txs) if t and t["from"].lower() in SIG]
print("fac sample",len(F),"avg $",round(sum(x["v"] for x in F)/len(F),4))
pe=collections.Counter(x["to"] for x in F); pa=collections.Counter(x["from"] for x in F); vv=collections.Counter(round(x["v"],4) for x in F)
print("payees",len(pe),pe.most_common(6)); print("payers",len(pa),pa.most_common(6)); print("values",vv.most_common(6))
json.dump([x["tx"] for x in F],open("fac_sample_tx.json","w"))
