import * as cheerio from "cheerio";
import { absolutizeUrl, matchesFilters, normalizeText, sleep, uniqueBy } from "./utils.js";
import { extractPropertyFields, catalogFields, embeddedCatalogProperty } from "./property-extraction.js";
import { finalizeListing } from "./listing.js";
import { parseOperation, urlPath } from "../web/property-fields.js";
import { matchesCatalogScope } from "../web/listing-filters.js";
import { mardelCatalogFields, mardelPropertyUrl } from "./mardel-catalog.js";
import { crawlAdinco } from "./adinco.js";
import { jsonValue, publicJsonFields, publicJsonUrl } from "./public-json.js";
import { crawlPotente } from "./potente.js";
import { firstImage, imageFromElements, imageFromPropertyHtml } from "./property-images.js";

export async function crawlSources(config, options = {}) {
  const requestConfig = config.request || {};
  const filters = options.deferPriceFilter ? { ...config.filters, price: undefined } : config.filters || {};
  const logger = options.logger || null;
  const listings = [];

  for (const source of config.sources || []) {
    if (source.enabled === false) continue;

    logger?.(`Revisando ${source.name}...`);
    try {
      const sourceListings = (await crawlSource(source, {...requestConfig,...source.request}, filters, logger))
        .filter(listing => matchesCatalogScope(listing, filters));
      logger?.(`  ${source.name}: ${sourceListings.length} publicaciones`);
      listings.push(...sourceListings);
    } catch (error) {
      logger?.(`  ${source.name}: error (${error.message})`);
    }
  }

  return uniqueBy(listings, (listing) => `${listing.url}|${listing.operation}`);
}

