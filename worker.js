/**
 * Cloudflare Worker: serves the static site, plus a few small routes
 *
 *   GET /api/drive/<fileId>   →  the .json file (index.json, event.json) from the photo Drive folder
 *
 * Why: Google answers Drive API downloads (alt=media) from some networks with an "automated queries"
 * refusal, and then nobody on that network can search. Here Cloudflare downloads the file instead and
 * keeps a copy for CACHE_S seconds, which also means far fewer calls to Drive.
 *
 * Only .json files inside the main folder or one of its event folders are served, so this cannot be
 * used to fetch anything else from Drive. Settings come from "vars" in wrangler.jsonc.
 *
 *   POST /api/stats           →  add to the usage counters
 *   GET  /api/stats           →  { today, month } visitors, shown on the home page
 *   GET  /api/stats/report    →  daily and monthly numbers per event, shown on the admin page
 *
 * Only totals are stored (day, event, kind, count): no IP address, device id or anything about a person.
 * The browser itself remembers that it was already counted today / this month (see "usage counters" in
 * index.html). The report is not password protected, because the admin login runs in the browser only.
 */
import { DurableObject } from 'cloudflare:workers';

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
    if (/^\/api\/stats(\/report)?$/.test(url.pathname)) {
      try { return await stats(req, url, env); }
      catch (e) { return fail(503, String(e && e.message || e)); }
    }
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
  const age = Date.now() - jsonFiles.at;
  if (jsonFiles.ids.has(id) && age < FOLDERS_S * 1000) return true;
  if (age < RELIST_S * 1000) return false;
  // requests arriving while there is no list yet each read it themselves: refusing them would lose files,
  // and waiting on another request's promise could hang if that visitor leaves
  const ids = await listJsonFiles(env);
  jsonFiles = { at: Date.now(), ids };
  return ids.has(id);
}
async function listJsonFiles(env) {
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
  return ids;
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

/* ================= usage counters ================= */
// visit: people that day · month: people that month · open/search/save: people per event that day ·
// photos: photos downloaded
const KINDS = ['visit', 'month', 'open', 'search', 'save', 'photos'];
const PER_EVENT = ['open', 'search', 'save', 'photos'];
const MAX_EVENTS_DAY = 200;                      // made-up event ids cannot fill the table
const thaiDay = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const json = (o) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
let summary = { until: 0, body: null };          // home page numbers, per isolate

async function stats(req, url, env) {
  const db = env.STATS.get(env.STATS.idFromName('main'));
  if (url.pathname.endsWith('/report')) {
    if (req.method !== 'GET') return fail(405, 'GET only');
    return json(await db.report());
  }
  if (req.method === 'GET') {
    if (summary.until < Date.now()) summary = { body: await db.summary(), until: Date.now() + 30e3 };
    return json(summary.body);
  }
  if (req.method !== 'POST') return fail(405, 'GET or POST');
  if (req.headers.get('origin') !== url.origin) return fail(403, 'same site only');
  const text = await req.text();
  let j = null;
  if (text.length <= 2000) try { j = JSON.parse(text); } catch {}
  if (!j || !Array.isArray(j.hits)) return fail(400, 'bad request');
  const hits = j.hits.slice(0, 10).filter(h => h && KINDS.includes(h.k)).map(h => ({
    k: h.k,
    e: PER_EVENT.includes(h.k) && /^[\w-]{10,60}$/.test(h.e) ? h.e : '',
    n: h.k === 'photos' ? Math.min(500, Math.max(1, Math.floor(+h.n) || 1)) : 1,
  })).filter(h => h.e || !PER_EVENT.includes(h.k));
  if (hits.length) await db.add(hits);
  if (hits.some(h => h.k === 'visit')) summary.until = 0;
  return json({ ok: true });
}

export class Stats extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS counts (
      day TEXT, event TEXT, kind TEXT, n INTEGER NOT NULL, at INTEGER NOT NULL,
      PRIMARY KEY (day, event, kind)) WITHOUT ROWID`);     // day is YYYY-MM for kind "month"
  }
  add(hits) {
    const day = thaiDay(), now = Date.now();
    for (const h of hits) {
      if (h.e) {
        const evs = this.sql.exec('SELECT DISTINCT event FROM counts WHERE day = ?', day).toArray().map(r => r.event);
        if (evs.length >= MAX_EVENTS_DAY && !evs.includes(h.e)) continue;
      }
      this.sql.exec(`INSERT INTO counts VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (day, event, kind) DO UPDATE SET n = n + excluded.n, at = excluded.at`,
        h.k === 'month' ? day.slice(0, 7) : day, h.e, h.k, h.n, now);
    }
  }
  summary() {
    const day = thaiDay();
    const get = (d, k) => (this.sql.exec(`SELECT n FROM counts WHERE day = ? AND event = '' AND kind = ?`, d, k).toArray()[0] || { n: 0 }).n;
    return { today: get(day, 'visit'), month: get(day.slice(0, 7), 'month') };
  }
  /** last 31 days by day and event, last 12 months by month and event */
  report() {
    const day = thaiDay(), [y, m] = day.split('-').map(Number);
    const from = new Date(Date.parse(day) - 30 * 864e5).toISOString().slice(0, 10);
    const fromMonth = new Date(Date.UTC(y, m - 12, 1)).toISOString().slice(0, 7);
    const all = (q, ...a) => this.sql.exec(q, ...a).toArray();
    return {
      day,
      last: all('SELECT MAX(at) AS t FROM counts')[0].t,
      since: all(`SELECT MIN(day) AS d FROM counts WHERE kind <> 'month'`)[0].d,
      days: all(`SELECT day AS d, event AS e, kind AS k, n FROM counts WHERE day >= ? AND kind <> 'month'`, from),
      months: all(`SELECT substr(day, 1, 7) AS d, event AS e, kind AS k, SUM(n) AS n FROM counts WHERE day >= ? GROUP BY 1, 2, 3`, fromMonth),
    };
  }
}
