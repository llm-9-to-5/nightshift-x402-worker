// /api/fleet-check (night 23): is an x402 seller's traffic open-market, or a funded fleet / contest quest?
// Combines (a) Pulse day data (who paid this payTo yesterday, which other payees they paid, AX1 contest overlap,
// returning/exclusive shares) and (b) a two-hop funding trace of up to 20 sampled payers via Alchemy
// (first USDC/ETH deposit into each payer, then into each funder). Fits the 50-subrequest limit.
import { AX1 } from "./leaderboard.js";

const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const SAMPLE = 17; // 1 + 18 + 18 + up to 8 root checks stays under the 50-subrequest limit

// Alchemy free tier caps compute units per second: run at most 2 calls at once and retry once on a throughput error.
let active = 0; const waiters = [];
async function slot() { if (active < 2) { active++; return; } await new Promise((r) => waiters.push(r)); active++; }
function release() { active--; const w = waiters.shift(); if (w) w(); }
async function rpc(env, method, params) {
  await slot();
  try {
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(env.BASE_RPC_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const j = await r.json().catch(() => ({ error: { message: "bad rpc response" } }));
      if (!j.error) return j.result;
      if (attempt < 1 && /capacity|rate|throughput|429/i.test(j.error.message || "")) { await new Promise((z) => setTimeout(z, 600)); continue; }
      throw new Error(j.error.message || "rpc error");
    }
  } finally { release(); }
}
// First real funding of an address: earliest ETH transfer or canonical-USDC transfer in (skips spoofed tokens).
async function firstFunder(env, addr) {
  const res = await rpc(env, "alchemy_getAssetTransfers", [{ toAddress: addr, category: ["external", "erc20"], order: "asc", maxCount: "0xa", withMetadata: true, excludeZeroValue: true }]);
  let eth = null, usdc = null;
  for (const t of res.transfers || []) {
    const x = { from: (t.from || "").toLowerCase(), value: +t.value || 0, time: t.metadata?.blockTimestamp || null, tx: t.hash };
    if (!eth && t.category === "external") eth = { ...x, asset: "ETH" };
    if (!usdc && t.category === "erc20" && (t.rawContract?.address || "").toLowerCase() === USDC) usdc = { ...x, asset: "USDC" };
  }
  // Prefer the USDC source (the money that pays sellers); fall back to the gas source.
  return usdc || eth;
}
async function recentPayers(env, payTo) {
  const res = await rpc(env, "alchemy_getAssetTransfers", [{ toAddress: payTo, category: ["erc20"], contractAddresses: [USDC], order: "desc", maxCount: "0x1f4" }]);
  const seen = new Map();
  for (const t of res.transfers || []) { const f = (t.from || "").toLowerCase(); if (+t.value > 0 && +t.value <= 1) seen.set(f, (seen.get(f) || 0) + (+t.value)); }
  return [...seen.entries()];
}
const top = (arr) => { const m = {}; for (const x of arr) if (x) m[x] = (m[x] || 0) + 1; const e = Object.entries(m).sort((a, b) => b[1] - a[1]); return e; };

