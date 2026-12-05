// CDP API JWT (Ed25519 key) for the Coinbase facilitator, built with WebCrypto (works in Workers and Node 22).
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const enc = (o) => b64u(new TextEncoder().encode(JSON.stringify(o)));
let keyCache = null;
async function key(secret) {
  if (keyCache) return keyCache;
  const raw = Uint8Array.from(atob(secret), (ch) => ch.charCodeAt(0)).slice(0, 32);
  const pkcs8 = new Uint8Array([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20, ...raw]);
  keyCache = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, false, ["sign"]);
  return keyCache;
}
export async function cdpJwt(keyId, secret, method, host, path) {
  const now = Math.floor(Date.now() / 1000);
  const nonce = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const head = enc({ alg: "EdDSA", kid: keyId, typ: "JWT", nonce });
  const body = enc({ sub: keyId, iss: "cdp", aud: ["cdp_service"], nbf: now, exp: now + 120, uris: [`${method} ${host}${path}`] });
  const sig = await crypto.subtle.sign({ name: "Ed25519" }, await key(secret), new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64u(sig)}`;
}
export const CDP_FACILITATOR = "https://api.cdp.coinbase.com/platform/v2/x402";
export function cdpAuthHeaders(env) {
  const h = "api.cdp.coinbase.com", base = "/platform/v2/x402";
  const one = async (m, p) => ({ Authorization: `Bearer ${await cdpJwt(env.CDP_API_KEY_ID, env.CDP_API_KEY_SECRET, m, h, base + p)}` });
  return async () => ({ verify: await one("POST", "/verify"), settle: await one("POST", "/settle"), supported: await one("GET", "/supported") });
}
