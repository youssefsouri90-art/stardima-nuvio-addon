const BASE = "https://www.stardima.com";
const HW_BASE = "https://v2.hyperwatching.com";
const PREFIX = "sd:";
const PAGE_SIZE = 20;

const UA_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
  "Accept":
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "ar,en-US;q=0.9,en;q=0.8"
};

const manifest = {
  id: "org.stardima.nuvio.plugin",
  version: "1.0.0",
  name: "StarDima",
  description: "أفلام ومسلسلات ستارديما مع استخراج السيرفرات والترجمة العربية",
  types: ["movie", "series"],
  catalogs: [
    {
      type: "movie",
      id: "stardima-movies",
      name: "StarDima • أفلام",
      extra: [{ name: "skip" }, { name: "search" }]
    },
    {
      type: "series",
      id: "stardima-series",
      name: "StarDima • مسلسلات",
      extra: [{ name: "skip" }, { name: "search" }]
    }
  ]
};

function absUrl(rel, base = BASE) {
  if (!rel) return "";
  if (/^https?:/i.test(rel)) return rel;
  if (rel.startsWith("//")) return "https:" + rel;
  if (rel.startsWith("/")) return base.replace(/\/+$/, "") + rel;
  return base.replace(/\/+$/, "") + "/" + rel;
}

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\\u([\dA-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\\//g, "/");
}

function stripTags(html) {
  return decodeHtmlEntities(String(html || "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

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
  const srcMatch = /(?:data-src|data-lazy-src|src)=["']([^"']+)["']/i.exec(imgMatch[0]);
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
    const match = isMovie
      ? /\/movie\/([a-zA-Z0-9_-]+)/i.exec(String(entry.url))
      : /\/tvshow\/([a-zA-Z0-9_-]+)/i.exec(String(entry.url));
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
  if (search) params.set("query", search);
  if (page > 1) params.set("page", String(page));
  const qs = params.toString();
  return `${BASE}${basePath}${qs ? "?" + qs : ""}`;
}

async function getCatalog({ type, id, skip = 0, search = "" } = {}) {
  const isMovie = type === "movie" || /movie/i.test(String(id || ""));
  const cleanSearch = String(search || "").trim();
  const basePath = cleanSearch ? "/search" : isMovie ? "/aflam" : "/mosalsalat";

  const seen = new Set();
  const collected = [];
  const approxPerPage = 15;
  let page = Math.max(1, Math.floor(Number(skip || 0) / approxPerPage) + 1);
  let lastPage = Infinity;
  let emptyPages = 0;

  while (collected.length < Number(skip || 0) + PAGE_SIZE && page <= lastPage && emptyPages < 2) {
    const pageUrl = buildPageUrl(basePath, page, cleanSearch);
    const res = await fetch(pageUrl, {
      headers: Object.assign({}, UA_HEADERS, {
        Referer: BASE + "/",
        Origin: BASE,
        "Upgrade-Insecure-Requests": "1",
        "Cache-Control": "no-cache"
      })
    });
    if (!res.ok) break;

    const bodyText = await res.text();
    if (cleanSearch && bodyText.trim().startsWith("[")) {
      try {
        const jsonData = JSON.parse(bodyText);
        const jsonItems = parseSearchJson(jsonData, isMovie, seen);
        if (jsonItems.length === 0) emptyPages++;
        else {
          emptyPages = 0;
          collected.push(...jsonItems);
        }
        break;
      } catch (_) {}
    }

    const lpMatch = /data-last-page=["'](\d+)["']/i.exec(bodyText);
    if (lpMatch && lpMatch[1]) lastPage = Number(lpMatch[1]) || lastPage;

    const pageItems = parseItemsFromHtml(bodyText, isMovie, seen);
    if (pageItems.length === 0) emptyPages++;
    else {
      emptyPages = 0;
      collected.push(...pageItems);
    }
    page++;
  }

  if (collected.length === 0 && !cleanSearch && Number(skip || 0) === 0) {
    try {
      const homeRes = await fetch(BASE + "/", {
        headers: Object.assign({}, UA_HEADERS, { Referer: BASE + "/" })
      });
      if (homeRes.ok) {
        const homeHtml = await homeRes.text();
        collected.push(...parseItemsFromHtml(homeHtml, isMovie, seen));
      }
    } catch (_) {}
  }

  return collected.slice(Number(skip || 0), Number(skip || 0) + PAGE_SIZE);
}

function extractSeasonIds(html) {
  const ids = [];
  const seen = new Set();
  const re = /data-season-id=["']?(\d+)["']?/gi;
  let m;
  while ((m = re.exec(html))) {
    if (!seen.has(m[1])) {
      seen.add(m[1]);
      ids.push(m[1]);
    }
  }
  return ids;
}

async function getMeta(type, rawId) {
  const clean = String(rawId || "").replace(PREFIX, "");
  const parts = clean.split(":");
  const kind = parts[0] === "movie" || type === "movie" ? "movie" : "tvshow";
  const slugId = parts[1] || parts[0];

  const pageUrl = kind === "movie" ? `${BASE}/movie/${slugId}` : `${BASE}/tvshow/${slugId}`;
  const res = await fetch(pageUrl, { headers: UA_HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status} on ${pageUrl}`);
  const html = await res.text();

  const ogTitle = /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html);
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const name = stripTags(
    (ogTitle && ogTitle[1]) ||
      (titleTag && titleTag[1].replace(/\s*[-|–]\s*ستارديما.*$/i, "")) ||
      slugId
  );

  const ogDesc = /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i.exec(html);
  const ogImg = /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(html);
  const poster = ogImg ? absUrl(ogImg[1]) : "";
  const description = ogDesc ? stripTags(ogDesc[1]) : "";

  const meta = {
    id: `${PREFIX}${kind}:${slugId}`,
    type: kind === "movie" ? "movie" : "series",
    name,
    poster: poster || undefined,
    background: poster || undefined,
    description
  };

  if (kind === "tvshow") {
    let seasonIds = extractSeasonIds(html);
    if (seasonIds.length === 0) {
      const playMatch = new RegExp(`/tvshow/${slugId}/play/\\d+|/play/\\d+`, "i").exec(html);
      if (playMatch) {
        const epPath = playMatch[0].startsWith("/tvshow/")
          ? playMatch[0]
          : `/tvshow/${slugId}${playMatch[0]}`;
        try {
          const epPageRes = await fetch(`${BASE}${epPath}`, {
            headers: Object.assign({}, UA_HEADERS, { Referer: pageUrl })
          });
          if (epPageRes.ok) {
            seasonIds = extractSeasonIds(await epPageRes.text());
          }
        } catch (_) {}
      }
    }

    const videos = [];
    for (let sIdx = 0; sIdx < seasonIds.length; sIdx++) {
      const seasonId = seasonIds[sIdx];
      const seasonNum = sIdx + 1;
      try {
        const epRes = await fetch(`${BASE}/series/season/${seasonId}?X-Requested-With=XMLHttpRequest`, {
          headers: Object.assign({}, UA_HEADERS, {
            Accept: "application/json, text/javascript, */*; q=0.01",
            "X-Requested-With": "XMLHttpRequest",
            Referer: pageUrl
          })
        });
        if (!epRes.ok) continue;
        const epData = await epRes.json();
        const episodes = Array.isArray(epData.episodes) ? epData.episodes : [];
        for (const ep of episodes) {
          const epNum = Number(ep.episode_number) || videos.length + 1;
          const watchUrl = ep.watch_url ? decodeHtmlEntities(ep.watch_url) : "";
          videos.push({
            id: `${PREFIX}ep:${slugId}:${seasonNum}:${epNum}:${encodeURIComponent(watchUrl)}`,
            title: ep.title || `الحلقة ${epNum}`,
            season: seasonNum,
            episode: epNum
          });
        }
      } catch (_) {}
    }
    meta.videos = videos;
  }

  return meta;
}

function isBlockedHost(str = "") {
  return /lulustream|cdn-tnmr\.org/i.test(String(str || ""));
}

function unwrapEmbedUrl(rawWatchUrl) {
  try {
    const u = new URL(rawWatchUrl);
    const wrapped = u.searchParams.get("id");
    if (wrapped && /^https?:\/\//i.test(wrapped)) {
      return decodeURIComponent(wrapped);
    }
  } catch (_) {}
  return rawWatchUrl;
}

function unpackDeanEdwards(p, a, c, k, e, d) {
  e = function (c) {
    return (
      (c < a ? "" : e(parseInt(c / a, 10))) +
      ((c = c % a) > 35 ? String.fromCharCode(c + 29) : c.toString(36))
    );
  };
  if (!"".replace(/^/, String)) {
    while (c--) d[e(c)] = k[c] || e(c);
    k = [function (e) { return d[e]; }];
    e = function () { return "\\w+"; };
    c = 1;
  }
  while (c--) {
    if (k[c]) {
      p = p.replace(new RegExp("\\b" + e(c) + "\\b", "g"), k[c]);
    }
  }
  return p;
}

function parsePackedArgs(block) {
  const start = block.indexOf("}(");
  if (start === -1) return null;
  const body = block.slice(start + 2);
  const q1 = body[0];
  if (q1 !== "'" && q1 !== '"') return null;

  let p = "";
  let i = 1;
  while (i < body.length) {
    if (body[i] === "\\") {
      p += body[i] + (body[i + 1] || "");
      i += 2;
      continue;
    }
    if (body[i] === q1) {
      i++;
      break;
    }
    p += body[i++];
  }

  const numMatch = /^,\s*(\d+)\s*,\s*(\d+)\s*,/.exec(body.slice(i));
  if (!numMatch) return null;
  const a = Number(numMatch[1]);
  const c = Number(numMatch[2]);

  const afterNums = body.slice(i + numMatch[0].length).trim();
  const q2 = afterNums[0];
  if (q2 !== "'" && q2 !== '"') return null;

  let kStr = "";
  let j = 1;
  while (j < afterNums.length) {
    if (afterNums[j] === "\\") {
      kStr += afterNums[j] + (afterNums[j + 1] || "");
      j += 2;
      continue;
    }
    if (afterNums[j] === q2) break;
    kStr += afterNums[j++];
  }

  return { p, a, c, k: kStr.split("|") };
}

function extractUnpackedTexts(html) {
  const outputs = [];
  let searchPos = 0;
  const marker = "eval(function(p,a,c,k,e,";
  while (true) {
    const idx = html.indexOf(marker, searchPos);
    if (idx === -1) break;
    const endScript = html.indexOf("</script>", idx);
    const block = endScript !== -1 ? html.slice(idx, endScript) : html.slice(idx, idx + 6000);
    const parsed = parsePackedArgs(block);
    if (parsed) {
      try {
        outputs.push(unpackDeanEdwards(parsed.p, parsed.a, parsed.c, parsed.k, 0, {}));
      } catch (_) {}
    }
    searchPos = idx + marker.length;
  }
  return outputs;
}

function normalizeMediaUrl(rawUrl, baseUrl) {
  if (!rawUrl) return "";
  const cleaned = rawUrl.replace(/\\\//g, "/").trim();
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  if (/^\/\//.test(cleaned)) return "https:" + cleaned;
  try {
    return new URL(cleaned, baseUrl).toString();
  } catch (_) {
    return "";
  }
}

function parseAttrValue(line, attrName) {
  const m = new RegExp(`${attrName}="([^"]*)"`, "i").exec(line);
  return m ? m[1] : "";
}

function isArabicSubtitle(lang = "", name = "", uri = "") {
  const combined = `${lang} ${name} ${uri}`;
  return (
    /^(ar|ara|arabic)$/i.test(String(lang || "").trim()) ||
    /عرب|arabic|\bara\b|\/ara\//i.test(combined)
  );
}

function isStrictArabicTrack(lang = "", label = "", url = "") {
  const combined = `${lang} ${label} ${url}`.toLowerCase();
  if (/\b(eng|english|_eng\.vtt|fr|french|es|spanish|de|german|it|italian|tr|turkish|ru|russian|ja|japanese|ko|korean|zh|chinese|hi|hindi|pt|portuguese)\b/.test(combined)) {
    return false;
  }
  if (/_ara\.vtt|arabic|العربية|عربي/.test(combined)) {
    return true;
  }
  return /^ar([-_]|$)/i.test(String(lang || "").trim());
}

async function extractHlsSubtitles(masterUrl, refererUrl) {
  const subs = [];
  try {
    const res = await fetch(masterUrl, {
      headers: Object.assign({}, UA_HEADERS, { Referer: refererUrl || "" })
    });
    if (!res.ok) return subs;
    const lines = (await res.text()).split(/\r?\n/);
    let idx = 1;
    for (const line of lines) {
      if (!line.includes("TYPE=SUBTITLES")) continue;
      const rawUri = parseAttrValue(line, "URI");
      if (!rawUri) continue;
      let absSubUri = "";
      try {
        absSubUri = new URL(rawUri, masterUrl).toString();
      } catch (_) {
        continue;
      }
      const name = parseAttrValue(line, "NAME") || "العربية";
      const lang = parseAttrValue(line, "LANGUAGE") || "ar";
      if (!isArabicSubtitle(lang, name, absSubUri) || isBlockedHost(absSubUri) || isBlockedHost(refererUrl)) continue;
      subs.push({
        id: `sd-sub-ar-${idx++}`,
        url: absSubUri,
        lang: "ar",
        language: "ar",
        label: name,
        name
      });
    }
  } catch (_) {}
  return subs;
}

async function extractEmbedArabicVttSubtitles(embedUrl, refererUrl) {
  const subs = [];
  try {
    const res = await fetch(embedUrl, {
      headers: Object.assign({}, UA_HEADERS, { Referer: refererUrl || `${HW_BASE}/` })
    });
    if (!res.ok) return subs;
    const html = await res.text();
    const corpus = [html, ...extractUnpackedTexts(html)].join("\n");
    const trackObjRe = /\{[^\{\}]*file\s*:\s*["']([^"']+\.vtt[^"']*)["'][^\{\}]*\}/gi;
    let m;
    let idx = 1;
    const seen = new Set();
    while ((m = trackObjRe.exec(corpus))) {
      const block = m[0];
      const rawFile = m[1];
      if (!rawFile || /empty\.srt|_sli\.vtt|thumbnails/i.test(block + " " + rawFile)) continue;
      const kind = (/kind\s*:\s*["']([^"']+)["']/i.exec(block) || [])[1] || "captions";
      if (/thumbnail/i.test(kind)) continue;
      const label = (/label\s*:\s*["']([^"']+)["']/i.exec(block) || [])[1] || "العربية";
      const lang = (/(?:language|lang)\s*:\s*["']([^"']+)["']/i.exec(block) || [])[1] || "ar";
      const absSubUrl = normalizeMediaUrl(rawFile, embedUrl);
      if (!absSubUrl || seen.has(absSubUrl) || !isStrictArabicTrack(lang, label, absSubUrl)) continue;
      seen.add(absSubUrl);
      subs.push({
        id: `sd-uq-ar-${idx++}`,
        url: absSubUrl,
        lang: "ar",
        language: "ar",
        label,
        name: label
      });
    }
  } catch (_) {}
  return subs;
}

async function resolveDirectVideo(embedUrl, refererUrl) {
  try {
    const res = await fetch(embedUrl, {
      headers: Object.assign({}, UA_HEADERS, { Referer: refererUrl || `${HW_BASE}/` })
    });
    if (!res.ok) return null;
    const html = await res.text();
    const corpus = [html, ...extractUnpackedTexts(html)].join("\n");
    const origin = (() => {
      try {
        return new URL(embedUrl).origin + "/";
      } catch (_) {
        return embedUrl;
      }
    })();

    const wurlMatch = /(?:MDCore\.)?wurl\s*=\s*["']([^"']+)["']/i.exec(corpus);
    if (wurlMatch && wurlMatch[1]) {
      const u = normalizeMediaUrl(wurlMatch[1], origin);
      if (u) return { url: u, referer: origin, kind: "mp4" };
    }

    const fileMatch = /(?:file|src)\s*[:=]\s*["']([^"']+\.(?:m3u8|mp4)[^"']*)["']/i.exec(corpus);
    if (fileMatch && fileMatch[1]) {
      const u = normalizeMediaUrl(fileMatch[1], origin);
      if (u) return { url: u, referer: origin, kind: /\.m3u8(\?|$)/i.test(u) ? "hls" : "mp4" };
    }

    const genericMatch =
      /https?:\/\/[^"'\s<>\\]+\.(?:m3u8|mp4)[^"'\s<>\\]*|\/\/[^"'\s<>\\]+\.(?:m3u8|mp4)[^"'\s<>\\]*/i.exec(
        corpus
      );
    if (genericMatch && genericMatch[0]) {
      const u = normalizeMediaUrl(genericMatch[0], origin);
      if (u) return { url: u, referer: origin, kind: /\.m3u8(\?|$)/i.test(u) ? "hls" : "mp4" };
    }
  } catch (_) {}
  return null;
}

async function extractHyperwatchingStreams(watchUrl) {
  const streams = [];
  let sharedSubs = [];
  const hwUrl = decodeHtmlEntities(watchUrl);
  if (!hwUrl || isBlockedHost(hwUrl)) return streams;

  const res = await fetch(hwUrl, {
    headers: Object.assign({}, UA_HEADERS, { Referer: BASE + "/" })
  });
  if (!res.ok) return streams;

  const setCookie = res.headers.get("set-cookie") || "";
  const cookieHeader = setCookie ? setCookie.split(";")[0] : "";
  const html = await res.text();

  const dpMatch = /data-page="([^"]+)"/i.exec(html);
  if (!dpMatch) {
    return [{ name: "StarDima / Hyperwatching", title: "مشغّل خارجي", url: hwUrl }];
  }

  let dataPage = null;
  try {
    dataPage = JSON.parse(decodeHtmlEntities(dpMatch[1]));
  } catch (_) {
    return streams;
  }

  const videoObj = (dataPage && dataPage.props && dataPage.props.video) || {};
  const hashid = videoObj.hashid || hwUrl.split("/").pop();
  const servers = Array.isArray(videoObj.servers) ? videoObj.servers : [];

  for (const srv of servers) {
    if (!srv || !srv.id || isBlockedHost(srv.name || "")) continue;
    try {
      const srvRes = await fetch(`${HW_BASE}/embed/${hashid}/server/${srv.id}/url`, {
        headers: Object.assign({}, UA_HEADERS, {
          Accept: "application/json, text/plain, */*",
          "X-Requested-With": "XMLHttpRequest",
          Referer: hwUrl,
          ...(cookieHeader ? { Cookie: cookieHeader } : {})
        })
      });
      if (!srvRes.ok) continue;
      const srvJson = await srvRes.json();
      const rawUrl = srvJson.watch_url || srvJson.url || "";
      if (!rawUrl) continue;

      const resolvedEmbedUrl = unwrapEmbedUrl(rawUrl);
      if (isBlockedHost(resolvedEmbedUrl) || isBlockedHost(srv.name || "")) continue;

      const direct = await resolveDirectVideo(resolvedEmbedUrl, hwUrl);
      if (direct && (isBlockedHost(direct.url) || isBlockedHost(direct.referer))) continue;

      if (direct && direct.url) {
        const cleanOrigin = direct.referer.replace(/\/+$/, "");
        const streamObj = {
          name: `StarDima • ${srv.name || "Server"}`,
          title: `${srv.name || "سيرفر"} (${direct.kind.toUpperCase()})`,
          url: direct.url,
          behaviorHints: {
            notWebReady: false,
            proxyHeaders: {
              request: {
                Referer: direct.referer,
                Origin: cleanOrigin,
                "User-Agent": UA_HEADERS["User-Agent"]
              }
            }
          }
        };

        if (direct.kind === "hls") {
          const subs = await extractHlsSubtitles(direct.url, direct.referer);
          if (subs.length > 0) {
            streamObj.subtitles = subs;
            if (sharedSubs.length === 0) sharedSubs = subs;
          }
        }

        if (!streamObj.subtitles || streamObj.subtitles.length === 0) {
          const vttSubs = await extractEmbedArabicVttSubtitles(resolvedEmbedUrl, hwUrl);
          if (vttSubs.length > 0) {
            streamObj.subtitles = vttSubs;
            if (sharedSubs.length === 0) sharedSubs = vttSubs;
          }
        }

        streams.push(streamObj);
      } else {
        streams.push({
          name: `StarDima • ${srv.name || "Server"}`,
          title: `${srv.name || "سيرفر"} (iframe)`,
          url: resolvedEmbedUrl,
          behaviorHints: { notWebReady: true }
        });
      }
    } catch (_) {}
  }

  if (sharedSubs.length > 0) {
    for (const s of streams) {
      if ((!s.subtitles || s.subtitles.length === 0) && s.behaviorHints && !s.behaviorHints.notWebReady) {
        s.subtitles = sharedSubs;
      }
    }
  }

  return streams;
}

async function getStreams(type, rawId) {
  const clean = String(rawId || "").replace(PREFIX, "");
  const parts = clean.split(":");

  if (parts[0] === "ep") {
    const watchUrl = decodeURIComponent(parts.slice(4).join(":") || "");
    if (!watchUrl) return [];
    return await extractHyperwatchingStreams(watchUrl);
  }

  const slugId = parts[1] || parts[0];
  const playPageUrl = `${BASE}/play/${slugId}`;
  const playRes = await fetch(playPageUrl, {
    headers: Object.assign({}, UA_HEADERS, { Referer: `${BASE}/movie/${slugId}` })
  });
  if (!playRes.ok) return [];
  const playHtml = await playRes.text();

  const hwMatch = /https?:\/\/v2\.hyperwatching\.com\/watch\/[a-zA-Z0-9_-]+/i.exec(playHtml);
  if (hwMatch) {
    return await extractHyperwatchingStreams(hwMatch[0]);
  }

  const iframeSrcMatch = /<iframe[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(playHtml);
  if (iframeSrcMatch && iframeSrcMatch[1]) {
    const direct = await resolveDirectVideo(iframeSrcMatch[1], playPageUrl);
    if (direct && direct.url) {
      const cleanOrigin = direct.referer.replace(/\/+$/, "");
      const streamObj = {
        name: "StarDima • Movie Player",
        title: `مشغّل الفيلم (${direct.kind.toUpperCase()})`,
        url: direct.url,
        behaviorHints: {
          notWebReady: false,
          proxyHeaders: {
            request: {
              Referer: direct.referer,
              Origin: cleanOrigin,
              "User-Agent": UA_HEADERS["User-Agent"]
            }
          }
        }
      };
      if (direct.kind === "hls") {
        const subs = await extractHlsSubtitles(direct.url, direct.referer);
        if (subs.length > 0) streamObj.subtitles = subs;
      }
      return [streamObj];
    }
    return [
      {
        name: "StarDima • Movie Player",
        title: "مشغّل الفيلم",
        url: iframeSrcMatch[1],
        behaviorHints: { notWebReady: true }
      }
    ];
  }

  return [];
}

const StarDimaPlugin = {
  manifest,
  getCatalog,
  getMeta,
  getStreams
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = StarDimaPlugin;
}
if (typeof globalThis !== "undefined") {
  globalThis.StarDimaPlugin = StarDimaPlugin;
}