async function crawlSource(source, requestConfig, globalFilters, logger) {
  if (source.format === "potenteCatalog") return crawlPotente(source,requestConfig,globalFilters);
  if (source.format === "tokkoPublicCatalog") {
    const listings = [];
    const pageSize = 1000;
    for (let page = 0; page < (source.pagination?.maxPages || 10); page++) {
      const url = new URL(source.catalogUrl);
      url.searchParams.set("limit", String(pageSize));
      url.searchParams.set("offset", String(page * pageSize));
      const payload = await fetchJson(url.href, requestConfig, source.catalogRequest);
      if (!Array.isArray(payload.objects)) throw new Error("El catálogo público no devolvió propiedades válidas");
      for (const item of payload.objects) {
        if (!item.id || !item.publication_title || !item.type?.name) continue;
        for (const operation of item.operations || []) {
          const fields = catalogFields({ ...item, property_type: item.type, garage_amount: item.parking_lot_amount,
            operations: [{ type: operation.operation_type, ...operation.prices?.[0] }] });
          const propertyUrl = publicJsonUrl(item, source);
          if (!propertyUrl) continue;
          const listing = finalizeListing(source.name, propertyUrl, fields);
          if (matchesFilters(listing, mergeFilters(globalFilters, source.filters || {}))) listings.push(listing);
        }
      }
      if (payload.objects.length < pageSize || (page + 1) * pageSize >= Number(payload.meta?.total_count)) break;
      await sleep(requestConfig.delayMs || 1000);
    }
    return listings;
  }
  if (source.format === "publicJsonCatalog") {
    const payload = await fetchJson(source.catalogUrl, requestConfig);
    const items = source.itemsPath ? jsonValue(payload, source.itemsPath) : payload;
    if (!Array.isArray(items)) throw new Error("El catálogo público no devolvió una lista de propiedades");
    return items.flatMap(item => {
      const url=publicJsonUrl(item,source);
      if(!url) return [];
      const fields=publicJsonFields(item,source);
      if(!fields.title || !fields.propertyType) return [];
      const listing=finalizeListing(source.name,url,fields);
      return matchesFilters(listing,mergeFilters(globalFilters,source.filters || {})) ? [listing] : [];
    });
  }
  if (source.format === "adincoCatalog") return crawlAdinco(source, requestConfig, globalFilters, logger);
  if (source.format === "mardelCatalog") return crawlMardelCatalog(source, requestConfig, globalFilters, logger);
  if (source.format === "roblesCatalog") {
    return crawlRoblesCatalog(source, requestConfig, globalFilters, logger);
  }

  const visitedPages = new Set();
  const detailUrls = new Map();
  const listings = [];
  const saleOnly = parseOperation(globalFilters.operation) === "Venta";
  for (const url of source.detailUrls || []) {
    const requestedOperation = catalogOperation(url, source);
    if (saleOnly && requestedOperation.startsWith("Alquiler")) continue;
    detailUrls.set(`${url}|${requestedOperation}`, { url, requestedOperation });
  }

  const startUrls = [...(source.startUrls || [])];
  for (const startUrl of startUrls) {
    const start = new URL(startUrl);
    const requestedOperation = catalogOperation(startUrl, source);
    if (saleOnly && requestedOperation.startsWith("Alquiler")) continue;
    let pageUrl = startUrl;
    let pageCount = 0;
    const maxPages = source.pagination?.maxPages || 1;
    let nextPageNumber = source.pagination?.firstPage || 2;

    while (pageUrl && !visitedPages.has(pageUrl) && pageCount < maxPages) {
      if (saleOnly && catalogOperation(pageUrl, source).startsWith("Alquiler")) break;
      visitedPages.add(pageUrl);
      pageCount += 1;

      let html;
      try {
        html = await fetchHtml(pageUrl, requestConfig, source.listingRequest);
      } catch (error) {
        logger?.(`  ${source.name}: listado ${pageUrl}: ${error.message}`);
        break;
      }
      const $ = cheerio.load(html);
      if (source.discoverCatalogs && start.pathname === "/" && pageCount === 1) {
        const catalogs = discoverCatalogLinks($, pageUrl, saleOnly);
        if (catalogs.length) logger?.(`  ${source.name}: se consultarán ${catalogs.length} listados enlazados desde la portada.`);
        for (const catalogUrl of catalogs) {
          if (!startUrls.includes(catalogUrl)) startUrls.push(catalogUrl);
        }
      }

      let discovered = 0;
      for (const cardListing of extractListingsFromPage($, pageUrl, source)) {
        if (saleOnly && catalogOperation(cardListing.url, source).startsWith("Alquiler")) continue;
        const key = `${cardListing.url}|${requestedOperation}`;
        if (!detailUrls.has(key)) {
          detailUrls.set(key, { ...cardListing, requestedOperation });
          discovered++;
        }
      }
      if (!discovered) break;

      const nextHref = source.pagination?.nextSelector
        ? $(source.pagination.nextSelector).first().attr("href")
        : "";
      pageUrl = nextHref
        ? absolutizeUrl(nextHref, pageUrl)
        : buildQueryPageUrl(startUrl, source.pagination, nextPageNumber);
      nextPageNumber += source.pagination?.step || 1;

      if (pageUrl) await sleep(requestConfig.delayMs || 1000);
    }
  }

  logger?.(`  ${source.name}: ${detailUrls.size} fichas por revisar`);
  const filters = mergeFilters(globalFilters, source.filters || {});
  let checked = 0;
  for (const cardListing of detailUrls.values()) {
    const { url, requestedOperation } = cardListing;
    if (source.prefilterCards && !(source.detailUrls || []).includes(url)
      && !matchesFilters(finalizeListing(source.name, url, cardListing), { ...filters, operation: undefined })) continue;
    const detailListing = await crawlDetail(url, source, requestConfig, requestedOperation).catch((error) => {
      logger?.(`  ${source.name}: ficha ${url}: ${error.message}`);
      return { error: error.message };
    });
    if (/HTTP 429\b/.test(detailListing.error || '')) {
      logger?.(`  ${source.name}: límite temporal de consultas; se detiene esta fuente y se conservan ${listings.length} publicaciones obtenidas.`);
      break;
    }
    if (source.profilePath && detailListing.error) continue;

    const listing = finalizeListing(source.name, url, {
      ...cardListing,
      ...emptyToFallback(detailListing, cardListing),
      ...(source.includeCover === false ? { imageUrl: null } : {})
    });

    if ((source.detailUrls || []).includes(url) || matchesFilters(listing, filters)) {
      listings.push(listing);
    }

    await sleep(requestConfig.delayMs || 1000);
    checked += 1;
    if (checked % 25 === 0) logger?.(`  ${source.name}: ${checked}/${detailUrls.size} fichas revisadas`);
  }

  return listings;
}

