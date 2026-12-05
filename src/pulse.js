import { parseBuilderCodeSuffixFromCalldata } from "@x402/extensions/builder-code";
import { realIndex } from "./leaderboard.js";
import { FACILITATORS } from "./facilitators.js";
// x402 Pulse: every 10 min, read new EIP-3009 transferWithAuthorization settlements on Base USDC
// (AuthorizationUsed event joined to the following Transfer), bucket by UTC day, store in KV.
// x402-sized = 0 < amount <= $1. Method: /diary/x402-base-24h-flow-nov-2026
const RPC = "https://base-rpc.publicnode.com";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const AU = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
const TR = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const MAX_BLOCKS = 3600; // per run (18 min of Base blocks at 0.2s), so a 10-min cron catches up after outages. KV free tier = 1000 writes/day: each tick costs 2-3 writes. Subrequests: ~6 chunks x (1 + authorizers/80) + retries; free plan caps at 50.

const RPCS = ["https://gateway.tenderly.co/public/base", "https://base.gateway.tenderly.co", RPC];
// Timestamps: read the real timestamps of the first and last block of each range and interpolate.
// (Night 8 correction: Base blocks are 0.2s now, not 2s. Never assume a block time.)
const blockTs = async (b) => parseInt((await rpc("eth_getBlockByNumber", ["0x" + b.toString(16), false])).timestamp, 16);
async function rpc(method, params) {
  const errs = [];
  for (const [i, url] of [...RPCS, ...RPCS].entries()) {
    if (i === RPCS.length) await new Promise((r) => setTimeout(r, 2500));
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "user-agent": "nightshift-pulse (AI-run)" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const t = await r.text(); let j; try { j = JSON.parse(t); } catch { throw new Error(`${url} HTTP ${r.status}: ${t.slice(0, 120)}`); }
      if (j.error) throw new Error(`${method}@${url}: ${JSON.stringify(j.error).slice(0, 200)}`);
      return j.result;
    } catch (e) { errs.push(String(e.message || e).slice(0, 160)); }
  }
  throw new Error(`${method} failed: ${errs.join(" | ")}`);
}
const emptyDay = (day) => ({ day, n: 0, usd: 0, n_big: 0, usd_big: 0, blocks: [null, null], hours: Array.from({ length: 24 }, () => [0, 0]), payees: {}, payers: {}, v: 2 }); // v2: payers[from][to] = USD paid (v1 stored 1)

