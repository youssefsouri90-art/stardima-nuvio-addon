const http = require("http");
const { URL } = require("url");
const { PORT } = require("./config");
const manifest = require("./manifest");
const { getCatalog } = require("./scrapers/catalog");
const { getMeta } = require("./scrapers/meta");
const { getStreams } = require("./scrapers/streams");

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*"
  });
  res.end(JSON.stringify(payload));
}

const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = parsed.pathname;

  try {
    if (p === "/manifest.json") {
      return sendJson(res, 200, manifest);
    }

    const catMatch = /^\/catalog\/([^/]+)\/([^/.]+)(?:\/(.+))?\.json$/.exec(p);
    if (catMatch) {
      const [, type, catId, extraRaw] = catMatch;
      let search = "";
      let skip = 0;
      if (extraRaw) {
        const extra = decodeURIComponent(extraRaw.replace(/\.json$/, ""));
        const sm = /search=([^&]+)/.exec(extra);
        const km = /skip=(\d+)/.exec(extra);
        if (sm) search = sm[1];
        if (km) skip = Number(km[1]) || 0;
      }
      if (catId === "stardima-series" || catId === "stardima-movies") {
        const metas = await getCatalog(type, search, skip);
        return sendJson(res, 200, { metas });
      }
      return sendJson(res, 200, { metas: [] });
    }

    const metaMatch = /^\/meta\/([^/]+)\/(.+)\.json$/.exec(p);
    if (metaMatch) {
      const [, type, encodedId] = metaMatch;
      const meta = await getMeta(type, decodeURIComponent(encodedId));
      return sendJson(res, 200, { meta });
    }

    const streamMatch = /^\/stream\/([^/]+)\/(.+)\.json$/.exec(p);
    if (streamMatch) {
      const [, type, encodedId] = streamMatch;
      const streams = await getStreams(type, decodeURIComponent(encodedId));
      return sendJson(res, 200, { streams });
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    sendJson(res, 500, { error: err.message || "Server error" });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`StarDima Addon running on http://127.0.0.1:${PORT}/manifest.json`);
});
