// Local smoke test for the Worker logic (uses Node 18+ global fetch/Request/Response).
import worker from "../src/worker.js";

const ORIGIN = "https://myworker.example.workers.dev";
async function call(pathAndQuery, headers = {}) {
  const req = new Request(ORIGIN + pathAndQuery, { headers });
  return worker.fetch(req);
}

function line() { console.log("-".repeat(70)); }

// 1) manifest
line();
let r = await call("/manifest.json");
let m = await r.json();
console.log("MANIFEST:", m.name, "| id:", m.id, "| has signature:", !!m.stremioAddonsConfig);

// 2) HentaiMama item (has direct gdvid + junk pinterest/jpg upstream)
line();
r = await call("/stream/series/hmm-natsu-to-hako-episode-1.json");
let d = await r.json();
console.log("HentaiMama streams (cleaned):");
for (const s of d.streams) console.log("  ", JSON.stringify(s.name).padEnd(26), "|", s.title, "\n     ", s.url.slice(0, 95));

// 3) An item that upstream serves via HentaiSea jwplayer proxy
line();
r = await call("/stream/series/hse-otaku-no-boku-ga-ichigun-gal-episode-1.json");
d = await r.json();
console.log("HentaiSea streams (cleaned):");
for (const s of d.streams) console.log("  ", JSON.stringify(s.name).padEnd(26), "|", s.title, "\n     ", s.url.slice(0, 110));

// 4) vproxy resolves jwplayer + supports Range
line();
const jw = "https://hentaisea.com/jwplayer/?source=https%3A%2F%2Fpornobuono.com%2Fmp4%2Freleases-xrw%2FWeek%2B57%2FKaede%2Bto%2BSuzu%2BThe%2BAnimation%2FKaede%2Bto%2BSuzu%2BThe%2BAnimation%2B-%2BEpisode%2B1%2FKaede%2Bto%2BSuzu%2BThe%2BAnimation%2B-%2BEpisode%2B1.mp4&id=43933&type=mp4";
r = await call("/vproxy?jwplayer=" + encodeURIComponent(jw), { Range: "bytes=0-2047" });
console.log("VPROXY jwplayer -> status:", r.status, "| ctype:", r.headers.get("Content-Type"), "| content-range:", r.headers.get("Content-Range"));
const buf = new Uint8Array(await r.arrayBuffer());
const hasFtyp = Buffer.from(buf.slice(0, 64)).includes(Buffer.from("ftyp"));
console.log("   first bytes are mp4 (ftyp):", hasFtyp, "| bytes:", buf.length);

line();
console.log("DONE");
