import { readFile, writeFile } from "node:fs/promises";
import { loadConfig } from "../src/config.js";
import { crawlSources } from "../src/crawler.js";
import { mergeListings, mergeSnapshots } from "../src/incremental.js";
import { writeListingsJson } from "../src/json.js";
import { sourceForUrlRequest } from "../src/url-requests.js";
import { matchesFilters } from "../src/utils.js";

const [pendingFile, statusFile] = process.argv.slice(2);
const pending = JSON.parse(await readFile(pendingFile, "utf8")) || {};
const config = await loadConfig("config.yml");
const results = [];
const statuses = {};

for (const [id, request] of Object.entries(pending)) {
  if (!/^[a-f0-9]{32}$/.test(id) || request?.estado !== "pendiente") continue;
  const source = sourceForUrlRequest(config, request);
  let estado = "revision";
  if (source) {
    const messages = [];
    const listings = await crawlSources({ ...config, sources: [source] }, {
      logger: message => { messages.push(message); console.log(message); }
    });
    const valid = listings.filter(item => item.title && !item.issues?.some(issue => issue.startsWith("page:"))
      && matchesFilters(item, { ...config.filters, ...source.filters }));
    estado = valid.length ? "incorporado" : messages.some(message => /error \(|HTTP \d{3}|fetch failed/i.test(message))
      ? "error" : "sin_coincidencias";
    results.push(...valid);
  }
  statuses[`${id}/estado`] = estado;
}

if (results.length) {
  const path = "web/publicaciones.json";
  const local = JSON.parse(await readFile(path, "utf8"));
  const response = await fetch("https://casas-crawler.web.app/publicaciones.json", {
    cache: "no-store", signal: AbortSignal.timeout(60000)
  });
  if (!response.ok) throw Error(`No se pudo leer el catálogo publicado: HTTP ${response.status}`);
  const current = mergeSnapshots(local, await response.json());
  await writeListingsJson(mergeListings(current, results), path, config);
}
await writeFile(statusFile, JSON.stringify(statuses));
