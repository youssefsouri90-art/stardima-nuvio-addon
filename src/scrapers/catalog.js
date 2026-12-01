const { BASE, PREFIX, UA_HEADERS } = require("../config");
const { absUrl, stripTags } = require("../utils/html");

function extractCardPoster(htmlChunk, itemUrl) {
  const pos = htmlChunk.indexOf(itemUrl);
  if (pos === -1) return "";
  const windowHtml = htmlChunk.slice(Math.max(0, pos - 900), pos + 300);
  const imgMatch = /<img[^>]+src=["']([^"']+)["']/i.exec(windowHtml);
  if (!imgMatch || !imgMatch[1]) return "";
  if (/placehold\.co|logo\.png/i.test(imgMatch[1])) return "";
  return absUrl(imgMatch[1]);
}

function extractCardTitle(htmlChunk, itemUrl, fallbackId) {
  const pos = htmlChunk.indexOf(itemUrl);
  if (pos !== -1) {
    const windowHtml = htmlChunk.slice(pos, pos + 1200);
    const h3Match = /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(windowHtml);
    if (h3Match) {
      const t = stripTags(h3Match[1]);
      if (t) return t;
    }
  }
  return fallbackId;
}

async function getCatalog(type, search = "", skip = 0) {
  const isMovie = type === "movie";
  const pageUrl = isMovie ? `${BASE}/aflam` : `${BASE}/mosalsalat`;

  const res = await fetch(pageUrl, { headers: UA_HEADERS });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} on ${pageUrl}`);
  }
  const html = await res.text();

  const pattern = isMovie
    ? /https?:\/\/www\.stardima\.com\/movie\/([a-zA-Z0-9_-]+)/gi
    : /https?:\/\/www\.stardima\.com\/tvshow\/([a-zA-Z0-9_-]+)/gi;

  const seen = new Set();
  const list = [];
  let m;

  while ((m = pattern.exec(html))) {
    const fullUrl = m[0];
    const slugId = m[1];
    if (seen.has(slugId)) continue;
    seen.add(slugId);

    const name = extractCardTitle(html, fullUrl, slugId);
    const poster = extractCardPoster(html, fullUrl);

    if (search && !name.toLowerCase().includes(search.toLowerCase())) {
      continue;
    }

    list.push({
      id: `${PREFIX}${isMovie ? "movie" : "tvshow"}:${slugId}`,
      type: isMovie ? "movie" : "series",
      name,
      poster: poster || undefined,
      background: poster || undefined
    });
  }

  return list.slice(skip, skip + 20);
}

module.exports = { getCatalog };
