const { PREFIX } = require("./config");

module.exports = {
  id: "org.nuvio.stardima.dubbed",
  version: "1.0.0",
  name: "StarDima المدبلج",
  description: "كاتالوج وميتا وروابط مشاهدة للمحتوى المدبلج من StarDima بدون TMDB",
  resources: ["catalog", "meta", "stream", "subtitles"],
  types: ["series", "movie"],
  idPrefixes: [PREFIX],
  catalogs: [
    {
      type: "series",
      id: "stardima-series",
      name: "مسلسلات StarDima",
      extra: [{ name: "search", isRequired: false }, { name: "skip", isRequired: false }]
    },
    {
      type: "movie",
      id: "stardima-movies",
      name: "أفلام StarDima",
      extra: [{ name: "search", isRequired: false }, { name: "skip", isRequired: false }]
    }
  ]
};
