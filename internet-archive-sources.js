const { createHash } = require("node:crypto");

const SOURCES = [
  {
    name: "Internet Archive｜默片与早期电影",
    query: "mediatype:movies AND year:[1890 TO 1929] AND licenseurl:*",
  },
  {
    name: "Internet Archive｜30–50年代经典电影",
    query: "mediatype:movies AND year:[1930 TO 1959] AND licenseurl:*",
  },
  {
    name: "Internet Archive｜经典电视节目",
    query: "collection:classic_tv AND mediatype:movies AND licenseurl:*",
  },
  {
    name: "Internet Archive｜经典科幻与恐怖",
    query: "collection:SciFi_Horror AND mediatype:movies AND licenseurl:*",
  },
  {
    name: "Internet Archive｜经典长片档案",
    query: "collection:feature_films AND mediatype:movies AND year:[1900 TO 1969] AND licenseurl:*",
  },
];

const API = "https://archive.org";
const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map();
const VIDEO_EXTENSIONS = new Set([".mp4", ".m4v", ".webm", ".ogv", ".mkv", ".avi", ".mov"]);
const SEARCH_FIELDS = ["identifier", "title", "year", "description", "licenseurl", "creator", "collection"];

async function getJson(url) {
  const existing = cache.get(url);
  if (existing && existing.expiresAt > Date.now()) return existing.value;

  const response = await fetch(url, {
    headers: { "User-Agent": "Milo-s-PK/1.0 (Internet Archive catalog adapter)" },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error(`Internet Archive returned HTTP ${response.status}`);
  const value = await response.json();
  cache.set(url, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  if (cache.size > 800) {
    for (const [key, entry] of cache) {
      if (entry.expiresAt <= Date.now()) cache.delete(key);
    }
    while (cache.size > 800) cache.delete(cache.keys().next().value);
  }
  return value;
}

function asText(value) {
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join("; ");
  if (value && typeof value === "object") return "";
  return value == null ? "" : String(value).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function fileUrl(identifier, name) {
  return `${API}/download/${encodeURIComponent(identifier)}/${name.split("/").map(encodeURIComponent).join("/")}`;
}

function fileRank(file) {
  const name = String(file.name || "");
  const extension = name.slice(name.lastIndexOf(".")).toLowerCase();
  let rank = [".mp4", ".m4v", ".webm", ".ogv", ".mkv", ".avi", ".mov"].indexOf(extension);
  if (rank < 0) rank = 20;
  if (/512kb|360p|480p/i.test(name)) rank -= 2;
  const size = Number(file.size || 0);
  if (size > 2_000_000_000) rank += 3;
  return rank;
}

function playableFiles(files, identifier) {
  const candidates = files
    .filter((file) => {
      const name = String(file.name || "");
      const extension = name.slice(name.lastIndexOf(".")).toLowerCase();
      return VIDEO_EXTENSIONS.has(extension) && file.private !== true && file.private !== "true";
    })
    .sort((a, b) => fileRank(a) - fileRank(b) || String(a.name).localeCompare(String(b.name)));

  const chosen = new Map();
  for (const file of candidates) {
    const name = String(file.name);
    const extension = name.slice(name.lastIndexOf("."));
    const stem = name.slice(0, -extension.length).replace(/(?:[_ .-](?:512kb|360p|480p|720p|1080p|h264|x264|web|small))$/i, "");
    if (!chosen.has(stem)) chosen.set(stem, file);
  }

  return [...chosen.values()].slice(0, 80).map((file, index) => ({
    name: String(file.name).split("/").pop().replace(/\.[^.]+$/, "") || `视频 ${index + 1}`,
    url: fileUrl(identifier, String(file.name)),
  }));
}

async function itemFor(doc) {
  const identifier = asText(doc.identifier);
  if (!identifier) return null;
  const metadata = await getJson(`${API}/metadata/${encodeURIComponent(identifier)}`);
  const videoFiles = playableFiles(metadata.files || [], identifier);
  if (!videoFiles.length) return null;

  const info = metadata.metadata || {};
  const title = asText(doc.title || info.title || identifier);
  const year = asText(doc.year || info.year);
  const description = asText(doc.description || info.description || info.notes);
  const license = asText(doc.licenseurl || info.licenseurl || info.rights);
  const content = [description, license ? `许可信息：${license}` : ""].filter(Boolean).join("\n");

  return {
    vod_id: identifier,
    vod_name: title,
    vod_pic: `${API}/services/img/${encodeURIComponent(identifier)}`,
    vod_remarks: year || (videoFiles.length > 1 ? `${videoFiles.length} 段` : "Internet Archive"),
    vod_year: year,
    vod_actor: asText(doc.creator || info.creator),
    vod_content: content,
    vod_play_from: "Internet Archive",
    vod_play_url: videoFiles.map((file, index) => `${file.name || `播放 ${index + 1}`}\$${file.url}`).join("#"),
  };
}

async function findItems(source, page, keyword) {
  const rows = 24;
  let query = source.query;
  const term = asText(keyword).slice(0, 100);
  if (term) {
    const phrase = term.replace(/[\\"\[\]{}]/g, " ").replace(/\s+/g, " ").trim();
    if (phrase) query += ` AND title:"${phrase}"`;
  }

  const params = new URLSearchParams({ q: query, output: "json", rows: String(rows), start: String((page - 1) * rows) });
  params.append("sort[]", "downloads desc");
  for (const field of SEARCH_FIELDS) params.append("fl[]", field);
  const result = await getJson(`${API}/advancedsearch.php?${params.toString()}`);
  const docs = result.response?.docs || [];
  const limit = 6;
  const items = [];
  for (let offset = 0; offset < docs.length; offset += limit) {
    const batch = docs.slice(offset, offset + limit);
    const resolved = await Promise.all(batch.map((doc) => itemFor(doc).catch(() => null)));
    items.push(...resolved.filter(Boolean));
  }

  return {
    code: 1,
    msg: "Internet Archive results",
    page,
    pagecount: Math.max(1, Math.ceil(Number(result.response?.numFound || 0) / rows)),
    limit: String(rows),
    total: Number(result.response?.numFound || 0),
    list: items,
  };
}

function createSource(source) {
  const key = createHash("md5").update(source.name).digest("hex");
  return {
    meta: { key, name: source.name, type: 3, archive: true },
    api: async (routes) => {
      routes.post("/init", async () => ({}));
      routes.post("/home", async () => ({
        class: [{ type_id: "classic", type_name: source.name }],
      }));
      routes.post("/category", async (request) => {
        const page = Math.max(1, Number(request.body?.page) || 1);
        try {
          return await findItems(source, page, "");
        } catch (error) {
          request.log?.warn({ err: error, source: source.name }, "Internet Archive category request failed");
          return { code: 0, msg: error.message, list: [] };
        }
      });
      routes.post("/search", async (request) => {
        const page = Math.max(1, Number(request.body?.page) || 1);
        try {
          return await findItems(source, page, request.body?.wd);
        } catch (error) {
          request.log?.warn({ err: error, source: source.name }, "Internet Archive search request failed");
          return { code: 0, msg: error.message, list: [] };
        }
      });
      routes.post("/detail", async (request) => {
        const identifier = asText(request.body?.id);
        try {
          const metadata = await getJson(`${API}/metadata/${encodeURIComponent(identifier)}`);
          const info = metadata.metadata || {};
          const doc = {
            identifier,
            title: info.title,
            year: info.year,
            description: info.description || info.notes,
            licenseurl: info.licenseurl || info.rights,
            creator: info.creator,
          };
          const item = await itemFor(doc);
          return { code: item ? 1 : 0, msg: item ? "" : "No playable video file", list: item ? [item] : [] };
        } catch (error) {
          request.log?.warn({ err: error, source: source.name }, "Internet Archive detail request failed");
          return { code: 0, msg: error.message, list: [] };
        }
      });
      routes.post("/play", async (request) => {
        const url = asText(request.body?.id);
        if (!url.startsWith(`${API}/download/`)) return { url: "" };
        return { url };
      });
    },
  };
}

module.exports = SOURCES.map(createSource);
