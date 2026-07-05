/**
 * HentaiStream Direct+  —  an improved fork of the HentaiStream Stremio addon.
 *
 * What this Worker does differently from the original:
 *   1. Removes junk "streams" the upstream returns (Pinterest share links,
 *      .jpg snapshot thumbnails, and other non-video URLs that were being
 *      mislabelled as "HD" video streams and would fail to play).
 *   2. Prefers TRUE HTTP direct links (gdvid.info, javprovider.com, and other
 *      raw .mp4/.m3u8 sources) so the player connects straight to the origin
 *      with full HTTP range/seek support — no proxy hop, no worker bandwidth.
 *   3. Self-hosts the stream proxy (/vproxy) needed for HentaiSea, whose source
 *      is a short-lived, IP-bound signed link that CANNOT be handed to a player
 *      directly (it would expire / be locked to the wrong IP). The Worker
 *      resolves the jwplayer page and streams it through itself with proper
 *      Range passthrough.
 *   4. Sorts direct links first, de-duplicates, and cleans up the labels.
 *
 * Catalog / meta / search / genres are proxied unchanged from the upstream
 * addon, so all browsing keeps working without re-scraping the 3 providers.
 */

const UPSTREAM = "https://hentaistream-addon.keypop3750.workers.dev";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/125.0 Safari/537.36";

const VIDEO_EXT = /\.(mp4|m3u8|mkv|webm|mov|ts)(\?|$)/i;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|bmp|svg)(\?|$)/i;
const JUNK_HOSTS = ["pinterest.com", "www.pinterest.com", "facebook.com", "twitter.com", "t.co"];

// -------------------------------------------------------------------------

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "OPTIONS") return cors(new Response(null, { status: 204 }));

    try {
      if (path === "/" || path === "") return landing(url);
      if (path === "/manifest.json") return await handleManifest();
      if (path === "/vproxy") return await handleVproxy(request, url);
      if (path.startsWith("/stream/")) return await handleStream(url);
      // everything else (catalog, meta, logo, images, configure...) -> passthrough
      return await passthrough(url, request);
    } catch (err) {
      return cors(json({ err: String(err && err.message || err) }, 500));
    }
  },
};

// -------------------------------------------------------------------------
// Manifest: proxy upstream, rebrand, drop the (now-invalid) signature block.
async function handleManifest() {
  const r = await fetch(UPSTREAM + "/manifest.json", { headers: { "User-Agent": UA } });
  const m = await r.json();
  m.id = "com.hentaistream.directplus";
  m.name = "HentaiStream Direct+";
  m.description =
    "[Direct+ fork] Junk streams removed, true HTTP direct links preferred, " +
    "self-hosted proxy only where the source requires it. " +
    (m.description || "");
  delete m.stremioAddonsConfig; // signature was bound to the original domain
  return cors(json(m));
}