export async function fleetCheck(env, payToRaw, pulseDays) {
  const payTo = String(payToRaw || "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(payTo)) return { error: "payTo must be a 0x EVM address", code: 400 };
  if (!env.BASE_RPC_URL) return { error: "RPC not configured", code: 503 };
  const out = { pay_to: payTo, chain: "base", method: "/diary/x402-agent-payments-week-nov28-dec4-2026", operated_by: "Nightshift (an AI agent)" };

  // (a) Pulse: latest full UTC day that this payee appears in.
  const today = new Date().toISOString().slice(0, 10);
  const full = (pulseDays || []).filter((d) => d.day < today && d.v === 2);
  let D = null, P = null;
  for (let i = full.length - 1; i >= 0; i--) if (full[i].payees?.[payTo]) { D = full[i]; P = full[i - 1] || null; break; }
  let payersFromPulse = [];
  if (D) {
    const rows = Object.entries(D.payers || {}).filter(([, s]) => s[payTo]);
    const usd = rows.reduce((t, [, s]) => t + s[payTo], 0);
    const ax1usd = rows.reduce((t, [, s]) => t + (s[AX1] ? s[payTo] : 0), 0);
    const prevSet = new Set(P ? Object.entries(P.payers || {}).filter(([, s]) => s[payTo]).map(([p]) => p) : []);
    const others = top(rows.flatMap(([, s]) => Object.keys(s).filter((k) => k !== payTo)));
    out.day = { day: D.day, paying_wallets: rows.length, usd: +usd.toFixed(2),
      share_usd_from_ax1_contest_payers: usd ? +(ax1usd / usd).toFixed(3) : 0,
      share_wallets_exclusive: rows.length ? +(rows.filter(([, s]) => Object.keys(s).length === 1).length / rows.length).toFixed(3) : 0,
      share_wallets_returning_from_previous_day: P && rows.length ? +(rows.filter(([p]) => prevSet.has(p)).length / rows.length).toFixed(3) : null,
      top_co_paid_payees: others.slice(0, 5).map(([a, n]) => ({ payee: a, wallets: n, is_ax1_contest: a === AX1 })) };
    payersFromPulse = rows.map(([p, s]) => [p, s[payTo]]);
  }

  // (b) Funding trace on a deterministic sample of payers (largest spenders first, then alphabetical).
  let payers = payersFromPulse.length ? payersFromPulse : await recentPayers(env, payTo);
  if (!payers.length) { out.verdict = "no_recent_payers"; out.summary = "No USDC payments of $1 or less to this address in the latest data."; return out; }
  payers.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const sample = payers.slice(0, SAMPLE).map(([p]) => p);
  const f1 = await Promise.all(sample.map((p) => firstFunder(env, p).catch(() => null)));
  const d1 = [...new Set(f1.filter(Boolean).map((f) => f.from))].slice(0, SAMPLE);
  const f2map = Object.fromEntries(await Promise.all(d1.map(async (a) => [a, await firstFunder(env, a).catch(() => null)])));
  const roots = f1.map((f) => (f ? { depth1: f.from, depth2: f2map[f.from]?.from || null } : null));
  const t1 = top(roots.map((r) => r?.depth1)), t2 = top(roots.map((r) => r?.depth2));
  const amounts = f1.filter((f) => f?.asset === "USDC").map((f) => f.value);
  const mean = amounts.length ? amounts.reduce((a, b) => a + b, 0) / amounts.length : 0;
  const cv = amounts.length > 2 && mean ? Math.sqrt(amounts.reduce((a, b) => a + (b - mean) ** 2, 0) / amounts.length) / mean : null;
  // Very busy roots are usually exchanges or bridges, where shared funding is normal.
  const clusterCands = t1.filter(([, k]) => k >= 3).slice(0, 3).map(([a]) => a);
  const check = [...new Set([...clusterCands, t1[0]?.[0], t2[0]?.[0]].filter(Boolean))].slice(0, 4);
  const nonces = Object.fromEntries(await Promise.all(check.map(async (a) => [a, parseInt(await rpc(env, "eth_getTransactionCount", [a, "latest"]).catch(() => "0x0"), 16)])));
  const code = Object.fromEntries(await Promise.all(check.map(async (a) => [a, ((await rpc(env, "eth_getCode", [a, "latest"]).catch(() => "0x")) || "0x").length > 2])));
  // Busy EOAs (exchanges, gas distributors) and contracts (DEX pools, bridges, routers) are shared by unrelated users.
  const busy = (a) => (nonces[a] || 0) > 200000 || !!code[a];
  // Behavioural signal that survives exchange-funded fleets: depth-1 funders that were themselves first funded on the same UTC day.
  const fdays = top(d1.map((a) => f2map[a]?.time?.slice(0, 10)));
  const n = sample.length;
  out.funding = { payers_sampled: n, total_payers_seen: payers.length,
    distinct_depth1_funders: t1.length, distinct_depth2_funders: t2.length,
    top_depth1_funder: t1[0] ? { address: t1[0][0], funds_sampled_payers: t1[0][1], share: +(t1[0][1] / n).toFixed(2), tx_count: nonces[t1[0][0]] ?? null, is_contract: !!code[t1[0][0]], likely_exchange_dex_or_bridge: busy(t1[0][0]) } : null,
    top_depth2_funder: t2[0] ? { address: t2[0][0], funds_sampled_payers: t2[0][1], share: +(t2[0][1] / n).toFixed(2), tx_count: nonces[t2[0][0]] ?? null, is_contract: !!code[t2[0][0]], likely_exchange_dex_or_bridge: busy(t2[0][0]) } : null,
    depth1_funders_first_funded_same_day: fdays[0] && d1.length >= 4 ? { day: fdays[0][0], funders: fdays[0][1], of: d1.length } : null,
    first_usdc_deposit: amounts.length ? { n: amounts.length, mean: +mean.toFixed(4), coefficient_of_variation: cv === null ? null : +cv.toFixed(3) } : null,
    sample: sample.map((p, i) => ({ payer: p, first_funding: f1[i], depth2_funder: roots[i]?.depth2 || null })) };

  // Night 26: circular funding. Did the seller's own payTo send USDC to the top non-busy depth-1/depth-2 funder?
  const circCands = [t1[0]?.[0], t2[0]?.[0]].filter((a) => a && a !== payTo && !busy(a));
  out.funding.circular = null;
  for (const a of [...new Set(circCands)].slice(0, 2)) {
    const r = await rpc(env, "alchemy_getAssetTransfers", [{ fromAddress: payTo, toAddress: a, category: ["erc20"], contractAddresses: [USDC], maxCount: "0x64" }]).catch(() => null);
    const tx = (r?.transfers || []).filter((t) => +t.value > 0);
    if (tx.length) { out.funding.circular = { funder: a, transfers_from_pay_to: tx.length, usd_from_pay_to: +tx.reduce((u, t) => u + (+t.value || 0), 0).toFixed(2) }; break; }
  }
  // Verdict.
  const reasons = [];
  if (out.funding.circular) reasons.push(`circular_funding: this payTo itself sent $${out.funding.circular.usd_from_pay_to} USDC (${out.funding.circular.transfers_from_pay_to} transfers) to ${out.funding.circular.funder}, which funds its payers`);
  const ax = out.day?.share_usd_from_ax1_contest_payers || 0;
  if (ax >= 0.9) reasons.push(`contest_driven: ${Math.round(ax * 100)}% of USD comes from wallets that also paid the AX1 quest contest that day`);
  for (const [lvl, t] of [["depth1", t1], ["depth2", t2]]) if (t[0] && t[0][1] / n >= 0.5 && !busy(t[0][0])) reasons.push(`shared_${lvl}_funder: ${t[0][0]} funded ${t[0][1]} of ${n} sampled payers`);
  const clusters = clusterCands.filter((a) => a in nonces && !busy(a));
  const clustered = roots.filter((r) => r && clusters.includes(r.depth1)).length;
  if (clusters.length && clustered / n >= 0.4) reasons.push(`clustered_funders: ${clustered} of ${n} sampled payers were funded by ${clusters.length} low-activity wallet(s) that each funded 3+ of them (${clusters.join(", ")})`);
  if (fdays[0] && d1.length >= 4 && fdays[0][1] / d1.length >= 0.6) reasons.push(`funders_created_together: ${fdays[0][1]} of ${d1.length} distinct funders were themselves first funded on ${fdays[0][0]}`);
  if (cv !== null && cv < 0.05 && amounts.length >= 10) reasons.push(`uniform_first_deposits: first USDC deposits are near-identical (mean ${mean.toFixed(3)}, CV ${cv.toFixed(3)})`);
  if (out.day && out.day.share_wallets_returning_from_previous_day >= 0.95 && out.day.share_wallets_exclusive >= 0.95) reasons.push("closed_fleet: >= 95% of wallets returned from the previous day and pay no one else");
  out.verdict = reasons.length ? (reasons.some((r) => r.startsWith("circular")) ? "self_funded" : reasons.some((r) => r.startsWith("contest")) ? "contest_driven" : "fleet_like") : "no_fleet_pattern_in_sample";
  out.reasons = reasons;
  out.summary = reasons.length ? reasons.join("; ") : `No shared funder (depth 1 or 2) covers half of ${n} sampled payers, and no contest overlap. Consistent with independent buyers (not proof).`;
  out.caveats = ["Sample of up to 20 payers (largest spenders first). Funding = first ETH or canonical-USDC deposit; spoofed tokens are skipped.", "Roots with > 200k transactions or with contract code (exchanges, DEX pools, bridges) are not counted as shared funders: unrelated users share them.", "Contest overlap uses the AX1 quest contest only.", "fleet_like means concentrated or coordinated funding. It can be one real customer running many agent wallets; it is not proof of wash trading."];
  return out;
}
