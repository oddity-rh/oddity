// HTTPS JSON client that resolves hostnames over DNS-over-HTTPS.
// Some ISPs rewrite DNS for polymarket.com; asking 1.1.1.1 directly avoids that.
import https from "node:https";
import dns from "node:dns";
import zlib from "node:zlib";

const dnsCache = new Map(); // host -> { ip, until }

// Ask Cloudflare first, then Google, both by IP so the ISP's DNS is never involved.
async function dohResolve(host) {
  try {
    return await dohAsk("1.1.1.1", host);
  } catch {
    return dohAsk("8.8.8.8", host, "/resolve");
  }
}

function dohAsk(server, host, route = "/dns-query") {
  return new Promise((resolve, reject) => {
    const req = https.get(
      { host: server, servername: server === "8.8.8.8" ? "dns.google" : undefined, path: `${route}?name=${encodeURIComponent(host)}&type=A`, headers: { accept: "application/dns-json" }, timeout: 8000 },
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
    .catch((e) => {
      // Keep using the last good address rather than trusting a rewritten system answer.
      if (hit) return done(hit.ip);
      if (/robinhood\.com$/.test(host)) return cb(e);
      dns.lookup(host, opts, cb);
    });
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

// Raw HTTPS request over the same DoH-resolving agent, used as the transport for the chain RPC.
export function rawRequest(url, { method = "GET", headers = {}, body = null, timeout = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request({ host: u.hostname, port: u.port || 443, path: u.pathname + u.search, method, headers, agent, timeout }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        let buf = Buffer.concat(chunks);
        const enc = String(res.headers["content-encoding"] || "");
        try {
          if (enc.includes("gzip")) buf = zlib.gunzipSync(buf);
          else if (enc.includes("br")) buf = zlib.brotliDecompressSync(buf);
          else if (enc.includes("deflate")) buf = zlib.inflateSync(buf);
        } catch (e) {
          return reject(e);
        }
        const headers = { ...res.headers };
        delete headers["content-encoding"];
        resolve({ statusCode: res.statusCode, statusMessage: res.statusMessage || "", headers, body: new Uint8Array(buf) });
      });
    });
    req.on("timeout", () => req.destroy(new Error(`Timeout ${u.hostname}`)));
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}
