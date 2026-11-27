// Decrypts the family site on the fly. Keys live only in this browser (IndexedDB), never on the server.
const enc = new TextEncoder();
const BASE = new URL("./", location.href).pathname.replace(/\/$/, ""); // e.g. /nani-khazana
let cached = null;

function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("khz", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("s");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbGet() {
  const d = await db();
  return new Promise((res) => {
    const q = d.transaction("s").objectStore("s").get("keys");
    q.onsuccess = () => res(q.result || null);
    q.onerror = () => res(null);
  });
}
async function idbClear() {
  const d = await db();
  return new Promise((res) => {
    const q = d.transaction("s", "readwrite").objectStore("s").delete("keys");
    q.onsuccess = q.onerror = () => res();
  });
}
async function getKeys() {
  if (cached && cached.exp > Date.now()) return cached;
  const k = await idbGet().catch(() => null);
  if (!k || k.exp < Date.now()) {
    cached = null;
    if (k) await idbClear();
    return null;
  }
  cached = k;
  return k;
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin) return;
  if (u.pathname === BASE + "/__lock") {
    e.respondWith(
      idbClear().then(() => {
        cached = null;
        return Response.redirect(BASE + "/", 302);
      })
    );
    return;
  }
  if (u.pathname === BASE + "/sw.js" || u.pathname === BASE + "/v.bin" || u.pathname.startsWith(BASE + "/d/")) return;
  e.respondWith(handle(e.request, u));
});

async function nameFor(hmacKey, path) {
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, enc.encode(path)));
  return Array.from(sig.slice(0, 20), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function load(path, keys, req, status) {
  const name = await nameFor(keys.hmac, path);
  const r = await fetch(`${BASE}/d/${name}.bin`);
  if (!r.ok) return null;
  const buf = new Uint8Array(await r.arrayBuffer());
  let plain;
  try {
    plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12) }, keys.aes, buf.slice(12)));
  } catch {
    return null;
  }
  const ml = plain[0];
  const mime = new TextDecoder().decode(plain.slice(1, 1 + ml));
  const data = plain.slice(1 + ml);
  const headers = { "Content-Type": mime, "Accept-Ranges": "bytes", "Cache-Control": "no-store" };
  const range = req.headers.get("range");
  const m = range && /^bytes=(\d*)-(\d*)$/.exec(range);
  if (m && (m[1] || m[2])) {
    let a = m[1] ? parseInt(m[1], 10) : data.length - parseInt(m[2], 10);
    let b = m[1] && m[2] ? parseInt(m[2], 10) : data.length - 1;
    b = Math.min(b, data.length - 1);
    if (a > b || a >= data.length) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${data.length}` } });
    const part = data.slice(a, b + 1);
    return new Response(part, { status: 206, headers: { ...headers, "Content-Range": `bytes ${a}-${b}/${data.length}`, "Content-Length": String(part.length) } });
  }
  return new Response(data, { status: status || 200, headers: { ...headers, "Content-Length": String(data.length) } });
}

async function handle(req, u) {
  const keys = await getKeys();
  if (!keys) return fetch(req);
  const p = decodeURIComponent(u.pathname).slice(BASE.length) || "/";
  const cands = p.endsWith("/") ? [p + "index.html"] : /\.[a-z0-9]+$/i.test(p) ? [p] : [p + "/index.html", p];
  for (const c of cands) {
    const r = await load(c, keys, req);
    if (r) return r;
  }
  return (await load("/404.html", keys, req, 404)) || fetch(req);
}