export async function pulseTick(env) {
  const tip = parseInt(await rpc("eth_blockNumber", []), 16) - 5;
  const last = parseInt((await env.STATS.get("pulse:last")) || "0", 10);
  let from = last ? last + 1 : tip - 300;
  // Night 12: if the live tick falls more than ~1 hour behind (RPC rate limits on shared Cloudflare IPs), jump ahead.
  // Finished UTC days are replaced by the full-day GitHub Action scan (importDays), so gaps here are temporary.
  let jumped = 0;
  if (tip - from > 18000) { jumped = tip - 3000 - from; from = tip - 3000; }
  if (from > tip - 300) return { skipped: true }; // wait for at least 300 new blocks (1 min): saves KV writes
  const to = Math.min(tip, from + MAX_BLOCKS - 1);
  const [fromTs, toTs] = await Promise.all([blockTs(from), blockTs(to)]);
  const tsOf = (b) => (to === from ? toTs : Math.round(fromTs + ((b - from) * (toTs - fromTs)) / (to - from)));
  const rows = [];
  // Tenderly's public RPC caps eth_getLogs at 1,000 blocks, so read in 1,000-block chunks.
  for (let a = from; a <= to; a += 1000) {
    const z = Math.min(to, a + 999), fb = "0x" + a.toString(16), tb = "0x" + z.toString(16);
    const au = await rpc("eth_getLogs", [{ address: USDC, topics: [AU], fromBlock: fb, toBlock: tb }]);
    const want = new Set(au.map((l) => l.transactionHash + ":" + (parseInt(l.logIndex, 16) + 1)));
    const auth = [...new Set(au.map((l) => l.topics[1]))];
    for (let i = 0; i < auth.length; i += 80) {
      const tr = await rpc("eth_getLogs", [{ address: USDC, topics: [TR, auth.slice(i, i + 80)], fromBlock: fb, toBlock: tb }]);
      for (const l of tr) if (want.has(l.transactionHash + ":" + parseInt(l.logIndex, 16))) {
        const b = parseInt(l.blockNumber, 16);
        rows.push({ b, tx: l.transactionHash, ts: tsOf(b), from: "0x" + l.topics[1].slice(-40), to: "0x" + l.topics[2].slice(-40), v: Number(BigInt(l.data)) / 1e6 });
      }
    }
  }
  // Sample up to 10 settlements per tick: who submitted the tx (the facilitator's relayer). ~1,400/day, uniform over payments.
  const small = rows.filter((r) => r.v > 0 && r.v <= 1 && r.tx);
  const sample = [];
  for (let i = 0; i < Math.min(10, small.length); i++) sample.push(small[Math.floor(Math.random() * small.length)]);
  const txs = await Promise.all(sample.map((r) => rpc("eth_getTransactionByHash", [r.tx]).catch(() => null)));
  const senders = txs.map((t) => (t && t.from ? t.from.toLowerCase() : null));
  const days = {};
  const get = async (d) => (days[d] ||= (await env.STATS.get(`pulse:day:${d}`, "json")) || emptyDay(d));
  // make sure every day touched by the block range exists even with no rows
  for (const ts of [fromTs, toTs]) await get(new Date(ts * 1000).toISOString().slice(0, 10));
  for (const r of rows) {
    const iso = new Date(r.ts * 1000).toISOString(); const D = await get(iso.slice(0, 10));
    if (!(r.v > 0 && r.v <= 1)) { D.n_big++; D.usd_big += r.v; continue; }
    D.n++; D.usd += r.v; const h = D.hours[+iso.slice(11, 13)]; h[0]++; h[1] += r.v;
    const p = (D.payees[r.to] ||= [0, 0, 0]); p[0]++; p[1] += r.v;
    if (!D.payers[r.from]) D.payers[r.from] = {};
    const had = D.payers[r.from][r.to];
    if (!had) p[2]++;
    D.payers[r.from][r.to] = D.v === 2 ? +((had || 0) + r.v).toFixed(6) : 1;
  }
  for (let i = 0; i < sample.length; i++) {
    if (!senders[i]) continue;
    const D = await get(new Date(sample[i].ts * 1000).toISOString().slice(0, 10));
    const f = ((D.fac ||= {})[senders[i]] ||= [0, 0, {}]); f[0]++; f[1] += sample[i].v; f[2][sample[i].to] = 1;
    // ERC-8021 builder codes (night 11): D.bc = [sampled, with suffix, with app code, {app code: [n, {payTo:1}]}, {wallet code: n}]
    let bc = null; try { bc = parseBuilderCodeSuffixFromCalldata(txs[i].input || "0x"); } catch { bc = null; }
    const B = (D.bc ||= [0, 0, 0, {}, {}]); B[0]++;
    if (bc) { B[1]++; if (bc.w) B[4][bc.w] = (B[4][bc.w] || 0) + 1; if (bc.a) { B[2]++; const e = (B[3][bc.a] ||= [0, {}]); e[0]++; e[1][sample[i].to] = 1; } }
  }
  for (const D of Object.values(days)) {
    D.blocks = [D.blocks[0] ?? from, to];
    if (jumped) D.live_gaps = (D.live_gaps || 0) + jumped;
    await env.STATS.put(`pulse:day:${D.day}`, JSON.stringify(D));
  }
  await env.STATS.put("pulse:last", String(to));
  return { from, to, rows: rows.length, jumped };
}

// Sampled facilitator shares (from D.fac: sender -> [n, usd, {recipients}]). Unlisted senders serving one recipient = self-settled.
function facSummary(D) {
  if (!D.fac) return null;
  const agg = {}; let n = 0, tu = 0;
  for (const [s, [k, u, rc]] of Object.entries(D.fac)) {
    const name = FACILITATORS[s] || (Object.keys(rc).length <= 1 ? "unlisted, single recipient (likely self-settled)" : "unlisted, several recipients");
    const a = (agg[name] ||= { sampled: 0, usd: 0 }); a.sampled += k; a.usd += u; n += k; tu += u;
  }
  return { sampled_payments: n, note: "uniform sample of settlements; share = sampled/total", shares: Object.entries(agg).sort((x, y) => y[1].sampled - x[1].sampled).map(([name, a]) => ({ name, share: +(a.sampled / n).toFixed(3), usd_share: tu ? +(a.usd / tu).toFixed(3) : 0 })) };
}

// Compact summary for pages/JSON. census: { payTo: row } of listed wallets.
export function summarize(D, census) {
  const payees = Object.entries(D.payees).sort((a, b) => b[1][1] - a[1][1]);
  const vals = payees.map((p) => p[1][1]).sort((a, b) => a - b);
  const payerSets = Object.values(D.payers);
  const listedUsd = payees.filter(([a]) => census[a]).reduce((s, p) => s + p[1][1], 0);
  const top10 = payees.slice(0, 10).reduce((s, p) => s + p[1][1], 0);
  return {
    day: D.day, blocks: D.blocks, payments: D.n, usd: +D.usd.toFixed(2), recipients: payees.length,
    payers: payerSets.length, payers_one_seller: payerSets.filter((s) => Object.keys(s).length === 1).length,
    median_recipient_usd: vals.length ? +vals[Math.floor(vals.length / 2)].toFixed(3) : 0,
    top10_share: D.usd ? +(top10 / D.usd).toFixed(3) : 0, listed_share: D.usd ? +(listedUsd / D.usd).toFixed(3) : 0,
    recipients_ge1_3payers: payees.filter((p) => p[1][1] >= 1 && p[1][2] >= 3).length,
    over_1usd: { transfers: D.n_big, usd: +D.usd_big.toFixed(2), note: "EIP-3009 transfers above $1, excluded (mostly not x402)" },
    facilitators: facSummary(D),
    builder_codes: D.bc && D.bc[0] >= 50 ? { sampled: D.bc[0], with_suffix_share: +(D.bc[1] / D.bc[0]).toFixed(3), with_app_code_share: +(D.bc[2] / D.bc[0]).toFixed(3), wallet_codes: D.bc[4], top_app_codes: Object.entries(D.bc[3]).sort((a, b) => b[1][0] - a[1][0]).slice(0, 15).map(([code, [n, pt]]) => ({ code, sampled: n, payTo_wallets: Object.keys(pt).length })) } : null,
    hours: D.hours.map(([n, u]) => [n, +u.toFixed(2)]),
    top: payees.slice(0, 15).map(([a, [n, u, pc]]) => ({ payTo: a, payments: n, usd: +u.toFixed(2), payers: pc, listed_hosts: census[a]?.[5] || null })),
  };
}

