import https from "node:https";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const MAX_REDIRECTS = 5;
const MAX_FEED_BYTES = 5 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 12000;

function isPublicIpv4(value) {
  if (isIP(value) !== 4) return false;
  const [a, b, c] = value.split(".").map(Number);
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168 || a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 192 && b === 88 && c === 99) return false;
  if (a === 198 && (b === 18 || b === 19 || b === 51 && c === 100)) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  if (a === 255 && b === 255 && c === 255) return false;
  return true;
}

async function validateAndPin(rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch { throw new Error("Invalid feed URL."); }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) {
    throw new Error("Feed URL must use HTTPS on the public web, without credentials or a custom port.");
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || /(^|\.)(localhost|local|internal|test|invalid)$/.test(host)) {
    throw new Error("Local and internal feed hosts are blocked.");
  }
  if (isIP(host)) {
    if (!isPublicIpv4(host)) throw new Error("Private and reserved feed addresses are blocked.");
    return { url, host, address: host };
  }
  let addresses;
  try { addresses = await lookup(host, { all: true, family: 4, verbatim: true }); }
  catch { throw new Error("Feed host did not resolve to a public IPv4 address."); }
  if (!addresses.length || addresses.some(({ address }) => !isPublicIpv4(address))) {
    throw new Error("Feed host must resolve only to public IPv4 addresses. Local, private and reserved addresses are blocked.");
  }
  return { url, host, address: addresses[0].address };
}

function requestPinned(rawUrl) {
  return new Promise((resolve, reject) => {
    void validateAndPin(rawUrl).then(({ url, host, address }) => {
      const request = https.request(url, {
        method: "GET",
        headers: {
          Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
          "User-Agent": "VulnRadar/2.1 (+RSS reader)",
        },
        lookup: (_hostname, _options, callback) => callback(null, address, 4),
        servername: host,
      }, (response) => {
        const status = response.statusCode || 502;
        const location = response.headers.location;
        if ([301, 302, 303, 307, 308].includes(status) && location) {
          response.resume();
          resolve({ status, location, headers: response.headers, body: "" });
          return;
        }
        const chunks = [];
        let bytes = 0;
        response.on("data", (chunk) => {
          bytes += chunk.length;
          if (bytes > MAX_FEED_BYTES) {
            request.destroy(new Error("Feed response exceeds the 5 MB size limit."));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => resolve({ status, headers: response.headers, body: Buffer.concat(chunks).toString("utf8") }));
        response.on("error", reject);
      });
      request.setTimeout(REQUEST_TIMEOUT_MS, () => request.destroy(new Error("Feed request timed out.")));
      request.on("error", reject);
      request.end();
    }).catch(reject);
  });
}

function textResponse(body, status) {
  return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" } });
}

export default async (request) => {
  if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
  const requestUrl = new URL(request.url);
  const rawUrl = requestUrl.searchParams.get("url");
  if (!rawUrl || rawUrl.length > 2048) return textResponse("A valid feed URL is required.", 400);

  try {
    let currentUrl = rawUrl;
    let upstream;
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      upstream = await requestPinned(currentUrl);
      if (![301, 302, 303, 307, 308].includes(upstream.status) || !upstream.location) break;
      if (redirects === MAX_REDIRECTS) return textResponse("Feed exceeded the maximum number of redirects.", 502);
      currentUrl = new URL(upstream.location, currentUrl).toString();
    }
    if (!upstream || upstream.status < 200 || upstream.status >= 300) {
      return textResponse(`Upstream feed returned HTTP ${upstream?.status ?? 502}.`, 502);
    }
    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": upstream.headers["content-type"] || "application/xml; charset=utf-8",
        "Cache-Control": "public, max-age=300, s-maxage=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Feed request failed.";
    const status = /blocked|must use HTTPS|public IPv4|invalid feed URL/i.test(message) ? 403 : /5 MB/.test(message) ? 413 : 502;
    return textResponse(message, status);
  }
};
