const { spawn } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');

let worker;
const pending = [];
function stop() {
  if (!worker) return;
  const child = worker;
  worker = null;
  child.kill();
  for (const request of pending.splice(0)) {
    clearTimeout(request.timer);
    request.reject(new Error('Windows media session unavailable'));
  }
}

function request(provider, action) {
  if (!['apple', 'spotify'].includes(provider) || !['read', 'previous', 'toggle', 'next'].includes(action)) {
    throw new Error('Invalid media command');
  }
  if (!worker) {
    const exe = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    // Only bundled, static code is passed as the command. Player actions travel on stdin.
    const script = require('node:fs').readFileSync(path.join(__dirname, 'media.ps1'), 'utf8');
    const child = worker = spawn(exe, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
    const fail = () => { if (worker === child) stop(); };
    child.on('error', fail).on('exit', fail);
    child.stdin.on('error', fail);
    child.stderr.resume();
    readline.createInterface({ input: child.stdout }).on('line', line => {
      if (child !== worker || !pending.length) return;
      const entry = pending.shift();
      clearTimeout(entry.timer);
      try {
        const data = JSON.parse(line);
        if (data.error) throw new Error(data.error);
        entry.resolve(data);
      } catch (error) {
        entry.reject(error);
      }
    });
  }
  return new Promise((resolve, reject) => {
    pending.push({ resolve, reject, timer: setTimeout(stop, 10000) });
    worker.stdin.write(provider + ' ' + action + '\n');
  });
}

function playback(data, provider = 'apple') {
  if (!data.title) return null;
  const { title, duration, position, playing } = data;
  let { artist, album } = data;
  if (!album && artist?.includes(' — ')) {
    const split = artist.lastIndexOf(' — ');
    album = artist.slice(split + 3);
    artist = artist.slice(0, split);
  }
  return {
    is_playing: playing,
    rate: data.rate ?? 1,
    progress_ms: Math.max(0, position || 0) + (playing && data.sampled
      ? Math.max(0, Math.min(500, Date.now() - data.sampled)) * (data.rate ?? 1) : 0),
    item: {
      id: provider + ':' + JSON.stringify([title, artist, album, duration]),
      name: title,
      artists: [{ name: artist || '' }],
      album: { name: album || '' },
      duration_ms: duration || 0,
    },
  };
}

module.exports = { request, playback, stop };