async function crawlMardelCatalog(source, requestConfig, globalFilters, logger) {
  const listings = [], seen = new Set();
  const filters = mergeFilters(globalFilters, source.filters || {});
  const pageSize = 50;
  for (let page = 1; page <= (source.pagination?.maxPages || 80); page++) {
    const url = new URL(source.catalogUrl);
    url.searchParams.set("page", String(page));
    url.searchParams.set("items_x_page", String(pageSize));
    let payload;
    try { payload = await fetchJson(url.href, requestConfig); }
    catch (error) { logger?.(`  ${source.name}: listado ${url.href}: ${error.message}`); break; }
    if (!payload.success || !Array.isArray(payload.inmuebles)) throw new Error("El catálogo público no devolvió inmuebles válidos");
    let added = 0;
    for (const item of payload.inmuebles) {
      if (!item.id || seen.has(item.id)) continue;
      seen.add(item.id); added++;
      const listing = finalizeListing(source.name, mardelPropertyUrl(source, item), mardelCatalogFields(item));
      if (matchesFilters(listing, filters)) listings.push(listing);
    }
    logger?.(`  ${source.name}: página ${page}, ${seen.size}/${payload.total} fichas revisadas`);
    if (!added || payload.inmuebles.length < pageSize || seen.size >= Number(payload.total)) break;
    await sleep(requestConfig.delayMs || 1000);
  }
  return listings;
}

async function crawlRoblesCatalog(source, requestConfig, globalFilters, logger) {
  const listings = [];
  const filters = mergeFilters(globalFilters, source.filters || {});
  let detailsAvailable = true;

  for (const startUrl of source.startUrls || []) {
    const catalog = await fetchJson(startUrl, requestConfig);
    const items = Array.isArray(catalog?.data) ? catalog.data : [];

    for (const item of items) {
      if (!item.id || !item.slug) continue;
      const url = absolutizeUrl(`/propiedades/${item.slug}`, source.siteUrl || startUrl);
      const fields = catalogFields(item);
      const listing = finalizeListing(source.name, url, fields);
      if (!matchesFilters(listing, filters)) continue;
      const hasLandArea = ["Terreno", "Lote"].includes(listing.propertyType) && (listing.areaM2 || listing.totalAreaM2);
      if (hasLandArea || (listing.totalAreaM2 && listing.areaKind === "cubierta")) {
        listings.push(listing);
        continue;
      }
      if (!detailsAvailable) {
        if (!listing.totalAreaM2) listing.totalAreaM2 = undefined;
        listings.push(listing);
        continue;
      }

      try {
        const html = await fetchHtml(url, requestConfig);
        const detail = embeddedCatalogProperty(cheerio.load(html));
        if (String(detail?.id) !== String(item.id)) throw new Error("La ficha no corresponde al inmueble solicitado");
        const detailFields = catalogFields(detail);
        for (const key of ["areaRaw", "totalAreaRaw"]) {
          if (!detailFields[key]) continue;
          fields[key] = detailFields[key];
          fields.evidence[key] = { ...detailFields.evidence[key], selector: `Ficha Robles: ${key}` };
        }
        listings.push(finalizeListing(source.name, url, fields));
      } catch (error) {
        logger?.(`  ${source.name}: ficha ${url}: ${error.message}`);
        if (/HTTP 429\b/.test(error.message)) detailsAvailable = false;
        if (!listing.totalAreaM2) listing.totalAreaM2 = undefined;
        listings.push(listing);
      }
      await sleep(requestConfig.delayMs || 1000);
    }
  }

  return uniqueBy(listings, (listing) => listing.url);
}

