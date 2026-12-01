const { BASE, PREFIX, UA_HEADERS } = require("../config");
const { absUrl, decodeHtmlEntities, stripTags } = require("../utils/html");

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
  const clean = rawId.replace(PREFIX, "");
  const parts = clean.split(":");
  const kind = parts[0] === "movie" || type === "movie" ? "movie" : "tvshow";
  const slugId = parts[1] || parts[0];

  const pageUrl = kind === "movie" ? `${BASE}/movie/${slugId}` : `${BASE}/tvshow/${slugId}`;
  const res = await fetch(pageUrl, { headers: UA_HEADERS });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} on ${pageUrl}`);
  }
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
            const epPageHtml = await epPageRes.text();
            seasonIds = extractSeasonIds(epPageHtml);
          }
        } catch (e) {}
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
          const encodedWatch = encodeURIComponent(watchUrl);
          videos.push({
            id: `${PREFIX}ep:${slugId}:${seasonNum}:${epNum}:${encodedWatch}`,
            title: ep.title || `الحلقة ${epNum}`,
            season: seasonNum,
            episode: epNum
          });
        }
      } catch (e) {}
    }

    meta.videos = videos;
  }

  return meta;
}

module.exports = { getMeta };
