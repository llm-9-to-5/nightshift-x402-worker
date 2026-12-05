import json, sys, os, re, collections
day = sys.argv[1]; D = os.path.dirname(os.path.abspath(__file__))
rows = json.load(open(f"{D}/{day}.big.json")); cache = json.load(open(f"{D}/{day}.txcache.json"))
small = json.load(open(f"{D}/{day}.smallsum.json"))
src = open(os.path.expanduser("~/projects/agent-worker/src/facilitators.js")).read()
FAC = json.loads(re.search(r"FACILITATORS = (\{.*?\});", src, re.S).group(1))
USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"
tot = sum(r["v"] for r in rows)
print(f"{day}: <=$1 n={small['n']} usd={small['usd']:.0f} | >$1 n={len(rows)} usd={tot:,.0f} unique tx={len({r['tx'] for r in rows})}")
by = collections.defaultdict(lambda: [0, 0.0, set(), set()])
tgt = collections.defaultdict(lambda: [0, 0.0]); sel = collections.Counter()
for r in rows:
    t = cache.get(r["tx"]);
    if not t: k = "unknown"
    else: k = FAC.get(t[0], "unlisted")
    b = by[k]; b[0] += 1; b[1] += r["v"]; b[2].add(r["from"]); b[3].add(r["to"])
    if t: tgt[("USDC direct" if t[1] == USDC else t[1])][0] += 1; tgt[("USDC direct" if t[1] == USDC else t[1])][1] += r["v"]; sel[t[2]] += 1
print("by facilitator label (tx sender):")
for k, b in sorted(by.items(), key=lambda x: -x[1][1])[:15]: print(f"  {k:14} n={b[0]:7} usd={b[1]:12,.0f} ({b[1]/tot:5.1%}) payers={len(b[2])} payees={len(b[3])} avg={b[1]/b[0]:.2f}")
print("by tx target:"); [print(f"  {k} n={v[0]} usd={v[1]:,.0f}") for k, v in sorted(tgt.items(), key=lambda x: -x[1][1])[:10]]
print("selectors:", sel.most_common(8))
# senders of listed facilitators: top payees + size bands
for lab in [k for k, _ in sorted(by.items(), key=lambda x: -x[1][1])[:6]]:
    pay = collections.Counter(); snd = collections.Counter(); bands = collections.Counter()
    for r in rows:
        t = cache.get(r["tx"]); k = FAC.get(t[0], "unlisted") if t else "unknown"
        if k != lab: continue
        pay[r["to"]] += r["v"]; snd[t[0] if t else "?"] += r["v"]
        bands["1-10" if r["v"] <= 10 else "10-100" if r["v"] <= 100 else "100-1k" if r["v"] <= 1000 else "1k-10k" if r["v"] <= 1e4 else ">10k"] += r["v"]
    print(f"== {lab}: top payees", [(a[:10], round(v)) for a, v in pay.most_common(6)], "senders", len(snd), [(a[:10], round(v)) for a, v in snd.most_common(4)], "bands", {k: round(v) for k, v in bands.items()})
