import { listingImageUrl } from "../web/property-fields.js";

export function firstImage(candidates, baseUrl) {
  for (const value of candidates) {
    const url = listingImageUrl(value, baseUrl);
    if (url) return url;
  }
  return "";
}

export function imageFromElements(elements, baseUrl) {
  const candidates = elements.toArray().flatMap(({ attribs }) => [
    attribs["data-src"],
    attribs["data-lazy-src"],
    attribs.src
  ]);
  return firstImage(candidates, baseUrl);
}

export function imageFromPropertyHtml($, pageUrl) {
  const baseUrl = listingImageUrl($("base[href]").first().attr("href"), pageUrl) || pageUrl;
  const metadata = [
    "meta[property='og:image:secure_url']",
    "meta[property='og:image']",
    "meta[property='og:image:url']",
    "meta[name='twitter:image']",
    "meta[itemprop='image']"
  ].flatMap(selector => $(selector).toArray().map(element => $(element).attr("content")));
  return firstImage(metadata, baseUrl)
    || imageFromElements($(".slider-thumb, .property-gallery img, .property-banner img, #property-gallery img, .fotorama img"), baseUrl);
}
