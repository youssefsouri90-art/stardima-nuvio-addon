const http = require("http");
const { URL } = require("url");
const { PORT, UA_HEADERS } = require("./config");
const manifest = require("./manifest");
const { getCatalog } = require("./scrapers/catalog");
const { getMeta } = require("./scrapers/meta");
const { getStreams, getSubtitles } = require("./scrapers/streams");

const SUB_CACHE = new Map();
const SUB_CACHE_TTL_MS = 60 * 60 * 1000;

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "*"
  });
  res.end(JSON.stringify(data));
}

function parseVttTimeToSec(ts) {
  const m = /(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{3})/.exec(ts.trim());
  if (!m) return 0;
  const h = Number(m[1] || 0);
  const min = Number(m[2] || 0);
  const sec = Number(m[3] || 0);
  const ms = Number(m[4] || 0);
  return h * 3600 + min * 60 + sec + ms / 1000;
}

function formatSecToVtt(totalSec) {
  const safe = Math.max(0, totalSec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(
    2,
    "0"
  )}.${String(ms).padStart(3, "0")}`;
}

function shiftVttCueTimes(vttText, offsetSec) {
  const lines = vttText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const out = [];
  for (const line of lines) {
    const tm =
      /^((?:\d{2}:)?\d{2}:\d{2}[.,]\d{3})\s*-->\s*((?:\d{2}:)?\d{2}:\d{2}[.,]\d{3})(.*)$/.exec(
        line
      );
    if (tm) {
      const startSec = parseVttTimeToSec(tm[1]) + offsetSec;
      const endSec = parseVttTimeToSec(tm[2]) + offsetSec;
      out.push(`${formatSecToVtt(startSec)} --> ${formatSecToVtt(endSec)}${tm[3] || ""}`);
    } else {
      out.push(line);
    }
  }
  return out.join("\n");
}

function sanitizeMergedVtt(rawText) {
  const lines = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const cues = [];
  let currentTime = null;
  let currentLines = [];

  function flushCue() {
    if (currentTime && currentLines.length > 0) {
      const text = currentLines
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !/^(STYLE|NOTE|REGION)\b/i.test(l))
        .join("\n");
      if (text) {
        cues.push({ time: currentTime, text });
      }
    }
    currentTime = null;
    currentLines = [];
  }

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || /^WEBVTT/i.test(line) || /^X-TIMESTAMP-MAP/i.test(line) || /^NOTE/i.test(line)) {
      continue;
    }

    const tm =
      /^((?:\d{2}:)?\d{2}:\d{2}[.,]\d{3})\s*-->\s*((?:\d{2}:)?\d{2}:\d{2}[.,]\d{3})(.*)$/.exec(
        line
      );
    if (tm) {
      flushCue();
      const s = tm[1].replace(",", ".");
      const e = tm[2].replace(",", ".");
      const sNorm = s.split(":").length === 2 ? "00:" + s : s;
      const eNorm = e.split(":").length === 2 ? "00:" + e : e;
      currentTime = `${sNorm} --> ${eNorm}`;
      continue;
    }

    if (/^\d+$/.test(line) && !currentTime) {
      continue;
    }

    if (currentTime) {
      currentLines.push(rawLine);
    }
  }
  flushCue();

  const out = ["WEBVTT", ""];
  cues.forEach((c, idx) => {
    out.push(String(idx + 1));
    out.push(c.time);
    out.push(c.text);
    out.push("");
  });
  return out.join("\n").trim() + "\n";
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 4500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, Object.assign({}, options, { signal: ctrl.signal }));
  } finally {
    clearTimeout(timer);
  }
}

async function handleMergedHlsSubtitles(req, res, parsedUrl) {
  const subPlaylistUrl = parsedUrl.searchParams.get("url") || "";
  const refUrl = parsedUrl.searchParams.get("ref") || "";

  if (!subPlaylistUrl || !/^https?:\/\//i.test(subPlaylistUrl)) {
    res.writeHead(400, {
      "Content-Type": "text/plain; charset=utf-8",
      "Access-Control-Allow-Origin": "*"
    });
    res.end("Missing or invalid subtitle playlist url");
    return;
  }

  if (/\.vtt(?:\?|$)/i.test(subPlaylistUrl) && !/\.m3u8(?:\?|$)/i.test(subPlaylistUrl)) {
    try {
      const vttRes = await fetchWithTimeout(
        subPlaylistUrl,
        {
          headers: Object.assign({}, UA_HEADERS, {
            Referer: refUrl || "",
            Origin: refUrl ? new URL(refUrl).origin : ""
          })
        },
        7000
      );
      if (vttRes.ok) {
        let vttBody = await vttRes.text();
        if (!/^\s*WEBVTT/i.test(vttBody)) {
          vttBody = "WEBVTT\n\n" + vttBody;
        }
        res.writeHead(200, {
          "Content-Type": "text/vtt; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, max-age=3600"
        });
        res.end(vttBody);
        return;
      }
    } catch (e) {}
  }

  const cached = SUB_CACHE.get(subPlaylistUrl);
  if (cached && Date.now() - cached.ts < SUB_CACHE_TTL_MS) {
    res.writeHead(200, {
      "Content-Type": "text/vtt; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=3600"
    });
    res.end(cached.body);
    return;
  }

  try {
    const plRes = await fetchWithTimeout(
      subPlaylistUrl,
      {
        headers: Object.assign({}, UA_HEADERS, {
          Referer: refUrl || ""
        })
      },
      6000
    );
    if (!plRes.ok) {
      res.writeHead(502, {
        "Content-Type": "text/plain; charset=utf-8",
        "Access-Control-Allow-Origin": "*"
      });
      res.end("Failed to fetch subtitle playlist");
      return;
    }

    const plText = await plRes.text();
    const lines = plText.split(/\r?\n/);

    const segments = [];
    let pendingDuration = 0;
    let runningOffset = 0;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith("#EXTINF:")) {
        const dm = /#EXTINF:\s*([0-9.]+)/.exec(line);
        pendingDuration = dm ? Number(dm[1]) : 0;
        continue;
      }
      if (line.startsWith("#")) continue;

      let segUrl = "";
      try {
        segUrl = new URL(line, subPlaylistUrl).toString();
      } catch (e) {
        continue;
      }
      segments.push({ url: segUrl, duration: pendingDuration, offset: runningOffset });
      runningOffset += pendingDuration || 0;
      pendingDuration = 0;
    }

    const CONCURRENCY = 8;
    const shiftedChunks = new Array(segments.length).fill("");

    for (let start = 0; start < segments.length; start += CONCURRENCY) {
      const batch = segments.slice(start, start + CONCURRENCY);
      await Promise.all(
        batch.map(async (seg, idxInBatch) => {
          const idx = start + idxInBatch;
          try {
            const segRes = await fetchWithTimeout(
              seg.url,
              {
                headers: Object.assign({}, UA_HEADERS, {
                  Referer: refUrl || ""
                })
              },
              4000
            );
            if (!segRes.ok) return;
            const rawVtt = await segRes.text();
            const cleaned = rawVtt
              .replace(/^\uFEFF/, "")
              .replace(/^WEBVTT[^\n]*\n+/i, "")
              .replace(/^X-TIMESTAMP-MAP[^\n]*\n+/gim, "")
              .trim();
            if (cleaned) {
              shiftedChunks[idx] = shiftVttCueTimes(cleaned, seg.offset);
            }
          } catch (e) {}
        })
      );
    }

    const mergedBody = sanitizeMergedVtt(shiftedChunks.filter(Boolean).join("\n\n"));
    SUB_CACHE.set(subPlaylistUrl, { ts: Date.now(), body: mergedBody });
    console.log(
      `[SUB] Merged VTT from ${segments.length} segments (${mergedBody.length} bytes)`
    );

    res.writeHead(200, {
      "Content-Type": "text/vtt; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=3600"
    });
    res.end(mergedBody);
  } catch (err) {
    res.writeHead(500, {
      "Content-Type": "text/plain; charset=utf-8",
      "Access-Control-Allow-Origin": "*"
    });
    res.end("Subtitle merge error: " + (err && err.message ? err.message : "unknown"));
  }
}

function parseExtraFromPath(extraSegment) {
  const extra = {};
  if (!extraSegment) return extra;
  const decoded = decodeURIComponent(extraSegment.replace(/\.json$/i, ""));
  for (const part of decoded.split("&")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const k = part.slice(0, eqIdx);
    const v = part.slice(eqIdx + 1);
    if (k) extra[k] = v;
  }
  return extra;
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "*"
    });
    res.end();
    return;
  }

  const parsed = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = parsed.pathname;
  console.log("[REQ]", req.method, req.url);

  try {
    if (p === "/" || p === "/manifest.json") {
      return sendJson(res, 200, manifest);
    }

    if (p === "/sub/hls.vtt") {
      return await handleMergedHlsSubtitles(req, res, parsed);
    }

    const catMatch = /^\/catalog\/([^/]+)\/([^/]+?)(?:\/([^/]+?))?(?:\.json)?$/.exec(p);
    if (catMatch) {
      const type = decodeURIComponent(catMatch[1]);
      const id = decodeURIComponent(catMatch[2]);
      const extra = parseExtraFromPath(catMatch[3] || "");
      const metas = await getCatalog(type, id, extra);
      return sendJson(res, 200, { metas });
    }

    const metaMatch = /^\/meta\/([^/]+)\/(.+?)(?:\.json)?$/.exec(p);
    if (metaMatch) {
      const type = decodeURIComponent(metaMatch[1]);
      const id = decodeURIComponent(metaMatch[2]);
      const meta = await getMeta(type, id);
      return sendJson(res, 200, { meta });
    }

    const streamMatch = /^\/stream\/([^/]+)\/(.+?)(?:\.json)?$/.exec(p);
    if (streamMatch) {
      const type = decodeURIComponent(streamMatch[1]);
      const id = decodeURIComponent(streamMatch[2]);
      const streams = await getStreams(type, id);
      return sendJson(res, 200, { streams });
    }

    const subMatch = /^\/subtitles\/([^/]+)\/([^/]+?)(?:\/[^/]+?)?(?:\.json)?$/.exec(p);
    if (subMatch) {
      const type = decodeURIComponent(subMatch[1]);
      const id = decodeURIComponent(subMatch[2]);
      const subtitles = await getSubtitles(type, id);
      return sendJson(res, 200, { subtitles });
    }

    sendJson(res, 404, { error: "Not found", path: p });
  } catch (err) {
    console.error("Server error:", err);
    sendJson(res, 500, { error: err && err.message ? err.message : "Internal Server Error" });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`StarDima Addon running on http://127.0.0.1:${PORT}/manifest.json`);
});