function catalogOperation(value, source) {
  const url = new URL(value);
  const params = url.searchParams;
  const configured = source.operationQueryValues?.[params.get(source.operationQueryParam)];
  if (configured) return configured;
  const operation = params.get("operacion") || params.get("tipo_operacion") || params.get("op");
  if (operation?.toLowerCase() === "temporario") return "Alquiler temporario";
  if (params.get("purpose") === "temporary_rental" || params.get("for_temporary_rent") === "1") return "Alquiler temporario";
  const businessType = params.get("business_type[0]");
  if (params.get("purpose") === "rent" || businessType === "for_rent" || params.get("for_rent") === "1") return "Alquiler";
  if (params.get("purpose") === "sale" || businessType === "for_sale" || params.get("for_sale") === "1") return "Venta";
  if (/\/(?:24meses|rental)(?:\/|$)/i.test(url.pathname)) return "Alquiler";
  if (/\/sale\/?$/i.test(url.pathname)) return "Venta";
  return parseOperation(operation || urlPath(value));
}

export function discoverCatalogLinks($, pageUrl, saleOnly = false) {
  const domain = new URL(pageUrl).hostname.replace(/^www\./, "");
  const urls = [];
  for (const element of $("a[href]").toArray()) {
    const href = absolutizeUrl($(element).attr("href"), pageUrl);
    if (!href) continue;
    const url = new URL(href);
    if (!/^https?:$/.test(url.protocol) || url.hostname.replace(/^www\./, "") !== domain) continue;
    if (!/^\/(?:Venta|Alquiler(?:-temporario)?|Propiedades)\/?$/i.test(url.pathname)) continue;
    if (saleOnly && parseOperation(urlPath(url.href)).startsWith("Alquiler")) continue;
    url.hash = "";
    urls.push(url.href);
  }
  const operations = urls.filter(url => !/^\/Propiedades\/?$/i.test(new URL(url).pathname));
  return [...new Set(operations.length ? operations : urls)];
}

export function extractListingsFromPage($, pageUrl, source) {
  const listings = [];
  const publicationRegex = source.publicationUrlRegex ? new RegExp(source.publicationUrlRegex, "i") : null;
  const cards = source.listingSelector ? $(source.listingSelector).toArray() : $("a[href]").toArray();
  const baseUrl = absolutizeUrl($("base[href]").first().attr("href"), pageUrl) || pageUrl;

  for (const card of cards) {
    const scope = $(card);
    const linkElement = source.linkSelector ? (scope.is(source.linkSelector) ? scope : scope.find(source.linkSelector).first()) : scope;
    const url = absolutizeUrl(linkElement.attr("href"), baseUrl);

    if (!url) continue;
    if (new URL(url).hostname.replace(/^www\./, "") !== new URL(baseUrl).hostname.replace(/^www\./, "")) continue;
    if (publicationRegex && !publicationRegex.test(url)) continue;

    listings.push({
      url,
      imageUrl: imageFromElements(scope.find("img").not(".prop-data2 img"), baseUrl),
      ...extractPropertyFields(cheerio.load($.html(card)), { detailFields: source.fields || {} })
    });
  }

  return uniqueBy(listings, (listing) => listing.url);
}

async function crawlDetail(url, source, requestConfig, requestedOperation) {
  if (!source.detailFields) return {};

  const html = await fetchHtml(url, requestConfig);
  return extractDetailListing(html, source, url, requestedOperation);
}

