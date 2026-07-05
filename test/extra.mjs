import worker from "../src/worker.js";
const ORIGIN = "https://myworker.example.workers.dev";
const UPSTREAM = "https://hentaistream-addon.keypop3750.workers.dev";

async function show(id) {
  const rawResp = await fetch(UPSTREAM + "/stream/series/" + id + ".json", { headers: { "User-Agent": "Mozilla/5.0" } });
  const raw = (await rawResp.json()).streams || [];
  const r = await worker.fetch(new Request(ORIGIN + "/stream/series/" + id + ".json"));
  const cleaned = (await r.json()).streams || [];
  console.log("=".repeat(72));
  console.log(id, "  upstream:", raw.length, "-> cleaned:", cleaned.length);
  console.log("  UPSTREAM raw hosts:");
  for (const s of raw) { try { console.log("    -", new URL(s.url).host, "|", (s.title||"").slice(0,30)); } catch { console.log("    - (bad url)"); } }
  console.log("  CLEANED:");
  for (const s of cleaned) console.log("    +", s.name.replace("\n","/"), "|", s.title, "\n       ", s.url.slice(0,100));
}

await show("hmm-gishi-wa-yan-mama-junyuu-chuu-episode-1");
await show("hmm-youkoso-sukebe-elf-no-mori-e-episode-1");
console.log("=".repeat(72), "\nDONE");
