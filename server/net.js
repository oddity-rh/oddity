// HTTPS JSON client that resolves hostnames over DNS-over-HTTPS.
// Some ISPs rewrite DNS for polymarket.com; asking 1.1.1.1 directly avoids that.
import https from "node:https";
import dns from "node:dns";
import zlib from "node:zlib";

const dnsCache = new Map(); // host -> { ip, until }

function dohResolve(host) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      { host: "1.1.1.1", path: `/dns-query?name=${encodeURIComponent(host)}&type=A`, headers: { accept: "application/dns-json" }, timeout: 8000 },
      (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => {
          try {
            const ans = (JSON.parse(body).Answer || []).filter((a) => a.type === 1);
            if (!ans.length) return reject(new Error(`DoH: no A record for ${host}`));
            resolve({ ip: ans[0].data, ttl: Math.max(60, ans[0].TTL || 300) });
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("DoH timeout")));
    req.on("error", reject);
  });
}

function lookup(host, opts, cb) {
  const hit = dnsCache.get(host);
  const done = (ip) => (opts && opts.all ? cb(null, [{ address: ip, family: 4 }]) : cb(null, ip, 4));
  if (hit && hit.until > Date.now()) return done(hit.ip);
  dohResolve(host)
    .then(({ ip, ttl }) => {
      dnsCache.set(host, { ip, until: Date.now() + ttl * 1000 });
      done(ip);
    })
    .catch(() => dns.lookup(host, opts, cb)); // fall back to system DNS
}

const agent = new https.Agent({ keepAlive: true, maxSockets: 16, lookup });

export function getJson(url, { timeout = 20000, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { agent, timeout, headers: { "user-agent": "vernier/0.1", accept: "application/json", "accept-encoding": "gzip, br", ...headers } }, (res) => {
      const enc = res.headers["content-encoding"];
      const stream = enc === "gzip" ? res.pipe(zlib.createGunzip()) : enc === "br" ? res.pipe(zlib.createBrotliDecompress()) : res;
      let body = "";
      stream.setEncoding("utf8");
      stream.on("error", reject);
      stream.on("data", (c) => (body += c));
      stream.on("end", () => {
        if (res.statusCode < 200 || res.statusCode >= 300) return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        try {
          resolve(JSON.parse(body));
        } catch {
          reject(new Error(`Bad JSON from ${url}`));
        }
      });
    });
    req.on("timeout", () => req.destroy(new Error(`Timeout ${url}`)));
    req.on("error", reject);
  });
}