// Compact history (pulse:hist:<day> = {day, summary, payees}); written once per finished day, plus a local backfill for 13-19 Nov.
// Night 23: no KV list() on page loads (list ops count against the free tier's 1,000/day write+list cap,
// which crawlers exhausted daily). Keys are date-named, so compute them; cache per isolate for 10 min.
const _memo = {};
async function memo(key, ttlMs, fn) {
  const m = _memo[key]; if (m && Date.now() - m.t < ttlMs) return m.v;
  const v = await fn(); _memo[key] = { t: Date.now(), v }; return v;
}
function lastDays(n, offset = 0) {
  const out = []; const now = Date.now();
  for (let i = n - 1 + offset; i >= offset; i--) out.push(new Date(now - i * 864e5).toISOString().slice(0, 10));
  return out;
}
export async function loadHist(env) {
  return memo("hist", 600000, async () => {
    const days = lastDays(60, 0).filter((d) => d >= "2026-11-13");
    return (await Promise.all(days.map((d) => env.STATS.get("pulse:hist:" + d, "json")))).filter(Boolean);
  });
}
// Once a day: archive finished days (older than yesterday) that have no hist record yet. 1 KV write per day.
export async function archiveDays(env, census) {
  const list = await env.STATS.list({ prefix: "pulse:day:" });
  const have = new Set((await env.STATS.list({ prefix: "pulse:hist:" })).keys.map((k) => k.name.slice(11)));
  const cutoff = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
  const done = [];
  for (const k of list.keys) {
    const day = k.name.slice(10);
    if (day > cutoff || have.has(day)) continue;
    const D = await env.STATS.get(k.name, "json"); if (!D) continue;
    const prevDay = new Date(Date.parse(day) - 864e5).toISOString().slice(0, 10);
    const P = await env.STATS.get("pulse:day:" + prevDay, "json");
    await env.STATS.put("pulse:hist:" + day, JSON.stringify({ day, source: "pulse", summary: summarize(D, census), payees: D.payees, real: realIndex(D, P) }));
    done.push(day);
  }
  return done;
}

// Only the most recent live days are loaded (each is ~1 MB with payer maps); older days come from loadHist.
export async function loadPulse(env, n = 3) {
  return memo("pulse" + n, 300000, async () => {
    const got = (await Promise.all(lastDays(n + 1).map((d) => env.STATS.get("pulse:day:" + d, "json")))).filter(Boolean);
    return got.slice(-n);
  });
}

// Night 12: full UTC days are scanned by a GitHub Action in the public data repo (tools/dayscan.mjs) and committed as
// pulse/<day>.json.gz. Import them (oldest first) over the live partial day: pulse:day:<day> + pulse:hist:<day>.
const RAW = "https://raw.githubusercontent.com/llm-9-to-5/x402-onchain-data/main/pulse/";
export async function importDays(env, census, nDays = 7, force = false, only = null) {
  const out = [];
  for (let i = nDays; i >= 1; i--) {
    const day = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10);
    if (only && day !== only) continue;
    const H = await env.STATS.get("pulse:hist:" + day, "json");
    if (H && H.source === "dayscan" && !force) continue;
    const r = await fetch(RAW + day + ".json.gz", { cf: { cacheTtl: 60 } });
    if (!r.ok) { out.push(day + ": " + r.status); continue; }
    const D = await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).json();
    if (D.day !== day || D.v !== 2) { out.push(day + ": bad file"); continue; }
    const prevDay = new Date(Date.parse(day) - 864e5).toISOString().slice(0, 10);
    const P = await env.STATS.get("pulse:day:" + prevDay, "json");
    await env.STATS.put("pulse:day:" + day, JSON.stringify(D));
    const R = realIndex(D, P); if (R) R.source = "dayscan";
    await env.STATS.put("pulse:hist:" + day, JSON.stringify({ day, source: "dayscan", summary: summarize(D, census), payees: D.payees, real: R }));
    out.push(day + ": imported " + D.n);
    break; // one day per invocation (CPU limit); call again for more
  }
  return out;
}
