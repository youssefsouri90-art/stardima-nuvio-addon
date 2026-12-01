const __origFetch = typeof fetch === "function" ? fetch : globalThis.fetch;
async function __proxiedFetch(url, init = {}) {
  const proxyBase = String(process.env.FETCH_PROXY_URL || "").trim();
  const rawUrl = String(url);
  const mergedHeaders = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept":
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
    "Referer": "https://www.stardima.com/",
    ...(init && init.headers ? init.headers : {})
  };
  const nextInit = { ...init, headers: mergedHeaders };

  if (!proxyBase || rawUrl.startsWith(proxyBase)) {
    return __origFetch(rawUrl, nextInit);
  }
  const proxied = proxyBase.includes("{url}")
    ? proxyBase.replace("{url}", encodeURIComponent(rawUrl))
    : proxyBase.replace(/\/+$/, "") + "?url=" + encodeURIComponent(rawUrl);
  return __origFetch(proxied, nextInit);
}
