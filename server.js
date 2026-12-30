import http from 'node:http';
import { readFile } from 'node:fs/promises';
const E = process.env, cache = new Map();

async function get(url, headers = {}, ttl = 30) {
  const hit = cache.get(url);
  if (hit && hit.until > Date.now()) return hit.data;
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(`${new URL(url).host}: HTTP ${r.status}`);
  const data = await r.json();
  if (cache.size > 500) cache.clear();
  cache.set(url, { data, until: Date.now() + ttl * 1000 });
  return data;
}
const pump = q => get('https://frontend-api-v3.pump.fun/coins/search-unrestricted?' + q,
  { origin: 'https://pump.fun', 'user-agent': 'Mozilla/5.0' }, 60);
const dex = (path, ttl) => get('https://api.dexscreener.com' + path, {}, ttl);
const st = (path, ttl) => {
  if (!E.SOLANATRACKER_API_KEY) throw new Error('SOLANATRACKER_API_KEY fehlt in .env');
  return get('https://data.solanatracker.io' + path, { 'x-api-key': E.SOLANATRACKER_API_KEY }, ttl);
};

let bearer;
async function x(path) {
  if (!bearer) {
    const basic = Buffer.from(`${E.X_CONSUMER_KEY}:${E.X_CONSUMER_SECRET}`).toString('base64');
    const r = await fetch('https://api.x.com/oauth2/token', { method: 'POST',
      headers: { authorization: 'Basic ' + basic, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials' });
    if (!r.ok) throw new Error('X-Login fehlgeschlagen: HTTP ' + r.status);
    bearer = (await r.json()).access_token;
  }
  return get('https://api.x.com/2' + path, { authorization: 'Bearer ' + bearer }, 3600);
}

async function xInfo(link, search) {
  if (!E.X_CONSUMER_KEY) return { error: 'X-Keys fehlen' };
  const out = {};
  try {
    const m = String(link || '').match(/(?:x|twitter)\.com\/([^/?#]+)(?:\/status\/(\d+))?/i);
    const uf = 'user.fields=created_at,public_metrics,verified,description';
    if (m?.[2]) {
      const t = await x(`/tweets/${m[2]}?expansions=author_id&tweet.fields=public_metrics,created_at&${uf}`);
      out.tweet = t.data; out.user = t.includes?.users?.[0];
    } else if (m && /^\w{1,15}$/.test(m[1]) && m[1] !== 'i') {
      out.user = (await x(`/users/by/username/${m[1]}?${uf}`)).data;
    }
    if (search) {
      const q = encodeURIComponent(`("${search.name.replace(/"/g, '')}" OR "$${search.symbol.replace(/"/g, '')}") -is:retweet`);
      const s = await x(`/tweets/search/recent?query=${q}&max_results=50&tweet.fields=public_metrics`);
      out.posts = s.data?.length || 0;
      out.likes = (s.data || []).reduce((a, p) => a + p.public_metrics.like_count, 0);
    }
  } catch (e) { out.error = e.message; }
  return out;
}

async function devInfo(wallet) {
  if (!wallet) return null;
  try {
    const list = await pump(`creator=${encodeURIComponent(wallet)}&offset=0&limit=50&includeNsfw=false&sort=created_timestamp&order=DESC&program=pump`);
    return { launches: list.length, migrated: list.filter(c => c.complete).length,
      best: Math.max(0, ...list.map(c => c.ath_market_cap || c.usd_market_cap || 0)) };
  } catch (e) { return { error: e.message }; }
}

async function copies(name, symbol, mint) {
  const found = new Map();
  for (const q of new Set([symbol, name].filter(Boolean))) {
    const r = await dex('/latest/dex/search?q=' + encodeURIComponent(q), 120);
    for (const p of r.pairs || []) {
      const b = p.baseToken, same = s => s?.toLowerCase() === q.toLowerCase();
      if (p.chainId !== 'solana' || b.address === mint || !(same(b.name) || same(b.symbol))) continue;
      const old = found.get(b.address) || { mint: b.address, name: b.name, symbol: b.symbol, mc: 0, created: null, migrated: false };
      old.mc = Math.max(old.mc, p.marketCap || 0);
      if (p.pairCreatedAt) old.created = Math.min(old.created || Infinity, p.pairCreatedAt);
      if (p.dexId !== 'pumpfun') old.migrated = true;
      found.set(b.address, old);
    }
  }
  return [...found.values()].sort((a, b) => b.mc - a.mc);
}

function norm(d) {
  const t = d.token || {}, p = d.pools?.[0] || {}, r = d.risk || {};
  const created = (t.creation?.created_time * 1000) || p.createdAt || null;
  return { mint: t.mint, name: t.name || '?', symbol: t.symbol || '?', image: t.image,
    twitter: t.twitter || t.strictSocials?.twitter || t.extensions?.twitter,
    website: t.website || t.extensions?.website, telegram: t.telegram || t.extensions?.telegram,
    dev: t.creation?.creator || p.deployer, market: `${p.market || ''} ${t.createdOn || ''}`,
    mc: p.marketCap?.usd || 0, volume: p.txns?.volume24h ?? p.txns?.volume ?? null,
    holders: d.holders ?? null, fees: r.fees?.total ?? null, curve: p.curvePercentage ?? null,
    bundle: r.bundlers?.totalPercentage ?? null, snipers: r.snipers?.totalPercentage ?? null,
    insiders: r.insiders?.totalPercentage ?? null, top10: r.top10 ?? null, created };
}

function score(c, dev, xi, dup) {
  let s = 50; const why = [];
  const add = (n, t) => { s += n; why.push([n, t]); };
  if (c.bundle != null) add(c.bundle < 15 ? 10 : c.bundle < 26 ? 0 : -25, `Bundler ${c.bundle.toFixed(1)} %`);
  if (c.top10 > 30) add(-10, `Top 10 halten ${c.top10.toFixed(0)} %`);
  if (dev && !dev.error) {
    if (dev.best > 100000) add(15, 'Dev hatte schon einen Coin über 100K');
    else if (dev.launches > 10 && !dev.migrated) add(-20, `${dev.launches}+ Launches ohne Migration`);
    else if (dev.migrated) add(8, `Dev: ${dev.migrated} migriert`);
  }
  const f = xi?.user?.public_metrics?.followers_count;
  if (f != null) add(f > 10000 ? 15 : f > 1000 ? 7 : -5, `X: ${f} Follower`);
  if (xi?.posts >= 20) add(10, 'Meme wird auf X gerade besprochen');
  if (dup?.some(d => d.migrated)) add(-10, 'Meme gab es schon migriert');
  else if (dup?.length > 5) add(-5, `${dup.length} gleichnamige Coins`);
  s = Math.max(0, Math.min(100, s));
  return { score: s, verdict: s >= 70 ? 'Stark' : s >= 50 ? 'Beobachten' : 'Schwach', why };
}

const api = {
  async lookup(q) {
    const ca = (q.get('ca') || '').trim();
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(ca)) throw new Error('Das ist keine gültige Solana-CA.');
    let c, note;
    try { c = norm(await st('/tokens/' + ca)); } catch (e) { note = e.message; }
    const pc = (await pump(`searchTerm=${ca}&offset=0&limit=5&includeNsfw=true`).catch(() => [])).find(p => p.mint === ca);
    const pairs = await dex('/token-pairs/v1/solana/' + ca).catch(() => []);
    const pr = pairs[0];
    if (!c && !pc && !pr) throw new Error('Coin nicht gefunden. ' + (note || ''));
    c ||= { mint: ca, name: pc?.name || pr.baseToken.name, symbol: pc?.symbol || pr.baseToken.symbol,
      image: pc?.image_uri || pr?.info?.imageUrl, mc: pc?.usd_market_cap || pr?.marketCap || 0 };
    c.twitter ||= pc?.twitter || pr?.info?.socials?.find(s => s.type === 'twitter')?.url;
    c.dev ||= pc?.creator;
    c.volume = pr?.volume?.h24 ?? c.volume;
    c.ath = pc?.ath_market_cap;
    c.migrated = pc?.complete || pairs.some(p => p.dexId !== 'pumpfun');
    const [dev, xi, dup] = await Promise.all([devInfo(c.dev), xInfo(c.twitter, c), copies(c.name, c.symbol, ca).catch(() => null)]);
    return { coin: c, dev, x: xi, copies: dup, note, ...score(c, dev, xi, dup) };
  },

  async final(q) {
    const max = Number(q.get('bundle')) || 26;
    const raw = await st('/tokens/multi/graduating?minHolders=10', 45);
    const list = (Array.isArray(raw) ? raw : raw.tokens || []).map(norm).filter(c =>
      /pump|mayhem|stonk|bonk|launchpad|bags|liquid/i.test(c.market) &&
      c.created && Date.now() - c.created <= 3600000 &&
      c.mc >= 3000 && c.holders >= 10 && c.fees >= 0.5 &&
      c.bundle != null && c.bundle <= max && (c.twitter || c.website || c.telegram)
    ).slice(0, 12);
    const coins = await Promise.all(list.map(async c => {
      const [dev, xi] = await Promise.all([devInfo(c.dev), xInfo(c.twitter)]);
      return { coin: c, dev, x: xi, ...score(c, dev, xi) };
    }));
    return { coins: coins.sort((a, b) => b.score - a.score) };
  },

  async market(q) {
    const h = q.get('h') === '6' ? 'h6' : 'h24';
    const raw = await st('/tokens/volume/' + (h === 'h6' ? '6h' : '24h'), 300);
    const list = (Array.isArray(raw) ? raw : raw.tokens || []).map(norm).filter(c => /pump/i.test(c.market + c.mint)).slice(0, 30);
    const pairs = list.length ? await dex('/tokens/v1/solana/' + list.map(c => c.mint).join(','), 120) : [];
    for (const c of list) c.volume = pairs.filter(p => p.baseToken.address === c.mint).reduce((a, p) => a + (p.volume?.[h] || 0), 0);
    list.sort((a, b) => b.volume - a.volume);
    const themes = { KI: /\b(ai|agent|gpt|claude|grok|bot)\b/i, Tiere: /dog|inu|cat|frog|pepe|penguin|monkey|fish|bird/i,
      Politik: /trump|elon|maga|biden|president/i, Feiertage: /christmas|xmas|santa|new ?year|2027/i };
    const groups = {};
    for (const c of list) {
      const k = Object.keys(themes).find(k => themes[k].test(`${c.name} ${c.symbol}`)) || 'Sonstige';
      const g = groups[k] ||= { name: k, volume: 0, count: 0, top: c.symbol };
      g.volume += c.volume; g.count++;
    }
    return { total: list.reduce((a, c) => a + c.volume, 0), coins: list,
      narratives: Object.values(groups).sort((a, b) => b.volume - a.volume) };
  }
};

http.createServer(async (req, res) => {
  const send = (code, type, body, extra = {}) => { res.writeHead(code, { 'content-type': type, ...extra }); res.end(body); };
  if (E.APP_PASSWORD) {
    const pw = Buffer.from((req.headers.authorization || '').split(' ')[1] || '', 'base64').toString().split(':').slice(1).join(':');
    if (pw !== E.APP_PASSWORD) return send(401, 'text/plain', 'Passwort nötig', { 'www-authenticate': 'Basic realm="scope"' });
  }
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/') return send(200, 'text/html; charset=utf-8', await readFile(new URL('./public/index.html', import.meta.url)));
    const fn = url.pathname.slice(5);
    if (url.pathname.startsWith('/api/') && Object.hasOwn(api, fn))
      return send(200, 'application/json', JSON.stringify(await api[fn](url.searchParams)));
    send(404, 'text/plain', 'Nicht gefunden');
  } catch (e) { send(502, 'application/json', JSON.stringify({ error: e.message })); }
}).listen(E.PORT || 3000, () => console.log('Läuft auf Port ' + (E.PORT || 3000)));
