/**
 * Cloudflare Worker: serves the static site, plus one small route
 *
 *   GET /api/drive/<fileId>   →  the .json file (index.json, event.json) from the photo Drive folder
 *
 * Why: Google answers Drive API downloads (alt=media) from some networks with an "automated queries"
 * refusal, and then nobody on that network can search. Here Cloudflare downloads the file instead and
 * keeps a copy for CACHE_S seconds, which also means far fewer calls to Drive.
 *
 * Only .json files inside the main folder or one of its event folders are served, so this cannot be
 * used to fetch anything else from Drive. Settings come from "vars" in wrangler.jsonc.
 */
const DAPI = 'https://www.googleapis.com/drive/v3/files';
const CACHE_S = 300;                 // copy of a file kept this long
const FOLDERS_S = 600;               // list of allowed .json files kept this long
const MAX_BYTES = 50e6;
const MEM_MAX_BYTES = 20e6;          // files kept in memory only up to this size

const mem = new Map();               // id → { until, body }; per isolate, best effort

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/api\/drive\/([\w-]{10,100})$/);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (!m) return fail(404, 'not found');
    if (req.method !== 'GET') return fail(405, 'GET only');
    try { return await driveJson(m[1], env, ctx); }
    catch (e) { return fail(502, String(e && e.message || e)); }
  },
};

async function driveJson(id, env, ctx) {
  const now = Date.now(), hit = mem.get(id);
  if (hit && hit.until > now) return ok(hit.body, 'memory');

  const cache = caches.default, key = new Request(`https://drive-proxy.internal/${id}`);
  const cached = await cache.match(key).catch(() => null);
  if (cached) return ok(await cached.text(), 'cache');

  const meta = await google(env, `/${id}`, '&fields=name,size,trashed');
  if (!meta.ok) return fail(meta.status === 404 ? 404 : 502, `Drive meta ${meta.status}`);
  const f = await meta.json();
  if (f.trashed || !/\.json$/i.test(f.name || '')) return fail(403, 'only .json files');
  if (+f.size > MAX_BYTES) return fail(413, 'file too large');
  if (!(await inPhotoFolder(id, env))) return fail(403, 'file is not in the photo folder');

  const r = await google(env, `/${id}`, '&alt=media');
  if (!r.ok) return fail(502, `Drive download ${r.status}`);
  const body = await r.text();
  try { JSON.parse(body); } catch { return fail(502, 'not valid JSON'); }

  if (body.length <= MEM_MAX_BYTES) mem.set(id, { until: now + CACHE_S * 1000, body });
  ctx.waitUntil(cache.put(key, new Response(body, { headers: { 'cache-control': `public, max-age=${CACHE_S}` } })).catch(() => {}));
  return ok(body, 'drive');
}

/**
 * is the file a .json in the main folder or in a folder directly inside it (one per event)?
 * Drive does not show "parents" to an API key, so the .json files of those folders are listed instead.
 * A file not in the list makes it be listed again (at most every RELIST_S seconds), so a newly
 * uploaded index.json works at once.
 */
const RELIST_S = 20;
let jsonFiles = { at: 0, ids: new Set() };
async function inPhotoFolder(id, env) {
  if (jsonFiles.ids.has(id) && Date.now() - jsonFiles.at < FOLDERS_S * 1000) return true;
  if (Date.now() - jsonFiles.at < RELIST_S * 1000) return false;
  jsonFiles.at = Date.now();
  const list = async (q) => {
    const out = [];
    let page = '';
    do {
      const r = await google(env, '', `&q=${encodeURIComponent(q)}&pageSize=1000&fields=nextPageToken,files(id)&includeItemsFromAllDrives=true${page && '&pageToken=' + page}`);
      if (!r.ok) throw new Error(`Drive list ${r.status}`);
      const j = await r.json();
      out.push(...(j.files || []).map(x => x.id));
      page = j.nextPageToken || '';
    } while (page);
    return out;
  };
  const folders = [env.DRIVE_FOLDER, ...await list(`'${env.DRIVE_FOLDER}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`)];
  const ids = new Set();
  // one query per folder: Drive refuses "'a' in parents or 'b' in parents" to an API key
  for (let i = 0; i < folders.length; i += 8) {
    const found = await Promise.all(folders.slice(i, i + 8).map(f => list(`'${f}' in parents and name contains '.json' and trashed=false`)));
    found.flat().forEach(x => ids.add(x));
  }
  jsonFiles = { at: Date.now(), ids };
  return ids.has(id);
}

/** the API key only allows this site, so the request says it comes from this site */
function google(env, path, query) {
  return fetch(`${DAPI}${path}?key=${env.DRIVE_KEY}&supportsAllDrives=true${query}`, { headers: { Referer: env.SITE_URL } });
}

const ok = (body, from) => new Response(body, {
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache', 'x-drive-proxy': from },
});
const fail = (status, msg) => new Response(JSON.stringify({ error: msg }), {
  status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-drive-proxy': 'error' },
});
