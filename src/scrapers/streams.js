const { URL } = require("url");
const { BASE, HW_BASE, PORT, PREFIX, UA_HEADERS } = require("../config");
const { decodeHtmlEntities } = require("../utils/html");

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
  } catch (e) {}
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
    k = [
      function (e) {
        return d[e];
      }
    ];
    e = function () {
      return "\\w+";
    };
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

  const restAfterP = body.slice(i);
  const numMatch = /^,\s*(\d+)\s*,\s*(\d+)\s*,/.exec(restAfterP);
  if (!numMatch) return null;
  const a = Number(numMatch[1]);
  const c = Number(numMatch[2]);

  const afterNums = restAfterP.slice(numMatch[0].length).trim();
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
      } catch (e) {}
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
  } catch (e) {
    return "";
  }
}

function parseAttrValue(line, attrName) {
  const re = new RegExp(`${attrName}="([^"]*)"`, "i");
  const m = re.exec(line);
  return m ? m[1] : "";
}

function isArabicSubtitle(lang = "", name = "", uri = "") {
  const combined = `${lang} ${name} ${uri}`;
  return (
    /^(ar|ara|arabic)$/i.test(String(lang || "").trim()) ||
    /عرب|arabic|\bara\b|\/ara\//i.test(combined)
  );
}

