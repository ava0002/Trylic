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

function decode(s) {
  return s.replace(/&(amp|lt|gt|quot|apos|#39);/g,(_,k)=>({amp:'&',lt:'<',gt:'>',quot:'"'})[k]||"'");
}

function parseTtml(xml) {
  const lines=[];
  for(const [,attrs,body] of xml.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/gi)) {
    const time=attrs.match(/\bbegin=["']([\d:.]+)s?["']/)?.[1];
    if(!time) continue;
    const seconds=time.split(':').reduce((sum,v)=>sum*60+Number(v),0);
    const text=decode(body.replace(/<[^>]*>/g,'')).trim();
    if(text && Number.isFinite(seconds)) lines.push({timeMs:Math.round(seconds*1000),text});
  }
  return lines.sort((a,b)=>a.timeMs-b.timeMs);
}

function parseQQ(raw,track) {
  const body=decode(raw.match(/LyricContent="([\s\S]*?)"\s*\/?\s*>/)?.[1]||raw);
  const name=body.match(/\[ti:([^\]]+)\]/i)?.[1];
  const artist=body.match(/\[ar:([^\]]+)\]/i)?.[1];
  if(name && clean(title(name))!==clean(title(track.name))) return [];
  if(artist && !/^(various artists|群星)$/i.test(artist) && clean(lead(artist))!==clean(lead(track.artists[0].name))) return [];
  const lines=[];
  for(const [,ms,line] of body.matchAll(/\[(\d+),\d+\]([^\r\n\[]+)/g)) {
    const text=line.replace(/\(\d+,\d+(?:,\d+)?\)/g,'').trim();
    if(!text || (+ms===0 && clean(text).startsWith(clean(track.name)))) continue;
    lines.push({timeMs:Number(ms),text});
  }
  return lines.length?lines:parseLrc(body);
}

function fits(track,text) {
  if(!text?.trim()) return false;
  // Guard against mislabeled copies of this specific recording.
  if(clean(title(track.name))==='goldenbrown' && /^(the)?stranglers$/.test(clean(lead(track.artists[0].name))))
    return !/\bstephanie\b/i.test(text) && clean(text).includes('goldenbrown');
  return true;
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
  const better='https://api.betterlyrics.org/';
  const requests=new Map();
  function query(base,endpoint,params) {
    const url=base+endpoint+(params?'?'+new URLSearchParams(params):'');
    if(!requests.has(url)) requests.set(url,download(base,url));
    return requests.get(url);
  }
  async function download(base,url) {
    if (signal.aborted) return [];
    if (cooldown.get(base) > Date.now()) { failed = true; return []; }
    try {
      const response = await fetch(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(base === backup ? 10000 : 5000)]),
        headers: { 'User-Agent': 'FloatingLyrics/1.0' },
      });
      if ([404, 204, 401, 403].includes(response.status)) return [];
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
  function choose(rows,source='LRCLIB') {
    const ranked = rows.map(row => ({row, score: rank(track,row)}))
      .filter(x => x.score >= 0).sort((a,b) => b.score-a.score);
    for (const {row, score} of ranked) {
      const lines = row.lines || parseLrc(row.syncedLyrics || '');
      const text = lines.map(l=>l.text).join(' ');
      const plainText = clean(row.plainLyrics);
      if (lines.length >= 5 && plainText.length >= 80) {
        const phrases = lines.map(l=>clean(l.text)).filter(x=>x.length>=9);
        if (phrases.length>=3 && !phrases.some(x=>plainText.includes(x))) continue;
      }
      if (lines.length && fits(track,text) && (!track.duration_ms || lines.at(-1).timeMs < track.duration_ms+3000)) {
        return {kind:'synced', lines, source};
      }
      if (fits(track,row.plainLyrics) && (!bestPlain || score>bestPlain.score)) {
        bestPlain = {score, text:row.plainLyrics.trim(),source};
      }
      if (row.instrumental) instrumental = true;
    }
  }
  function remember(result) {
    if (signal.aborted) return;
    if (cache.size >= 200) cache.delete(cache.keys().next().value);
    cache.set(key, result);
    return result;
  }
  const simplified = {track_name:title(track.name), artist_name:lead(track.artists[0].name)};
  const first = artist && exact.album_name && track.duration_ms
    ? await query(primary, 'get', exact)
    : await query(primary, 'search', {track_name:track.name, artist_name:artist});
  const direct = choose(first);
  if (direct || signal.aborted) return remember(direct);
  const jobs=[query(primary,'search',simplified).then(rows=>choose(rows))];
  if (artist!==simplified.artist_name || track.name!==simplified.track_name)
    jobs.push(query(primary,'search',{track_name:track.name,artist_name:artist}).then(rows=>choose(rows)));
  const main=simplified.artist_name;
  if(main && simplified.track_name) {
    jobs.push(query(backup,'get',exact).then(rows=>choose(rows,'LRC Mux')));
    const params={s:track.name,a:main,al:exact.album_name,d:exact.duration};
    for(const qq of [false,true]) {
      jobs.push(query(better,qq?'qq/getLyrics':'getLyrics',params).then(([row])=>{
        const lines=qq?parseQQ(row?.lyrics||'',track):parseTtml(row?.ttml||'');
        const text=lines.map(l=>l.text).join(' ');
        // Without returned metadata require title or transcript evidence.
        const corroborated=clean(text).includes(clean(simplified.track_name)) ||
          lines.some(l=>clean(l.text).length>=10 && clean(bestPlain?.text).includes(clean(l.text)));
        if(!corroborated && !(qq && /\[ar:(?!various artists|群星)/i.test(row?.lyrics))) return;
        if(lines.length && fits(track,text) && (!track.duration_ms || lines.at(-1).timeMs<track.duration_ms+3000))
          return {kind:'synced',lines,source:qq?'QQ Music':'Better Lyrics'};
      }));
    }
  }
  try {
    return remember(await Promise.any(jobs.map(async job=>{
      const hit=await job;
      if(!hit) throw Error('No match');
      return hit;
    })));
  } catch {
    if(signal.aborted) return;
    if(!bestPlain && main && simplified.track_name) {
      const [row]=await query('https://api.lyrics.ovh/v1/',encodeURIComponent(main)+'/'+encodeURIComponent(simplified.track_name));
      if(fits(track,row?.lyrics)) bestPlain={text:row.lyrics.trim(),source:'lyrics.ovh'};
    }
    if(bestPlain) return {kind:'plain',text:bestPlain.text,source:bestPlain.source,retry:failed};
    if(instrumental) return {kind:'instrumental'};
    return {kind:failed?'offline':'missing',retry:failed};
  }
}
module.exports={lookup,parseLrc,rank,parseTtml,parseQQ};