export function extractDetailListing(html, source, url = "", requestedOperation = "") {
  const $ = cheerio.load(html);
  if (source.profilePath && !$("a[href]").toArray().some(link => $(link).attr("href") === source.profilePath)) {
    throw new Error("La publicación no identifica el perfil público de la inmobiliaria");
  }
  const jsonLdListing = extractJsonLdListing($, url);
  // Some catalog templates retain the property's location breadcrumb in an
  // HTML comment beside its own heading, rather than in a visible element.
  let commentedLocation;
  if (source.locationCommentSelector) {
    for (const comment of $(source.locationCommentSelector).contents().toArray().filter(node=>node.type==='comment')) {
      const parts=normalizeText(cheerio.load(comment.data).text()).split('|').map(value=>value.trim());
      if(parts.length===3 && parts.every(Boolean)) { commentedLocation=parts;break; }
    }
  }
  $("script, style, noscript, template").remove();
  // These are other properties, never fallback values for the current one.
  $(".item-listing-wrap, .similar-properties, .related-properties, .prop-similar").remove();

  const result = extractPropertyFields($, source, url, requestedOperation);
  result.imageUrl ||= imageFromPropertyHtml($, url) || jsonLdListing.imageUrl;
  if(commentedLocation){
    result.city=commentedLocation[1];result.neighborhood=commentedLocation[2];
    for(const field of ['city','neighborhood'])result.evidence[field]={selector:`property location comment: ${source.locationCommentSelector}`,value:result[field]};
  }
  for (const field of ["address", "city", "areaRaw", "priceRaw", "propertyType", "operation", "title", "roomsRaw"]) {
    if (field === "roomsRaw" && source.skipJsonLdRooms) continue;
    if (!result[field] && jsonLdListing[field] && !(field === "priceRaw" && (result.priceAmbiguous || result.priceWithheld))) {
      result[field] = jsonLdListing[field];
      result.evidence[field] = { selector: "JSON-LD", value: result[field] };
    }
  }
  return result;
}

async function fetchHtml(url, requestConfig, listingRequest) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestConfig.timeoutMs || 20000);

  try {
    const response = await fetch(url, {
      ...(listingRequest?.method === "POST" ? {
        method: "POST",
        body: new URLSearchParams({ ...listingRequest.form, ...Object.fromEntries(new URL(url).searchParams) })
      } : {}),
      redirect: requestConfig.rejectRedirects ? "error" : "follow",
      signal: controller.signal,
      headers: {
        "user-agent": requestConfig.userAgent || "Mozilla/5.0 (compatible; CasasCrawler/0.1)",
        "accept": "text/html,application/xhtml+xml"
      }
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} al descargar ${url}`);
    }

    if (listingRequest?.responseHtmlField) {
      const payload = await response.json();
      const html = payload[listingRequest.responseHtmlField];
      if (typeof html !== "string") throw new Error("El listado JSON no contiene HTML");
      return html;
    }
    return await response.text();
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchJson(url, requestConfig, catalogRequest) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestConfig.timeoutMs || 20000);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      method: catalogRequest?.method || "GET",
      ...(catalogRequest?.method === "POST" ? { body: JSON.stringify(catalogRequest.body || {}) } : {}),
      headers: {
        "user-agent": requestConfig.userAgent || "Mozilla/5.0 (compatible; CasasCrawler/0.1)",
        "accept": "application/json,text/plain,*/*",
        ...(catalogRequest?.method === "POST" ? { "content-type": "application/json" } : {})
      }
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} al descargar ${url}`);
    }

    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

function buildQueryPageUrl(startUrl, pagination, pageNumber) {
  if (!pagination?.pageParam) return "";

  const url = new URL(startUrl);
  for (const [key, value] of Object.entries(pagination.params || {})) {
    url.searchParams.set(key, value);
  }
  url.searchParams.set(pagination.pageParam, String(pageNumber));
  if (pagination.offsetParam && Number(pagination.pageSize) > 0) {
    const initialPage = (pagination.firstPage || 2) - 1;
    url.searchParams.set(pagination.offsetParam, String((pageNumber - initialPage) * Number(pagination.pageSize)));
  }
  return url.toString();
}

