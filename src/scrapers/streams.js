const { URL } = require("url");
const { BASE, HW_BASE, PREFIX, UA_HEADERS } = require("../config");
const { decodeHtmlEntities } = require("../utils/html");

function unwrapEmbedUrl(rawWatchUrl) {
  try {
    const u = new URL(rawWatchUrl);
    const wrapped = u.searchParams.get("id");
    if (wrapped && /^https?:\/\//i.test(wrapped)) {
      return decodeURIComponent(wrapped);
    }
  } catch (e) {}
  return rawWatchUrl;
}

async function extractHyperwatchingStreams(watchUrl) {
  const streams = [];
  const hwUrl = decodeHtmlEntities(watchUrl);
  if (!hwUrl) return streams;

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
  } catch (e) {
    return streams;
  }

  const videoObj = (dataPage && dataPage.props && dataPage.props.video) || {};
  const hashid = videoObj.hashid || hwUrl.split("/").pop();
  const servers = Array.isArray(videoObj.servers) ? videoObj.servers : [];

  for (const srv of servers) {
    if (!srv || !srv.id) continue;
    try {
      const srvEndpoint = `${HW_BASE}/embed/${hashid}/server/${srv.id}/url`;
      const srvRes = await fetch(srvEndpoint, {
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

      const resolvedUrl = unwrapEmbedUrl(rawUrl);
      streams.push({
        name: `StarDima • ${srv.name || "Server"}`,
        title: `${srv.name || "سيرفر"} (${srv.type || "embed"})`,
        url: resolvedUrl,
        behaviorHints: { notWebReady: true }
      });
    } catch (e) {}
  }

  return streams;
}

async function getStreams(type, rawId) {
  const clean = rawId.replace(PREFIX, "");
  const parts = clean.split(":");

  if (parts[0] === "ep") {
    const encodedWatch = parts.slice(4).join(":");
    const watchUrl = decodeURIComponent(encodedWatch || "");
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

module.exports = { getStreams };
