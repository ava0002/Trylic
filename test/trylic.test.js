const test = require('node:test');
const assert = require('node:assert/strict');
const { playback } = require('../src/media');
const { stabilize } = require('../src/clock');
const { lookup, rank, parseLrc } = require('../src/lyrics');

const data = { title: 'City Lights', artist: 'Echo — Skyline', position: 1000, duration: 180000, playing: true };
const sample = playback(data);
test('Windows metadata and app isolation', () => {
  assert.equal(sample.item.artists[0].name, 'Echo');
  assert.equal(sample.item.album.name, 'Skyline');
  assert.notEqual(sample.item.id, playback(data, 'spotify').item.id);
  assert.equal(playback({ missing: true }), null);
});
test('whole-second jitter, seek and pause', () => {
  const previous = { playback: sample, at: 0 };
  assert.ok(Math.abs(stabilize(sample, previous, 200).progress_ms - 1200) < 30);
  assert.equal(stabilize(playback({...data, position: 9000}), previous, 200).progress_ms, 9000);
  assert.equal(stabilize(playback({...data, playing: false}), previous, 200).progress_ms, 1000);
});
test('repeated LRC timestamps and offset', () => {
  assert.deepEqual(parseLrc('[offset:100]\n[00:01.5][01:03.01]text').map(l => l.timeMs), [1400, 62910]);
});
test('reject a different recording', () => {
  for (const artistName of ['Another', 'Echo']) {
    assert.equal(rank(sample.item, {trackName:data.title, artistName, duration:250}), -1);
  }
});
test('recover after a service outage and prefer timed lyrics', async t => {
  const query = () => lookup(sample.item, new AbortController().signal);
  const row = { trackName:data.title, artistName:'Echo', duration:180, plainLyrics:'a line' };
  const mock = t.mock.method(global, 'fetch', async () => new Response(null, {status:503}));
  assert.equal((await query()).kind, 'offline');
  mock.mock.mockImplementation(async () => Response.json(row));
  assert.equal((await query()).kind, 'plain');
  mock.mock.mockImplementation(async url => Response.json(url.includes('lrcmux') ? {...row, syncedLyrics:'[00:01.00]a line'} : row));
  assert.equal((await query()).kind, 'synced');
});

test('Golden Brown ignores a mislabeled Stephanie result and tries another release', async t => {
  const song = {name:'Golden Brown',artists:[{name:'The Stranglers'}],album:{name:'La Folie'},duration_ms:207000};
  const bad = {trackName:song.name,artistName:'The Stranglers',albumName:'La Folie',
    duration:207,syncedLyrics:'[00:03.00]Stephanie',plainLyrics:'Stephanie'};
  t.mock.method(global,'fetch',async url => {
    if (url.includes('lrclib.net/api/get')) return Response.json(bad);
    if (url.includes('lrclib.net/api/search')) return Response.json([bad,{...bad,albumName:'Collection',syncedLyrics:'[00:21.00]Golden Brown'}]);
    return new Response(null,{status:404});
  });
  const run=()=>lookup(song,new AbortController().signal);
  assert.equal((await run()).lines[0].text,'Golden Brown');
  assert.equal((await run()).lines[0].timeMs,21000);
});

test('unrelated timed and plain text cannot be cached as a match', async t => {
  const song={...sample.item,name:'Skyline'};
  const bad={trackName:song.name,artistName:'Echo',duration:180,plainLyrics:'a different transcript '.repeat(8),
    syncedLyrics:'[00:01.00][00:02.00][00:03.00][00:04.00][00:05.00]wrong recording'};
  t.mock.method(global,'fetch',async url=>url.includes('lrclib.net')?Response.json(bad):new Response(null,{status:404}));
  assert.equal((await lookup(song,new AbortController().signal)).kind,'missing');
});

test('TTML word spans and QQ word timestamps become clean lines', () => {
  const {parseTtml,parseQQ}=require('../src/lyrics');
  assert.deepEqual(parseTtml('<p begin="00:12.35"><span>A</span> &amp; B</p>'),[{timeMs:12350,text:'A & B'}]);
  assert.deepEqual(parseQQ('[ti:City Lights]\n[ar:Echo]\n[2000,800]City(2000,200) Lights(2200,600)',sample.item),
    [{timeMs:2000,text:'City Lights'}]);
  assert.deepEqual(parseQQ('[ti:Different]\n[2000,800]Wrong',sample.item),[]);
});
