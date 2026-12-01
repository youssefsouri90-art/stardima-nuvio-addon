const __origFetch = typeof fetch === "function" ? fetch : globalThis.fetch;
async function __proxiedFetch(url, init = {}) {
  const proxyBase = String(process.env.FETCH_PROXY_URL || "").trim();
  const rawUrl = String(url);
  const baseHeaders = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept":
      "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "ar,en-US;q=0.9,en;q=0.8"
  };

  if (!proxyBase) {
    return __origFetch(rawUrl, {
      ...init,
      headers: { ...baseHeaders, ...(init && init.headers ? init.headers : {}) }
    });
  }

  const targetUrl = rawUrl.startsWith(proxyBase)
    ? (() => {
        try {
          const u = new URL(rawUrl);
          return u.searchParams.get("url") || rawUrl;
        } catch (_) {
          return rawUrl;
        }
      })()
    : rawUrl;

  const proxied = proxyBase.includes("{url}")
    ? proxyBase.replace("{url}", encodeURIComponent(targetUrl))
    : proxyBase.replace(/\/+$/, "") + "?url=" + encodeURIComponent(targetUrl);

  return __origFetch(proxied, {
    method: init && init.method ? init.method : "GET",
    headers: baseHeaders
  });
}

const { BASE, PREFIX, UA_HEADERS } = require("../config");
const { absUrl, stripTags, decodeHtmlEntities } = require("../utils/html");

const PAGE_SIZE = 20;

function extractCardBlock(htmlChunk, itemUrl) {
  const pos = htmlChunk.indexOf(itemUrl);
  if (pos === -1) return "";

  const beforeStart = Math.max(0, pos - 1600);
  const beforeSlice = htmlChunk.slice(beforeStart, pos);
  const relIdx = beforeSlice.lastIndexOf('class="relative');
  const start = relIdx !== -1 ? beforeStart + relIdx : beforeStart;
  const end = Math.min(htmlChunk.length, pos + 1800);

  return htmlChunk.slice(start, end);
}

function extractCardPoster(cardHtml) {
  if (!cardHtml) return "";

  const imgMatch = /<img\b[^>]*>/i.exec(cardHtml);
  if (!imgMatch) return "";

  const imgTag = imgMatch[0];
  const srcMatch =
    /(?:data-src|data-lazy-src|src)=["']([^"']+)["']/i.exec(imgTag);

  if (!srcMatch || !srcMatch[1]) return "";
  const rawSrc = decodeHtmlEntities(srcMatch[1].trim());
  if (!rawSrc || /placehold\.co|logo\.png|0\.gif/i.test(rawSrc)) return "";

  return absUrl(rawSrc);
}

function extractCardTitle(cardHtml, fallbackId) {
  if (cardHtml) {
    const h3Match = /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(cardHtml);
    if (h3Match) {
      const t = stripTags(decodeHtmlEntities(h3Match[1])).trim();
      if (t) return t;
    }
  }
  return fallbackId;
}

function extractCardDescription(cardHtml) {
  if (!cardHtml) return "";
  const pMatch = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(cardHtml);
  if (!pMatch) return "";
  return stripTags(decodeHtmlEntities(pMatch[1])).trim();
}

function parseItemsFromHtml(html, isMovie, seen) {
  const pattern = isMovie
    ? /(?:https?:\/\/(?:www\.)?stardima\.com)?\/movie\/([a-zA-Z0-9_-]+)/gi
    : /(?:https?:\/\/(?:www\.)?stardima\.com)?\/tvshow\/([a-zA-Z0-9_-]+)/gi;

  const items = [];
  let m;

  while ((m = pattern.exec(html))) {
    const matchedUrl = m[0];
    const slugId = m[1];
    if (seen.has(slugId)) continue;
    seen.add(slugId);

    const cardHtml = extractCardBlock(html, matchedUrl);
    const name = extractCardTitle(cardHtml, slugId);
    const poster = extractCardPoster(cardHtml);
    const description = extractCardDescription(cardHtml);

    const item = {
      id: `${PREFIX}${isMovie ? "movie" : "tvshow"}:${slugId}`,
      type: isMovie ? "movie" : "series",
      name
    };

    if (poster) {
      item.poster = poster;
      item.background = poster;
    }
    if (description) {
      item.description = description;
    }

    items.push(item);
  }

  return items;
}

