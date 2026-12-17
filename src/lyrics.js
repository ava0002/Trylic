const cache = new Map();
const cooldown = new Map();
const primary = 'https://lrclib.net/api/';
const backup = 'https://api.lrcmux.dev/compat/lrclib/api/';
const clean = s => (s || '').normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
  .replace(/[^\p{L}\p{N}]/gu, '');
const title = s => s.replace(/\s*[(\[](?:feat\.?|ft\.?|featuring|with)\s+[^)\]]+[)\]]/gi, '')
  .replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i, '')
  .replace(/\s*(?:-|\(|\[)\s*(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?[)\]]?$/i, '').trim();
const lead = s => s.split(/,\s+|\s+(?:&|feat\.?|ft\.?|featuring|x)\s+/i)[0].trim();

function parseLrc(raw) {
  const lines = [];
  const offset = Number(raw.match(/\[offset:([+-]?\d+)\]/i)?.[1] || 0);
  for (const row of raw.split(/\r?\n/)) {
    const tag = /\[(\d+):(\d{2})(?:[.:](\d+))?\]/g;
    const text = row.replace(tag, '').replace(/<\d+:\d+(?:\.\d+)?>/g, '').trim();
    if (!text) continue;
    for (const [, m, s, f = ''] of row.matchAll(tag)) {
      lines.push({ timeMs: Math.max(0, (+m * 60 + +s) * 1000 + Number((f+'000').slice(0,3)) - offset), text });
    }
  }
  return lines.sort((a,b) => a.timeMs - b.timeMs);
}

function rank(track, row) {
  if (!row?.trackName || clean(title(row.trackName)) !== clean(title(track.name))) return -1;
  const artist = track.artists[0]?.name || '';
  const same = clean(artist) === clean(row.artistName);
  const album = !!track.album?.name && clean(track.album.name) === clean(row.albumName);
  const diff = row.duration && track.duration_ms ? Math.abs(row.duration * 1000 - track.duration_ms) : null;
  if (diff !== null && diff > 12000) return -1;
  if (!artist) {
    if (!album || diff === null || diff > 2000) return -1;
  } else if (!same) {
    if (!row.artistName || clean(lead(artist)) !== clean(lead(row.artistName))) return -1;
    if (!album && (diff === null || diff > 4500)) return -1;
  }
  return (clean(track.name) === clean(row.trackName) ? 10 : 0) + (same ? 5 : 0) + (album ? 4 : 0) + (diff === null ? 0 : 12 - diff/1000);
}

async function lookup(track, signal) {
  const artist = track.artists.map(a => a.name).join(', ');
  const exact = { track_name: track.name, artist_name: artist, album_name: track.album?.name || '',
    duration: String(Math.round((track.duration_ms || 0)/1000)) };
  const key = JSON.stringify(exact);
  if (cache.has(key)) return cache.get(key);
  let failed = false;
  let bestPlain;
  let instrumental = false;
  async function query(base, endpoint, params) {
    if (signal.aborted) return [];
    if (cooldown.get(base) > Date.now()) { failed = true; return []; }
    try {
      const response = await fetch(base + endpoint + '?' + new URLSearchParams(params), {
        signal: AbortSignal.any([signal, AbortSignal.timeout(base === backup ? 10000 : 5000)]),
        headers: { 'User-Agent': 'FloatingLyrics/1.0' },
      });
      if ([404, 204].includes(response.status)) return [];
      if (response.status === 429) {
        const delay = Number(response.headers.get('retry-after')) || 60;
        cooldown.set(base, Date.now() + delay * 1000);
      }
      if (!response.ok) throw new Error('Lookup unavailable');
      const data = await response.json();
      return Array.isArray(data) ? data : [data];
    } catch {
      failed = true;
      return [];
    }
  }
  function choose(rows) {
    const ranked = rows.map(row => ({row, score: rank(track,row)}))
      .filter(x => x.score >= 0).sort((a,b) => b.score-a.score);
    for (const {row, score} of ranked) {
      const lines = parseLrc(row.syncedLyrics || '');
      if (lines.length && lines.some(l => !track.duration_ms || l.timeMs < track.duration_ms)) {
        const result = {kind:'synced', lines};
        if (cache.size >= 200) cache.delete(cache.keys().next().value);
        cache.set(key, result);
        return result;
      }
      if (row.plainLyrics?.trim() && (!bestPlain || score > bestPlain.score)) {
        bestPlain = {score, text:row.plainLyrics.trim()};
      }
      if (row.instrumental) instrumental = true;
    }
  }
  const first = artist && exact.album_name && track.duration_ms
    ? await query(primary, 'get', exact)
    : await query(primary, 'search', {track_name:track.name, artist_name:artist});
  let hit = choose(first);
  if (hit || signal.aborted) return hit;
  const simplified = {track_name:title(track.name), artist_name:lead(track.artists[0].name)};
  const searches = [query(primary, 'search', simplified)];
  if (artist) searches.push(query(backup, 'get', exact));
  if (artist !== simplified.artist_name || track.name !== simplified.track_name) {
    searches.push(query(primary,'search',{track_name:track.name,artist_name:artist}));
  }
  // Return the first timed match without waiting for a slow fallback.
  try {
    hit = await Promise.any(searches.map(async search => {
      const rows = await search;
      const found = !signal.aborted && choose(rows);
      if (!found) throw new Error('No timed match');
      return found;
    }));
    return hit;
  } catch {
    if (bestPlain) return {kind:'plain', text:bestPlain.text, retry:failed};
    if (instrumental) return {kind:'instrumental'};
    return {kind: failed ? 'offline' : 'missing', retry:failed};
  }
}
module.exports = {lookup, parseLrc, rank};
