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
