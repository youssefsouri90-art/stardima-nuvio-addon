module.exports = {
  PORT: Number(process.env.PORT || 7010),
  BASE: "https://www.stardima.com",
  HW_BASE: "https://v2.hyperwatching.com",
  PREFIX: "sd:",
  UA_HEADERS: {
    "User-Agent":
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
    "Accept":
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
  },
};