async function extractHlsSubtitles(masterUrl, refererUrl) {
  const subs = [];
  try {
    const res = await fetch(masterUrl, {
      headers: Object.assign({}, UA_HEADERS, {
        Referer: refererUrl || ""
      })
    });
    if (!res.ok) return subs;

    const text = await res.text();
    const lines = text.split(/\r?\n/);
    const localPort = PORT || 7000;

    let idx = 1;
    for (const line of lines) {
      if (!line.includes("TYPE=SUBTITLES")) continue;
      const rawUri = parseAttrValue(line, "URI");
      if (!rawUri) continue;

      let absSubUri = "";
      try {
        absSubUri = new URL(rawUri, masterUrl).toString();
      } catch (e) {
        continue;
      }

      const name = parseAttrValue(line, "NAME") || "العربية";
      const lang = parseAttrValue(line, "LANGUAGE") || "ar";

      // الإبقاء على الترجمة العربية فقط
      if (!isArabicSubtitle(lang, name, absSubUri) || isBlockedHost(absSubUri) || isBlockedHost(refererUrl)) continue;

      const proxyUrl = `http://127.0.0.1:${localPort}/sub/hls.vtt?url=${encodeURIComponent(
        absSubUri
      )}&ref=${encodeURIComponent(refererUrl || "")}`;

      subs.push({
        id: `sd-sub-ar-${idx++}`,
        url: proxyUrl,
        lang: "ar",
        language: "ar",
        label: name,
        name
      });
    }
  } catch (e) {}

  return subs;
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

async function extractEmbedArabicVttSubtitles(embedUrl, refererUrl) {
  const subs = [];
  try {
    const res = await fetch(embedUrl, {
      headers: Object.assign({}, UA_HEADERS, {
        Referer: refererUrl || `${HW_BASE}/`
      })
    });
    if (!res.ok) return subs;

    const html = await res.text();
    const unpackedList = extractUnpackedTexts(html);
    const corpus = [html, ...unpackedList].join("\n");
    const localPort = PORT || 7000;

    // البحث عن عناصر tracks في جواهر/مشغلات مثل jwplayer
    const trackObjRe = /\{[^\{\}]*file\s*:\s*["']([^"']+\.vtt[^"']*)["'][^\{\}]*\}/gi;
    let m;
    let idx = 1;
    const seen = new Set();

    while ((m = trackObjRe.exec(corpus))) {
      const block = m[0];
      const rawFile = m[1];
      if (!rawFile || /empty\.srt|_sli\.vtt|thumbnails/i.test(block + " " + rawFile)) continue;

      const kindMatch = /kind\s*:\s*["']([^"']+)["']/i.exec(block);
      const labelMatch = /label\s*:\s*["']([^"']+)["']/i.exec(block);
      const langMatch = /(?:language|lang)\s*:\s*["']([^"']+)["']/i.exec(block);

      const kind = kindMatch ? kindMatch[1] : "captions";
      if (/thumbnail/i.test(kind)) continue;

      const label = labelMatch ? labelMatch[1] : "العربية";
      const lang = langMatch ? langMatch[1] : "ar";

      const absSubUrl = normalizeMediaUrl(rawFile, embedUrl);
      if (!absSubUrl || seen.has(absSubUrl)) continue;
      if (!isStrictArabicTrack(lang, label, absSubUrl)) continue;

      seen.add(absSubUrl);
      const proxyUrl = `http://127.0.0.1:${localPort}/sub/hls.vtt?url=${encodeURIComponent(
        absSubUrl
      )}&ref=${encodeURIComponent(embedUrl)}`;

      subs.push({
        id: `sd-uq-ar-${idx++}`,
        url: proxyUrl,
        lang: "ar",
        language: "ar",
        label: label || "العربية",
        name: label || "العربية"
      });
    }
  } catch (e) {}

  return subs;
}

async function resolveDirectVideo(embedUrl, refererUrl) {
  try {
    const res = await fetch(embedUrl, {
      headers: Object.assign({}, UA_HEADERS, {
        Referer: refererUrl || `${HW_BASE}/`
      })
    });
    if (!res.ok) return null;

    const html = await res.text();
    const unpackedList = extractUnpackedTexts(html);
    const corpus = [html, ...unpackedList].join("\n");

    const origin = (() => {
      try {
        return new URL(embedUrl).origin + "/";
      } catch (e) {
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
      if (u) {
        const kind = /\.m3u8(\?|$)/i.test(u) ? "hls" : "mp4";
        return { url: u, referer: origin, kind };
      }
    }

    const genericMatch =
      /https?:\/\/[^"'\s<>\\]+\.(?:m3u8|mp4)[^"'\s<>\\]*|\/\/[^"'\s<>\\]+\.(?:m3u8|mp4)[^"'\s<>\\]*/i.exec(
        corpus
      );
    if (genericMatch && genericMatch[0]) {
      const u = normalizeMediaUrl(genericMatch[0], origin);
      if (u) {
        const kind = /\.m3u8(\?|$)/i.test(u) ? "hls" : "mp4";
        return { url: u, referer: origin, kind };
      }
    }
  } catch (e) {}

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
  } catch (e) {
    return streams;
  }

  const videoObj = (dataPage && dataPage.props && dataPage.props.video) || {};
  const hashid = videoObj.hashid || hwUrl.split("/").pop();
  const servers = Array.isArray(videoObj.servers) ? videoObj.servers : [];

  for (const srv of servers) {
    if (!srv || !srv.id) continue;
    if (isBlockedHost(srv.name || "")) continue;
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
            if (sharedSubs.length === 0) {
              sharedSubs = subs;
            }
          }
        }

        if (!streamObj.subtitles || streamObj.subtitles.length === 0) {
          const vttSubs = await extractEmbedArabicVttSubtitles(resolvedEmbedUrl, hwUrl);
          if (vttSubs.length > 0) {
            streamObj.subtitles = vttSubs;
            if (sharedSubs.length === 0) {
              sharedSubs = vttSubs;
            }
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
    } catch (e) {}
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
        if (subs.length > 0) {
          streamObj.subtitles = subs;
        }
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

function formatNuvioSubtitles(rawSubs) {
  if (!Array.isArray(rawSubs)) return [];
  return rawSubs
    .filter((s) => s && isArabicSubtitle(s.lang || "", s.label || s.name || "", s.url || "") && !isBlockedHost(s.url || ""))
    .map((s, idx) => ({
      id: s.id || `sd-sub-ar-${idx + 1}`,
      url: s.url,
      lang: "ar",
      name: s.label || s.name || "العربية"
    }));
}

async function getSubtitles(type, rawId) {
  try {
    const streams = await getStreams(type, rawId);
    for (const st of streams) {
      if (Array.isArray(st.subtitles) && st.subtitles.length > 0) {
        const arSubs = formatNuvioSubtitles(
          st.subtitles.filter((s) => isStrictArabicTrack(s.lang || "", s.label || s.name || "", s.url || ""))
        );
        if (arSubs.length > 0) return arSubs;
      }
    }
  } catch (e) {}
  return [];
}

module.exports = { getStreams, getSubtitles };
