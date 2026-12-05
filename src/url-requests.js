const domain = url => url.hostname.replace(/^www\./, "");
const propertyPath = /^\/(?:p\/\d+(?:[-/]|$)|(?:propiedad(?:es)?|property|inmueble|ad)\/[^/]+|tokko\/\d+(?:\/|$))/i;

export function sourceForUrlRequest(config, request) {
  let input;
  try { input = new URL(request.url); } catch { return null; }
  if (input.protocol !== "https:" || input.port || input.username || input.password
    || input.href.length > 1024 || /%(?:25|2e|2f|5c)/i.test(input.pathname)) return null;

  for (const source of config.sources) {
    if (source.enabled === false) continue;
    const lookup = source.profilePath ? [source.website]
      : [source.website, source.siteUrl, ...(source.startUrls || []), ...(source.detailUrls || [])];
    const knownUrls = lookup
      .filter(Boolean).map(url => new URL(url));
    const known = knownUrls.find(url => url.protocol === "https:" && domain(url) === domain(input));
    if (!known) continue;
    if (request.tipo === "inmobiliaria") return source;
    if (request.tipo !== "publicacion") return null;
    const registered = (source.detailUrls || []).some(value => {
      const url = new URL(value);
      return domain(url) === domain(known) && url.pathname === input.pathname;
    });
    const adincoDetail = source.propertySlug && input.pathname.startsWith(`/${source.propertySlug}-`)
      && /^\d+\/?$/.test(input.pathname.slice(source.propertySlug.length + 2));
    if (!registered && !adincoDetail && !propertyPath.test(input.pathname)) return null;
    const canonical = new URL(input.pathname, known.origin);
    return {
      ...source,
      format: undefined,
      startUrls: [],
      detailUrls: [canonical.href],
      detailFields: source.detailFields || {},
      request: { ...source.request, rejectRedirects: true }
    };
  }
  return null;
}