function extractJsonLdListing($, pageUrl = "") {
  for (const element of $("script[type='application/ld+json']").toArray()) {
    const text = $(element).contents().text();
    const parsed = safeJsonParse(text);
    const nodes = Array.isArray(parsed) ? parsed : [parsed];

    for (const node of flattenJsonLd(nodes)) {
      const type = Array.isArray(node?.["@type"]) ? node["@type"].join(" ") : node?.["@type"];
      if (!/Offer|Product|Residence|Apartment|House|RealEstateListing/i.test(type || "")) continue;
      if (pageUrl && node.url) {
        const candidateUrl = absolutizeUrl(node.url, pageUrl).split("#")[0].replace(/\/$/, "");
        if (candidateUrl !== pageUrl.split("#")[0].replace(/\/$/, "")) continue;
      }

      const offer = node.offers || node.offer || {};
      const images = Array.isArray(node.image) ? node.image : [node.image];
      const subject = /RealEstateListing/i.test(type) && /House|Apartment|Residence/i.test(node.about?.["@type"] || "")
        ? node.about : node;
      const address = typeof subject.address === "string"
        ? subject.address
        : [subject.address?.streetAddress, subject.address?.addressLocality].filter(Boolean).join(", ");
      const businessFunction = offer.businessFunction || "";

      return {
        imageUrl: firstImage(images.flatMap(value => typeof value === "string" ? [value] : [value?.contentUrl, value?.url]), pageUrl),
        roomsRaw: subject.numberOfRooms?.value ?? subject.numberOfRooms ?? "",
        address: normalizeText(address),
        city: normalizeText(subject.address?.addressLocality),
        areaRaw: subject.floorSize?.value
          ? (!subject.floorSize.unitCode || /^(MTK|M2|m²)$/i.test(subject.floorSize.unitCode) ? `${subject.floorSize.value} m2` : "")
          : normalizeText(subject.floorSize || subject.area || ""),
        priceRaw: normalizeText([offer.priceCurrency || node.priceCurrency, offer.price || node.price].filter(Boolean).join(" ")),
        title: normalizeText(node.name),
        operation: /(?:^|\/)Sell$/i.test(businessFunction) ? "Venta" : /(?:^|\/)LeaseOut$/i.test(businessFunction) ? "Alquiler" : "",
        propertyType: subject !== node ? normalizeText(subject.name)
          : /Apartment/i.test(type) ? "Departamento" : /House/i.test(type) ? "Casa" : ""
      };
    }
  }

  return {};
}

function flattenJsonLd(nodes) {
  const result = [];

  for (const node of nodes.filter(Boolean)) {
    result.push(node);
    if (Array.isArray(node["@graph"])) result.push(...flattenJsonLd(node["@graph"]));
  }

  return result;
}

function safeJsonParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function emptyToFallback(primary, fallback) {
  const result = {};

  for (const key of ["address", "areaRaw", "totalAreaRaw", "roomsRaw", "parkingRaw", "priceRaw", "propertyType", "title", "summary", "rawText", "operation", "neighborhood", "city", "imageUrl", "priceAmbiguous", "priceWithheld", "error"]) {
    result[key] = primary?.[key] || fallback?.[key] || "";
  }
  result.evidence = { ...fallback?.evidence, ...primary?.evidence };
  if (primary?.priceAmbiguous || primary?.priceWithheld) result.priceRaw = "";

  return result;
}

function mergeFilters(globalFilters, sourceFilters) {
  return {
    ...globalFilters,
    ...sourceFilters,
    price: {
      ...(globalFilters.price || {}),
      ...(sourceFilters.price || {})
    }
  };
}

