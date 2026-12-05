# python3 label.py DAY  -> reads DAY.big.json, fetches tx sender/target/selector for each unique tx (Alchemy), writes DAY.big.lab.json + prints summary
import json, sys, os, re, urllib.request, concurrent.futures as cf, collections
day = sys.argv[1]; D = os.path.dirname(os.path.abspath(__file__))
rows = json.load(open(f"{D}/{day}.big.json"))
RPC = os.environ["BASE_RPC_URL"]
src = open(os.path.expanduser("~/projects/agent-worker/src/facilitators.js")).read()
FAC = json.loads(re.search(r"FACILITATORS = (\{.*?\});", src, re.S).group(1))
cache_f = f"{D}/{day}.txcache.json"
cache = json.load(open(cache_f)) if os.path.exists(cache_f) else {}
def rpc(m, p):
    for i in range(6):
        try:
            return json.loads(urllib.request.urlopen(urllib.request.Request(RPC, json.dumps({"jsonrpc": "2.0", "id": 1, "method": m, "params": p}).encode(), {"content-type": "application/json"}), timeout=60).read())["result"]
        except Exception: pass
def get(h):
    t = rpc("eth_getTransactionByHash", [h])
    return h, (t["from"].lower(), (t["to"] or "").lower(), t["input"][:10]) if t else None
todo = [h for h in {r["tx"] for r in rows} if h not in cache]
print("rows", len(rows), "usd", round(sum(r["v"] for r in rows)), "unique tx", len({r['tx'] for r in rows}), "todo", len(todo), file=sys.stderr)
with cf.ThreadPoolExecutor(12) as ex:
    for i, (h, v) in enumerate(ex.map(get, todo)):
        if v: cache[h] = v
        if i % 2000 == 0: print(i, file=sys.stderr); json.dump(cache, open(cache_f, "w"))
json.dump(cache, open(cache_f, "w"))
