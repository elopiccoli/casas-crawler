import assert from "node:assert/strict";
import test from "node:test";
import { sourceForUrlRequest } from "../src/url-requests.js";

const agency = {
  name: "Conocida", website: "https://www.example.com/",
  format: "roblesCatalog", startUrls: ["https://www.example.com/propiedades/catalogo"]
};
const config = { sources: [agency, { name: "Deshabilitada", website: "https://disabled.example", enabled: false }] };

test("public requests run only trusted agency sources and canonical property paths", () => {
  const source = sourceForUrlRequest(config, { tipo: "inmobiliaria", url: "https://example.com/cualquier-ruta" });
  assert.equal(source, agency);
  const property = sourceForUrlRequest(config, { tipo: "publicacion", url: "https://example.com/p/47-casa?utm_source=test#foto" });
  assert.deepEqual(property.detailUrls, ["https://www.example.com/p/47-casa"]);
  assert.deepEqual(property.startUrls, []);
  assert.equal(property.format, undefined);
  assert.equal(property.request.rejectRedirects, true);
});

test("unregistered domains, administrative paths, and invalid URLs remain unprocessed", () => {
  for (const url of [
    "https://new.example/propiedades/casa",
    "https://www.example.com.new.example/p/123",
    "https://disabled.example/p/123",
    "https://example.com:8443/p/123",
    "https://example.com/wp-admin",
    "https://example.com/propiedades/%2fadmin",
    "https://example.com/propiedades/%255c",
    "https://user:password@example.com/p/123",
    "http://example.com/p/123"
  ]) {
    assert.equal(sourceForUrlRequest(config, { tipo: "publicacion", url }), null, url);
  }
});
