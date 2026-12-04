import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, unlink, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import ExcelJS from "exceljs";
import { finalizeListing } from "../src/listing.js";
import { writeListingsJson } from "../src/json.js";
import { writeListingsWorkbook } from "../src/excel.js";
import { extractDetailListing } from "../src/crawler.js";
import { importListings, mergeListings } from "../src/incremental.js";

test("JSON and Excel export the same normalized fields without re-reading page prose", async () => {
  const directory = await mkdtemp(join(tmpdir(), "casas-export-test-"));
  const json = join(directory, "listings.json");
  const excel = join(directory, "listings.xlsx");
  try {
    const url = "https://agency.com/casa-venta-los-troncos";
    const extracted = extractDetailListing(`<meta property="og:image" content="javascript:alert(1)">
      <meta property="og:image" content="/fotos/casa.jpg">
      <div class="related-properties"><img class="slider-thumb" src="/fotos/otra-propiedad.jpg"></div>`, {}, url);
    const listing = finalizeListing("Example", url, {
      ...extracted,
      address: "Rawson 842", operation: "Venta", neighborhood: "Los Troncos", propertyType: "Casa",
      priceRaw: "US$129,000", areaRaw: "Cubierta: 115.7 m²", totalAreaRaw: "Total: 150.5 m²", roomsRaw: "Ambientes: 4", parkingRaw: "Cochera: 1", summary: "Cerca de Guemes, ideal alquiler", rawText: "Venta Alquiler Playa Grande"
    });
    await writeListingsJson([listing], json);
    await writeListingsWorkbook([listing], excel);
    const item = JSON.parse(await readFile(json, "utf8")).listings[0];
    assert.equal(item.operacion, "Venta");
    assert.equal(item.barrio, "Los Troncos");
    assert.equal(item.precio, 129000);
    assert.equal(item.metros, 115.7);
    assert.equal(item.metrosTotales, 150.5);
    assert.equal(item.ambientes, 4);
    assert.equal(item.cochera, "Sí");
    assert.equal(item.fotoPortada, "https://agency.com/fotos/casa.jpg");
    const [restored] = importListings({ listings: [item] });
    assert.equal(restored.imageUrl, item.fotoPortada);
    const { fotoPortada, ...legacyItem } = item;
    const [legacy] = importListings({ listings: [legacyItem] });
    assert.equal(mergeListings([restored], [legacy])[0].imageUrl, fotoPortada);
    assert.equal(mergeListings([restored], [{ ...legacy, imageUrl: null }])[0].imageUrl, null);
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(excel);
    const sheet = book.worksheets[0];
    const headers = sheet.getRow(1).values;
    assert.equal(sheet.getRow(2).getCell(headers.indexOf("metros_totales")).value, item.metrosTotales);
    for (const name of ["operacion", "barrio", "precio", "moneda", "metros", "ambientes", "cochera", "tipo", "direccion"]) {
      assert.equal(sheet.getRow(2).getCell(headers.indexOf(name)).value, item[name]);
    }
  } finally {
    await unlink(json).catch(() => {});
    await unlink(excel).catch(() => {});
    await rmdir(directory);
  }
});
