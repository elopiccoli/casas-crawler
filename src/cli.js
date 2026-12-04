#!/usr/bin/env node
import path from "node:path";
import { readFile } from "node:fs/promises";
import { loadConfig } from "./config.js";
import { crawlSources } from "./crawler.js";
import { writeListingsWorkbook } from "./excel.js";
import { writeListingsJson } from "./json.js";
import { mergeListings, mergeSnapshots } from "./incremental.js";
import { sleep } from "./utils.js";
import { matchesCatalogScope } from "../web/listing-filters.js";

const args = parseArgs(process.argv.slice(2));

if (!args.config || !args.output) {
  console.error("Uso: node src/cli.js --config config.yml --output outputs/publicaciones.xlsx [--daily | --interval-minutes 1440]");
  process.exit(1);
}

const configPath = path.resolve(args.config);
const outputPath = path.resolve(args.output);
const intervalMinutes = resolveIntervalMinutes(args);

do {
  await runOnce(configPath, outputPath);

  if (!intervalMinutes) break;
  await sleep(intervalMinutes * 60 * 1000);
} while (true);

async function runOnce(configPath, outputPath) {
  const config = await loadConfig(configPath);
  const jsonPath = args["json-output"] ? path.resolve(args["json-output"]) : "";
  const saved = jsonPath
    ? JSON.parse(await readFile(jsonPath, "utf8").catch((error) => {
      if (error.code === "ENOENT") return '{"listings":[]}';
      throw error;
    }))
    : { listings: [] };
  const published = process.env.CRAWLER_BASELINE_URL
    ? await fetch(process.env.CRAWLER_BASELINE_URL, {
      cache: "no-store", signal: AbortSignal.timeout(60000)
    }).then((response) => {
      if (!response.ok) throw new Error(`No se pudieron cargar los resultados publicados: HTTP ${response.status}`);
      return response.json();
    })
    : saved;
  const previous = jsonPath
    ? mergeSnapshots(saved, published)
    : [];

  const fresh = await crawlSources(config, {
    // Retain price changes until the merge so an old, cheaper price cannot survive.
    deferPriceFilter: Boolean(jsonPath),
    logger: (message) => console.log(message)
  });
  const listings = jsonPath
    ? mergeListings(previous, fresh).filter(listing => matchesCatalogScope(listing, config.filters))
    : fresh;
  if (jsonPath) console.log(`Fichas consultadas: ${fresh.length}. Total dentro de los filtros: ${listings.length}.`);

  await writeListingsWorkbook(listings, outputPath, {
    ...(config.excel || {})
  });
  if (jsonPath) {
    await writeListingsJson(listings, jsonPath, config);
  }
  console.log(`Exportadas ${listings.length} publicaciones a ${outputPath}`);
  if (jsonPath) console.log(`JSON actualizado en ${jsonPath}`);
}

function parseArgs(argv) {
  const parsed = {};

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;

    const key = arg.slice(2);
    const next = argv[index + 1];

    if (!next || next.startsWith("--")) {
      parsed[key] = true;
    } else {
      parsed[key] = next;
      index += 1;
    }
  }

  return parsed;
}

function resolveIntervalMinutes(args) {
  if (args.daily) return 24 * 60;
  if (!args["interval-minutes"]) return null;

  const minutes = Number(args["interval-minutes"]);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    throw new Error("--interval-minutes debe ser un numero mayor a cero");
  }

  return minutes;
}