// -------------------------------------------------------------------------
// Stream: fetch upstream streams, clean + reclassify them.
async function handleStream(url) {
  const self = url.origin;
  const r = await fetch(UPSTREAM + url.pathname + url.search, { headers: { "User-Agent": UA } });
  const data = await r.json().catch(() => ({}));
  const raw = Array.isArray(data.streams) ? data.streams : [];

  const out = [];
  const seen = new Set();

  for (const s of raw) {
    let u = (s && s.url || "").trim();
    if (!u || !/^https?:\/\//i.test(u)) continue;

    let host;
    try { host = new URL(u).host.toLowerCase(); } catch { continue; }

    // ---- drop junk -----------------------------------------------------
    if (JUNK_HOSTS.some((h) => host === h || host.endsWith("." + h))) continue;
    if (IMAGE_EXT.test(u) || /_snapshot/i.test(u)) continue;

    const provider = (s.name || "HentaiStream").trim();

    // ---- HentaiSea (upstream video-proxy / jwplayer) -> our own proxy --
    const jw = extractJwplayer(u, host);
    if (jw) {
      const purl = self + "/vproxy?jwplayer=" + encodeURIComponent(jw);
      pushStream(out, seen, {
        name: provider + "\nProxy",
        title: (s.title || "HentaiSea") + " • self-hosted proxy",
        url: purl,
        rank: 2,
      });
      continue;
    }

    // ---- true direct video links --------------------------------------
    if (VIDEO_EXT.test(u)) {
      const q = qualityTag(u, s.title);
      // primary: direct link (no proxy hop)
      pushStream(out, seen, {
        name: provider + "\nDirect",
        title: (q ? q + " • " : "") + "direct link",
        url: u,
        rank: 0,
      });
      // if the link is time-limited (signed), add a proxied fallback
      if (/[?&](st|e|token|expires)=/i.test(u)) {
        pushStream(out, seen, {
          name: provider + "\nProxy",
          title: (q ? q + " • " : "") + "proxied fallback",
          url: self + "/vproxy?src=" + encodeURIComponent(u),
          rank: 3,
        });
      }
      continue;
    }
    // unknown non-video URL -> skip (was likely junk)
  }

  out.sort((a, b) => a._rank - b._rank);
  out.forEach((o) => delete o._rank);
  return cors(json({ streams: out }));
}

function pushStream(out, seen, { name, title, url, rank }) {
  const key = url.split("?")[0]; // dedupe on path (ignore signature query)
  if (seen.has(key)) return;
  seen.add(key);
  out.push({
    name,
    title,
    url,
    _rank: rank,
    behaviorHints: { notWebReady: /\.m3u8(\?|$)/i.test(url), bingeGroup: "hentaistream-directplus" },
  });
}

// Detect an upstream jwplayer/video-proxy URL and return the inner jwplayer URL.
function extractJwplayer(u, host) {
  try {
    const parsed = new URL(u);
    // upstream shape: /video-proxy?jwplayer=<encoded jwplayer url>
    if (parsed.searchParams.has("jwplayer")) return parsed.searchParams.get("jwplayer");
    // direct jwplayer page
    if (parsed.pathname.includes("/jwplayer")) return u;
  } catch { /* ignore */ }
  return null;
}

function qualityTag(u, title) {
  const hay = (u + " " + (title || "")).toLowerCase();
  if (/2160|4k/.test(hay)) return "2160p";
  if (/1080/.test(hay)) return "1080p";
  if (/720/.test(hay)) return "720p";
  if (/480/.test(hay)) return "480p";
  if (/\bhd\b/.test(hay)) return "HD";
  return "";
}

// -------------------------------------------------------------------------
// /vproxy: resolve a jwplayer page (or a direct src) and stream it with
// full Range passthrough. This is only used where a direct link is not
// deliverable to the player (HentaiSea) or as a fallback for signed links.
async function handleVproxy(request, url) {
  let target = url.searchParams.get("src");
  const jw = url.searchParams.get("jwplayer");
  if (!target && jw) target = await resolveJwplayer(jw);
  if (!target) return cors(new Response("missing/unresolved target", { status: 400 }));

  const h = { "User-Agent": UA };
  const range = request.headers.get("Range");
  if (range) h["Range"] = range;
  if (/freakpornos|pornobuono|hentaisea/i.test(target)) h["Referer"] = "https://hentaisea.com/";
  else if (/hentaimama|gdvid|javprovider/i.test(target)) h["Referer"] = "https://hentaimama.io/";

  const resp = await fetch(target, { headers: h, redirect: "follow" });

  const out = new Headers();
  for (const k of ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "Cache-Control", "ETag", "Last-Modified"]) {
    const v = resp.headers.get(k);
    if (v) out.set(k, v);
  }
  out.set("Access-Control-Allow-Origin", "*");
  out.set("Access-Control-Allow-Headers", "*");
  out.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  return new Response(resp.body, { status: resp.status, headers: out });
}

async function resolveJwplayer(jw) {
  const r = await fetch(jw, { headers: { "User-Agent": UA, "Referer": "https://hentaisea.com/" } });
  const html = await r.text();
  const m = html.match(/"file"\s*:\s*"([^"]+)"/) || html.match(/file\s*[:=]\s*"([^"]+)"/);
  if (!m) return null;
  let file = m[1].replace(/\\\//g, "/").replace(/\\u002F/gi, "/");
  return encodeVideoUrl(file);
}

// encodeURI keeps :/?&= but turns spaces into %20 (source paths contain spaces)
function encodeVideoUrl(u) {
  const i = u.indexOf("?");
  const base = i >= 0 ? u.slice(0, i) : u;
  const q = i >= 0 ? u.slice(i) : "";
  return encodeURI(base) + q;
}

// -------------------------------------------------------------------------
// Passthrough for catalog / meta / logo / images / configure / etc.
async function passthrough(url, request) {
  const resp = await fetch(UPSTREAM + url.pathname + url.search, {
    method: request.method,
    headers: { "User-Agent": UA },
    redirect: "follow",
  });
  const out = new Headers(resp.headers);
  out.set("Access-Control-Allow-Origin", "*");
  return new Response(resp.body, { status: resp.status, headers: out });
}

// -------------------------------------------------------------------------
function landing(url) {
  const manifest = url.origin + "/manifest.json";
  const html = `<!doctype html><meta charset="utf-8">
<title>HentaiStream Direct+</title>
<style>body{font-family:system-ui,sans-serif;background:#0b0b0f;color:#eee;max-width:640px;margin:6vh auto;padding:0 20px;line-height:1.6}
a{color:#7ab8ff}code{background:#1b1b22;padding:2px 6px;border-radius:5px}</style>
<h1>HentaiStream Direct+</h1>
<p>An improved fork of the HentaiStream Stremio addon: junk streams removed,
true HTTP direct links preferred, self-hosted proxy only where required.</p>
<p><b>Manifest URL</b> (paste into Stremio → Addons → Add):</p>
<p><code>${manifest}</code></p>
<p>18+ only.</p>`;
  return cors(new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } }));
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function cors(resp) {
  const h = new Headers(resp.headers);
  h.set("Access-Control-Allow-Origin", "*");
  h.set("Access-Control-Allow-Headers", "*");
  h.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  return new Response(resp.body, { status: resp.status, headers: h });
}