function parseSearchJson(data, isMovie, seen) {
  if (!Array.isArray(data)) return [];
  const items = [];

  for (const entry of data) {
    if (!entry || !entry.url) continue;
    const urlStr = String(entry.url);
    const match = isMovie
      ? /\/movie\/([a-zA-Z0-9_-]+)/i.exec(urlStr)
      : /\/tvshow\/([a-zA-Z0-9_-]+)/i.exec(urlStr);

    if (!match) continue;
    const slugId = match[1];
    if (seen.has(slugId)) continue;
    seen.add(slugId);

    const name = stripTags(decodeHtmlEntities(String(entry.title || slugId))).trim();
    const poster = entry.image ? absUrl(decodeHtmlEntities(String(entry.image).trim())) : "";
    const metaParts = [entry.year, entry.quality].filter(Boolean).join(" • ");

    const item = {
      id: `${PREFIX}${isMovie ? "movie" : "tvshow"}:${slugId}`,
      type: isMovie ? "movie" : "series",
      name
    };

    if (poster && !/placehold\.co|logo\.png|0\.gif/i.test(poster)) {
      item.poster = poster;
      item.background = poster;
    }
    if (metaParts) {
      item.description = metaParts;
    }

    items.push(item);
  }

  return items;
}

function buildPageUrl(basePath, page, search) {
  const params = new URLSearchParams();
  if (search) {
    params.set("query", search);
  }
  if (page > 1) {
    params.set("page", String(page));
  }
  const qs = params.toString();
  return `${BASE}${basePath}${qs ? `?${qs}` : ""}`;
}

async function getCatalog(type, idOrExtra = {}, maybeExtra = {}) {
  const extraObj =
    idOrExtra && typeof idOrExtra === "object"
      ? idOrExtra
      : maybeExtra && typeof maybeExtra === "object"
      ? maybeExtra
      : {};

  const isMovie = type === "movie";
  const cleanSearch = String(extraObj.search || "").trim();
  const skip = Math.max(0, Number(extraObj.skip || 0) || 0);
  const basePath = cleanSearch ? "/search" : isMovie ? "/aflam" : "/mosalsalat";

  const seen = new Set();
  const collected = [];

  const approxPerPage = 15;
  let page = Math.max(1, Math.floor(skip / approxPerPage) + 1);
  let lastPage = Infinity;
  let emptyPages = 0;

  while (collected.length < skip + PAGE_SIZE && page <= lastPage && emptyPages < 2) {
    const pageUrl = buildPageUrl(basePath, page, cleanSearch);
    const proxyBase = String(process.env.FETCH_PROXY_URL || "").trim();
    const requestUrl = proxyBase
      ? (proxyBase.includes("{url}")
          ? proxyBase.replace("{url}", encodeURIComponent(pageUrl))
          : proxyBase.replace(/\/+$/, "") + "?url=" + encodeURIComponent(pageUrl))
      : pageUrl;

    const res = await __proxiedFetch(requestUrl, {
      headers: Object.assign({}, UA_HEADERS, {
        "Referer": BASE + "/",
        "Origin": BASE,
        "Upgrade-Insecure-Requests": "1",
        "Cache-Control": "no-cache"
      })
    });

    if (!res.ok) {
      if (collected.length === 0 && page === 1) {
        console.warn(`[WARN] ${pageUrl} returned HTTP ${res.status} (likely datacenter IP block)`);
        return [];
      }
      break;
    }

    const bodyText = await res.text();

    if (cleanSearch && bodyText.trim().startsWith("[")) {
      try {
        const jsonData = JSON.parse(bodyText);
        const jsonItems = parseSearchJson(jsonData, isMovie, seen);
        if (jsonItems.length === 0) {
          emptyPages++;
        } else {
          emptyPages = 0;
          collected.push(...jsonItems);
        }
        break;
      } catch (e) {}
    }

    const lpMatch = /data-last-page=["'](\d+)["']/i.exec(bodyText);
    if (lpMatch && lpMatch[1]) {
      lastPage = Number(lpMatch[1]) || lastPage;
    }

    const pageItems = parseItemsFromHtml(bodyText, isMovie, seen);
    if (pageItems.length === 0) {
      emptyPages++;
    } else {
      emptyPages = 0;
      collected.push(...pageItems);
    }

    page++;
  }

  // إذا لم ترجع صفحة القسم شيئاً في البحث/الصفحة الأولى، جرّب الصفحة الرئيسية كاحتياطي
  if (collected.length === 0 && !cleanSearch && skip === 0) {
    try {
      const homeRes = await __proxiedFetch(BASE + "/", {
        headers: Object.assign({}, UA_HEADERS, { Referer: BASE + "/" })
      });
      if (homeRes.ok) {
        const homeHtml = await homeRes.text();
        collected.push(...parseItemsFromHtml(homeHtml, isMovie, seen));
      }
    } catch (e) {}
  }

  return collected.slice(skip, skip + PAGE_SIZE);
}

module.exports = { getCatalog };
