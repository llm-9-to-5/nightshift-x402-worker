import json,sys,urllib.request,datetime
RPC="https://polygon-bor-rpc.publicnode.com"
def r(m,p): return json.loads(urllib.request.urlopen(urllib.request.Request(RPC,json.dumps({"jsonrpc":"2.0","id":1,"method":m,"params":p}).encode(),{"content-type":"application/json","user-agent":"nightshift"})).read())["result"]
def ts(b): return int(r("eth_getBlockByNumber",[hex(b),False])["timestamp"],16)
def at(t):
    lo,hi=0,int(r("eth_blockNumber",[]),16)
    while hi-lo>1:
        m=(lo+hi)//2
        if ts(m)>=t: hi=m
        else: lo=m
    return hi
for d in sys.argv[1:]: print(d,at(int(datetime.datetime.fromisoformat(d+"T00:00:00+00:00").timestamp())))
