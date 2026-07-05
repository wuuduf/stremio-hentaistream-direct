# HentaiStream Direct+

**18+ only.** An improved, self-hostable fork of the *HentaiStream* Stremio addon,
deployed as a single Cloudflare Worker.

It keeps the original catalogs / metadata / search / genres (proxied unchanged from
the upstream addon) but **fixes the stream results**, which in the original are noisy
and partly broken.

---

## Why this fork exists — what was wrong with the original

I inspected the upstream addon's real stream responses. Findings:

| Provider | Original behaviour | Problem |
|---|---|---|
| **HentaiMama** | Returns a mix of URLs, all labelled `HD` | Many are **junk**: `pinterest.com` share-button pages and `*.mp4_snapshot_*.jpg` thumbnail images returned *as if they were video streams*. They fail to play. |
| **HentaiSea** | One `…/video-proxy?jwplayer=…` link | Works, but every byte is proxied. The real source (`freakpornos.com` / `pornobuono.com`) is a **short-lived, IP-bound signed link**, so a raw direct link *cannot* be handed to the player. |
| **HentaiTV** | — | Frequently returns **0 streams**. |

Example: for one episode the original returned **11 "streams"** — 9 JPG thumbnails,
1 Pinterest link, and 1 working proxy. Ten of them were unplayable.

Real HTTP direct links **do** exist for HentaiMama (`gdvid.info`, `javprovider.com`)
— they serve the full file with HTTP range/seek support and play with no `Referer`.
The original just buried them among the junk.

## What this fork does

1. **Removes junk** — Pinterest/social share links, image files (`.jpg/.png/…`),
   `*_snapshot*` thumbnails, and any non-video URL are dropped.
2. **Prefers true HTTP direct links** — `gdvid.info`, `javprovider.com` and other
   raw `.mp4` / `.m3u8` sources are returned **as direct links** (no proxy hop,
   full range/seek), sorted first.
3. **Self-hosted proxy only where required** — HentaiSea's IP-bound signed source
   is resolved and streamed through this Worker's own `/vproxy` endpoint with
   proper `Range` passthrough (206 partial content), instead of depending on the
   upstream proxy.
4. **Signed-link fallback** — for time-limited direct links, a proxied fallback
   stream is added in case the token expires.
5. **De-duplicates** and cleans up stream labels (`Direct` / `Proxy`, quality tag).

Result for that same episode: **1 clean, playable stream** instead of 11 mostly-broken ones.

---

## Endpoints

| Path | Purpose |
|---|---|
| `/manifest.json` | Addon manifest (rebranded; upstream's stale signature removed) |
| `/catalog/*`, `/meta/*` | Proxied unchanged from upstream (browsing, search, genres) |
| `/stream/*` | Cleaned + reclassified streams (the core of this fork) |
| `/vproxy?jwplayer=<url>` | Resolves a jwplayer page → streams the video with Range support |
| `/vproxy?src=<url>` | Proxies a direct URL (fallback for signed/expiring links) |

## Deploy (Cloudflare Workers — free tier is enough)

```bash
npm install -g wrangler      # or: npx wrangler ...
wrangler login
git clone <this repo>
cd stremio-hentaistream-direct
wrangler deploy
```

After deploy you get a URL like
`https://hentaistream-direct.<your-subdomain>.workers.dev`.

## Install in Stremio

Open Stremio → **Addons** → paste into the search/URL box:

```
https://hentaistream-direct.<your-subdomain>.workers.dev/manifest.json
```

→ **Install**.

## Local test

```bash
node test/run.mjs      # manifest + stream cleaning + /vproxy against live upstream
node test/extra.mjs    # junk-filtering / direct+fallback comparison
```

---

## Notes & limitations

- Catalog / metadata are proxied from the upstream addon
  (`hentaistream-addon.keypop3750.workers.dev`); if that upstream goes down,
  browsing goes down with it. Stream cleaning and the proxy are self-contained.
- HentaiSea must be proxied (its source is IP-bound + short-lived); this cannot be
  a raw direct link by design of the origin CDN.
- HentaiTV items that upstream returns with 0 sources will still have no stream.
- For personal use only. Respect the content providers' terms and your local laws.

## License

MIT
