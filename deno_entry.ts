import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

const manifest = require("./src/manifest.js");
const { getCatalog } = require("./src/scrapers/catalog.js");
const { getMeta } = require("./src/scrapers/meta.js");
const { getStreams } = require("./src/scrapers/streams.js");

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "*",
  "Content-Type": "application/json; charset=utf-8"
};

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: CORS_HEADERS
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (path === "/" || path === "/manifest.json") {
    return jsonResponse(manifest);
  }

  // مسار الكاتالوج: /catalog/:type/:id.json أو /catalog/:type/:id/:extra.json
  const catalogMatch = /^\/catalog\/([^/]+)\/([^/.]+)(?:\/([^/.]+))?\.json$/i.exec(path);
  if (catalogMatch) {
    const [, type, id, extraRaw] = catalogMatch;
    const extraParams = new URLSearchParams(extraRaw ? decodeURIComponent(extraRaw) : "");
    const skip = Number(extraParams.get("skip") || url.searchParams.get("skip") || 0) || 0;
    const search = extraParams.get("search") || url.searchParams.get("search") || "";
    try {
      const metas = await getCatalog({ type, id, skip, search });
      return jsonResponse({ metas });
    } catch (err) {
      return jsonResponse({ metas: [], error: String(err) }, 200);
    }
  }

  // مسار الميتا: /meta/:type/:id.json
  const metaMatch = /^\/meta\/([^/]+)\/(.+)\.json$/i.exec(path);
  if (metaMatch) {
    const [, type, rawId] = metaMatch;
    const id = decodeURIComponent(rawId);
    try {
      const meta = await getMeta({ type, id });
      return jsonResponse({ meta });
    } catch (err) {
      return jsonResponse({ meta: null, error: String(err) }, 200);
    }
  }

  // مسار الروابط: /stream/:type/:id.json
  const streamMatch = /^\/stream\/([^/]+)\/(.+)\.json$/i.exec(path);
  if (streamMatch) {
    const [, type, rawId] = streamMatch;
    const id = decodeURIComponent(rawId);
    try {
      const streams = await getStreams({ type, id });
      return jsonResponse({ streams });
    } catch (err) {
      return jsonResponse({ streams: [], error: String(err) }, 200);
    }
  }

  return jsonResponse({ error: "Not found", path }, 404);
});
