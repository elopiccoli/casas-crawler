import { listingPropertyType, neighborhoodFor, normalizeField, operationFor } from "./property-fields.js";

export function matchesCatalogScope(item, { operation, neighborhoods, price, propertyTypes } = {}) {
  if (!matchesPrice(item, price)) return false;
  if (propertyTypes?.length) {
    const type = normalizeField(listingPropertyType(item));
    if (!type || !propertyTypes.some(name => normalizeField(name) === type)) return false;
  }

  const requested = normalizeField(operation);
  if (requested && requested !== "todos") {
    const actual = normalizeField(operationFor(item));
    if (actual !== requested && !(actual === "venta / alquiler" && requested === "alquiler")) return false;
  }

  if (!neighborhoods?.length) return true;
  const actual = normalizeField(neighborhoodFor(item));
  return Boolean(actual) && neighborhoods.some(name => normalizeField(neighborhoodFor({ neighborhood: name })) === actual);
}

function matchesPrice(item, filter) {
  if (!filter) return true;
  const amount = item.priceAmount ?? item.precio;
  const currency = normalizeCurrency(item.currency ?? item.moneda);
  const numericAmount = Number(amount);
  if (filter.requireKnown && (!Number.isFinite(numericAmount) || numericAmount <= 0 || !currency)) return false;
  if (filter.currency && currency && currency !== normalizeCurrency(filter.currency)) return false;
  if (amount == null) return true;
  if (filter.min != null && numericAmount < Number(filter.min)) return false;
  if (filter.max != null && numericAmount > Number(filter.max)) return false;
  return true;
}

function normalizeCurrency(value) {
  return String(value ?? "").trim().toUpperCase().replace(/^(?:US\$|U\$S|U\$D)$/, "USD");
}

export function totalAreaFor(item) {
  return positiveArea(item.metrosTotales)
    ?? (normalizeField(item.superficieTipo) === "total" ? positiveArea(item.metros) : null);
}

export function matchesMinimumArea(item, minimum) {
  const limit = Number(minimum);
  if (!Number.isFinite(limit) || limit <= 0) return true;
  const kind = normalizeField(item.superficieTipo);
  const landArea = kind === "terreno" && ["Terreno", "Lote"].includes(listingPropertyType(item));
  const measured = landArea || ["cubierta", "total"].includes(kind) ? positiveArea(item.metros) : null;
  return Math.max(measured ?? 0, totalAreaFor(item) ?? 0) >= limit;
}

function positiveArea(value) {
  const area = Number(value);
  return Number.isFinite(area) && area > 0 ? area : null;
}

export function neighborhoodOptions(listings) {
  const names = new Map();
  for (const item of listings) {
    const name = String(item.barrio || "").trim();
    if (name && !names.has(normalizeField(name))) names.set(normalizeField(name), name);
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b, "es"));
}

export function matchesNeighborhoods(item, selected) {
  const value = normalizeField(item.barrio) || "unknown";
  return !selected.length || selected.some(name => normalizeField(name) === value);
}

export function matchesParking(item, selected) {
  return !selected || normalizeField(item.cochera || "No informado") === normalizeField(selected);
}

export function matchesPropertyType(item, selected) {
  return !selected || listingPropertyType(item) === selected;
}
