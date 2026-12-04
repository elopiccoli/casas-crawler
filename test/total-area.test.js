import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { crawlSources, extractDetailListing } from "../src/crawler.js";
import { finalizeListing } from "../src/listing.js";
import { adincoFields } from "../src/adinco.js";
import { potenteFields } from "../src/potente.js";
import { catalogFields } from "../src/property-extraction.js";
import { publicJsonFields } from "../src/public-json.js";
import { mardelCatalogFields } from "../src/mardel-catalog.js";
import { importListings, mergeSnapshots } from "../src/incremental.js";
import { totalAreaFor, matchesMinimumArea } from "../web/listing-filters.js";

const listing = fields => finalizeListing("Example", "https://example.com/p/123", fields);

test("total and covered surfaces remain separate in technical HTML fields", () => {
  for (const html of [
    `<ul id="lista_superficies"><li>Cubierta: 80 m²</li><li>Total: 100,5 m²</li></ul>`,
    `<div class="caracteristicasDeFicha"><li>Superficie Cubierta <span>80 m²</span></li><li>Superficie Total <span>100,5 m²</span></li></div>`,
    `<div><strong>Sup. total:</strong> 100,5 m²</div>`,
    `<div><div>Sup. total</div><div>100,5 m²</div></div>`,
    `<ul><li><p>Total:</p></li></ul><ul><li>100,5 m²</li></ul>`
  ]) {
    const fields = extractDetailListing(html, {}, "https://example.com/p/123");
    assert.equal(listing(fields).totalAreaM2, 100.5, html);
    assert.ok(fields.evidence.totalAreaRaw);
  }
  const fields = extractDetailListing(`<ul id="lista_superficies"><li>Cubierta: 80 m²</li><li>Total: 100,5 m²</li></ul>`, {});
  assert.equal(listing(fields).areaM2, 80);
});

test("total surface does not come from covered area, prose, related properties or JSON-LD floorSize", () => {
  const fields = extractDetailListing(`<div id="lista_superficies"><li>Cubierta: 80 m²</li></div>
    <p>Superficie total: 200 m²</p><div class="related-properties"><strong>Sup. total:</strong> 300 m²</div>
    <script type="application/ld+json">{"@type":"Apartment","floorSize":{"value":80,"unitText":"m2"}}</script>`, {});
  assert.equal(listing(fields).totalAreaM2, null);
  assert.equal(listing({ areaRaw: "0 m2 total" }).totalAreaM2, null);
});

test("public API adapters preserve total independently of covered or land area", () => {
  for (const fields of [
    adincoFields({ coveredArea: 80, totalArea: 100.5 }),
    potenteFields({ m2cubiertos: 80, m2totales: 100.5 }),
    catalogFields({ roofed_surface: 80, total_surface: 100.5 }),
    publicJsonFields({ covered: 80, total: 100.5 }, { jsonFields: { areaM2: "covered", totalAreaM2: "total" } }),
    mardelCatalogFields({ tipo_inmueble: "Departamento", dpto_sup_cubierta: 80, dpto_sup_total: 100.5 })
  ]) assert.equal(listing(fields).totalAreaM2, 100.5);
  assert.equal(listing(catalogFields({ surface: 200 })).totalAreaM2, null);
});

test("minimum area uses the greatest covered or total area, including an exact match", () => {
  assert.equal(matchesMinimumArea({ metrosTotales: 100.5 }, 100.5), true);
  assert.equal(matchesMinimumArea({ metrosTotales: 100.4 }, 100.5), false);
  assert.equal(matchesMinimumArea({ metros: 200, superficieTipo: "cubierta" }, 200), true);
  assert.equal(matchesMinimumArea({ metros: 200, superficieTipo: "cubierta", metrosTotales: 140 }, 180), true);
  assert.equal(matchesMinimumArea({ metros: 140, superficieTipo: "cubierta", metrosTotales: 200 }, 180), true);
  assert.equal(matchesMinimumArea({ metros: 200, superficieTipo: "total", metrosTotales: 0 }, 200), true);
  assert.equal(matchesMinimumArea({ tipo: "Terreno", metros: 600, superficieTipo: "terreno" }, 600), true);
  assert.equal(matchesMinimumArea({ tipo: "Lote", metros: 600, superficieTipo: "terreno" }, 601), false);
  assert.equal(matchesMinimumArea({ tipo: "Casa", metros: 600, superficieTipo: "terreno" }, 500), false);
  for (const item of [{}, { metrosTotales: null }, { metrosTotales: 0 }, { metrosTotales: "invalid" }, { metros: 200, superficieTipo: "terreno" }, { metros: 200 }]) {
    assert.equal(matchesMinimumArea(item, 1), false);
    assert.equal(matchesMinimumArea(item, ""), true);
    assert.equal(matchesMinimumArea(item, 0), true);
  }
  assert.equal(totalAreaFor({ metros: 100, superficieTipo: "total" }), 100);
  assert.equal(totalAreaFor({ metros: 100, superficieTipo: "cubierta" }), null);
});

test("Robles uses the eligible property's full detail to fill missing total and covered surfaces", async () => {
  const property = {
    id: 47, slug: "casa-en-venta", address: "Paunero 3900", publication_title: "Casa en venta",
    property_type: { name: "Casa" }, operations: [{ type: "Venta", currency: "USD", price: 680000 }],
    location: { name: "Los Troncos", full_location: "Argentina | Costa Atlántica | Mar del Plata | Los Troncos" },
    surface: "918.00"
  };
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.url);
    if (req.url === "/catalogo") {
      res.end(JSON.stringify({ data: [property, {
        ...property, id: 48, slug: "fuera-del-presupuesto",
        operations: [{ type: "Venta", currency: "USD", price: 750000 }]
      }] }));
      return;
    }
    const detail = { ...property, total_surface: "577.00", roofed_surface: "540.00" };
    const data = JSON.stringify({ props: { property: detail } }).replaceAll('"', "&quot;");
    res.end(`<div id="app" data-page="${data}"></div>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const [row] = await crawlSources({
      request: { delayMs: 1 },
      filters: { operation: "Venta", price: { max: 700000, currency: "USD" } },
      sources: [{ name: "Robles", format: "roblesCatalog", startUrls: [base + "/catalogo"] }]
    });
    assert.deepEqual(seen, ["/catalogo", "/propiedades/casa-en-venta"]);
    assert.equal(row.areaKind, "cubierta");
    assert.equal(row.areaM2, 540);
    assert.equal(row.totalAreaM2, 577);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test("incremental refreshes and legacy snapshot deployments retain the total column", () => {
  const base = { inmobiliaria: "Example", link: "https://example.com/p/123", metros: 80, superficieTipo: "cubierta", fechaExtraccion: "2026-10-24" };
  const saved = { listings: [{ ...base, metrosTotales: 100.5 }] };
  assert.equal(importListings(saved)[0].totalAreaM2, 100.5);
  assert.equal(mergeSnapshots(saved, { listings: [base] })[0].totalAreaM2, 100.5);
  assert.equal(mergeSnapshots(saved, { listings: [{ ...base, metrosTotales: null }] })[0].totalAreaM2, null);
});
