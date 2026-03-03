const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, globalShortcut } = require('electron');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const Store = require('electron-store').default;
const openExternal = require('open').default;

const store = new Store({
  defaults: {
    mode: 'context',
    opacity: 0.82,
    zoom: 1,
    theme: 'sleek',
    clickThrough: false,
    autoHideWhenPaused: true,
    lyricOffsetMs: 0,
    spotifyClientId: '',
    spotifyAuth: null,
    windowBounds: { width: 560, height: 220, x: 80, y: 80 },
  },
});

const SCOPES = ['user-read-currently-playing', 'user-read-playback-state'];
const REDIRECT_URI = 'http://127.0.0.1:9753/callback';
const EMBEDDED_SPOTIFY_CLIENT_ID = '';

let mainWindow;
let tray;
let authServer;
let codeVerifier;
let spotifyToken = {
  accessToken: null,
  refreshToken: null,
  expiresAt: 0,
};

let playbackTimer;
let currentTrackId = null;
let lyricCache = new Map();
let currentLyrics = [];
let hiddenByPause = false;

function saveSpotifyAuth() {
  if (!spotifyToken?.accessToken) return;
  store.set('spotifyAuth', {
    accessToken: spotifyToken.accessToken,
    refreshToken: spotifyToken.refreshToken,
    expiresAt: spotifyToken.expiresAt,
  });
}

function clearSpotifyAuth() {
  spotifyToken = {
    accessToken: null,
    refreshToken: null,
    expiresAt: 0,
  };
  store.set('spotifyAuth', null);
}

function restoreSpotifyAuth() {
  const saved = store.get('spotifyAuth');
  if (!saved || !saved.accessToken) return false;
  spotifyToken = {
    accessToken: saved.accessToken,
    refreshToken: saved.refreshToken || null,
    expiresAt: Number(saved.expiresAt) || 0,
  };
  return true;
}

function getSpotifyClientId() {
  const fromEnv = (process.env.SPOTIFY_CLIENT_ID || '').trim();
  if (fromEnv) {
    if (store.get('spotifyClientId') !== fromEnv) {
      store.set('spotifyClientId', fromEnv);
    }
    return fromEnv;
  }
  if (EMBEDDED_SPOTIFY_CLIENT_ID.trim()) {
    return EMBEDDED_SPOTIFY_CLIENT_ID.trim();
  }
  return (store.get('spotifyClientId') || '').trim();
}

function hasSpotifyClientId() {
  return Boolean(getSpotifyClientId());
}

function setSpotifyClientId(clientId) {
  const clean = String(clientId || '').trim();
  store.set('spotifyClientId', clean);
  return clean;
}

function createWindow() {
  const bounds = store.get('windowBounds');
  mainWindow = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    movable: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('close', (event) => {
    if (!app.isQuiting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('moved', persistWindowBounds);
  mainWindow.on('resized', persistWindowBounds);
  mainWindow.webContents.on('did-finish-load', () => {
    applyClickThrough(store.get('clickThrough'));
    pushUiState();
  });
}

function persistWindowBounds() {
  if (!mainWindow) return;
  const bounds = mainWindow.getBounds();
  store.set('windowBounds', bounds);
}

function createTray() {
  const image = nativeImage.createFromDataURL(
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAQAAAC1+jfqAAAAkElEQVR4AWP4//8/AzWABYjEqv///x8YGFj4z0A4jMTAwPBvMDCwQRAJxAiJyf8fCjQwMDD8Y2BgYGA4J2f/f4YGRhYWVjYGJgYHhP+Q8jAwMDw3+Q8jGQGJgYmBj+M9D+Q0iGQYGBiYGL4z0B4j8jAwMDA8F8wMDCkAK0A5YgaGhoAAB7mGfjjx9xHAAAAAElFTkSuQmCC'
  );
  tray = new Tray(image);
  tray.setToolTip('Spotify Floating Lyrics');
  rebuildTrayMenu();
}

function rebuildTrayMenu() {
  if (!tray) return;
  const mode = store.get('mode');
  const opacity = store.get('opacity');
  const theme = store.get('theme');
  const clickThrough = store.get('clickThrough');
  const autoHideWhenPaused = store.get('autoHideWhenPaused');
  const lyricOffsetMs = store.get('lyricOffsetMs');

  const menu = Menu.buildFromTemplate([
    {
      label: 'Show Overlay',
      click: () => {
        mainWindow.show();
        mainWindow.focus();
      },
    },
    {
      label: 'Sign In to Spotify',
      click: () => beginSpotifyLogin(),
    },
    {
      label: 'Lyrics Mode',
      submenu: [
        {
          label: 'Current Line Only',
          type: 'radio',
          checked: mode === 'focus',
          click: () => {
            store.set('mode', 'focus');
            pushUiState();
            rebuildTrayMenu();
          },
        },
        {
          label: 'Prev + Current + Next',
          type: 'radio',
          checked: mode === 'context',
          click: () => {
            store.set('mode', 'context');
            pushUiState();
            rebuildTrayMenu();
          },
        },
      ],
    },
    {
      label: 'Opacity',
      submenu: [0.6, 0.75, 0.82, 0.92].map((o) => ({
        label: `${Math.round(o * 100)}%`,
        type: 'radio',
        checked: Math.abs(opacity - o) < 0.001,
        click: () => {
          store.set('opacity', o);
          pushUiState();
          rebuildTrayMenu();
        },
      })),
    },
    {
      label: 'Theme',
      submenu: [
        {
          label: 'Sleek Glass',
          type: 'radio',
          checked: theme === 'sleek',
          click: () => {
            store.set('theme', 'sleek');
            pushUiState();
            rebuildTrayMenu();
          },
        },
        {
          label: 'Neon Pulse',
          type: 'radio',
          checked: theme === 'neon',
          click: () => {
            store.set('theme', 'neon');
            pushUiState();
            rebuildTrayMenu();
          },
        },
        {
          label: 'Mono Ink',
          type: 'radio',
          checked: theme === 'mono',
          click: () => {
            store.set('theme', 'mono');
            pushUiState();
            rebuildTrayMenu();
          },
        },
        {
          label: 'Paper Soft',
          type: 'radio',
          checked: theme === 'paper',
          click: () => {
            store.set('theme', 'paper');
            pushUiState();
            rebuildTrayMenu();
          },
        },
      ],
    },
    {
      label: clickThrough ? 'Disable Click-Through' : 'Enable Click-Through',
      click: () => {
        toggleClickThrough();
      },
    },
    {
      label: 'Auto-Hide on Pause',
      type: 'checkbox',
      checked: autoHideWhenPaused,
      click: () => {
        const next = !store.get('autoHideWhenPaused');
        store.set('autoHideWhenPaused', next);
        pushUiState();
        rebuildTrayMenu();
      },
    },
    {
      label: `Sync Offset (${lyricOffsetMs}ms)`,
      submenu: [
        {
          label: 'Delay Lyrics +250ms',
          click: () => {
            store.set('lyricOffsetMs', Math.max(-4000, Math.min(4000, store.get('lyricOffsetMs') + 250)));
            pushUiState();
            rebuildTrayMenu();
          },
        },
        {
          label: 'Advance Lyrics -250ms',
          click: () => {
            store.set('lyricOffsetMs', Math.max(-4000, Math.min(4000, store.get('lyricOffsetMs') - 250)));
            pushUiState();
            rebuildTrayMenu();
          },
        },
        {
          label: 'Reset Sync Offset',
          click: () => {
            store.set('lyricOffsetMs', 0);
            pushUiState();
            rebuildTrayMenu();
          },
        },
      ],
    },
    {
      label: 'Scale +',
      click: () => updateZoom(0.1),
    },
    {
      label: 'Scale -',
      click: () => updateZoom(-0.1),
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        app.isQuiting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(menu);
}

function updateZoom(delta) {
  const current = store.get('zoom');
  const next = Math.max(0.6, Math.min(2.4, Math.round((current + delta) * 10) / 10));
  store.set('zoom', next);
  pushUiState();
}

function setClickThrough(enabled) {
  store.set('clickThrough', enabled);
  applyClickThrough(enabled);
  pushUiState();
  rebuildTrayMenu();
}

function toggleClickThrough() {
  setClickThrough(!store.get('clickThrough'));
}

function applyClickThrough(enabled) {
  if (!mainWindow) return;
  mainWindow.setIgnoreMouseEvents(enabled, { forward: true });
  mainWindow.setFocusable(!enabled);
}

function registerShortcuts() {
  globalShortcut.register('CommandOrControl+Shift+Up', () => updateZoom(0.1));
  globalShortcut.register('CommandOrControl+Shift+Down', () => updateZoom(-0.1));
  globalShortcut.register('CommandOrControl+Shift+M', () => {
    const mode = store.get('mode') === 'focus' ? 'context' : 'focus';
    store.set('mode', mode);
    pushUiState();
    rebuildTrayMenu();
  });
  globalShortcut.register('CommandOrControl+Shift+I', () => toggleClickThrough());
  globalShortcut.register('CommandOrControl+Shift+Right', () => {
    store.set('lyricOffsetMs', Math.max(-4000, Math.min(4000, store.get('lyricOffsetMs') + 250)));
    pushUiState();
    rebuildTrayMenu();
  });
  globalShortcut.register('CommandOrControl+Shift+Left', () => {
    store.set('lyricOffsetMs', Math.max(-4000, Math.min(4000, store.get('lyricOffsetMs') - 250)));
    pushUiState();
    rebuildTrayMenu();
  });
}

function randomString(length = 64) {
  return crypto
    .randomBytes(length)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
    .slice(0, length);
}

function base64url(buffer) {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function buildAuthUrl(clientId, challenge) {
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    code_challenge_method: 'S256',
    code_challenge: challenge,
    scope: SCOPES.join(' '),
  });
  return `https://accounts.spotify.com/authorize?${params.toString()}`;
}

async function beginSpotifyLogin() {
  const clientId = getSpotifyClientId();
  if (!clientId) {
    pushStatus('Set Spotify Client ID once in the overlay, then sign in from tray.');
    return;
  }

  codeVerifier = randomString(64);
  const challenge = base64url(crypto.createHash('sha256').update(codeVerifier).digest());

  if (authServer) authServer.close();

  authServer = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1:9753');
    if (url.pathname !== '/callback') {
      res.writeHead(404);
      res.end();
      return;
    }

    const code = url.searchParams.get('code');
    if (!code) {
      res.writeHead(400);
      res.end('Missing authorization code.');
      return;
    }

    try {
      await exchangeCodeForToken(clientId, code);
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<h2>Spotify connected. You can close this tab.</h2>');
      pushStatus('Spotify connected.');
      startPlaybackPolling();
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Failed to authenticate.');
      pushStatus(`Spotify auth failed: ${err.message}`);
    } finally {
      authServer.close();
      authServer = null;
    }
  });

  authServer.listen(9753, '127.0.0.1', async () => {
    await openExternal(buildAuthUrl(clientId, challenge));
    pushStatus('Waiting for Spotify authorization...');
  });
}

async function exchangeCodeForToken(clientId, code) {
  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: codeVerifier,
  });

  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!response.ok) throw new Error(`Token exchange failed (${response.status})`);

  const token = await response.json();
  spotifyToken = {
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    expiresAt: Date.now() + token.expires_in * 1000 - 10_000,
  };
  saveSpotifyAuth();
}

async function ensureAccessToken() {
  if (!spotifyToken.accessToken) return null;
  if (Date.now() < spotifyToken.expiresAt) return spotifyToken.accessToken;
  if (!spotifyToken.refreshToken) return null;

  const clientId = getSpotifyClientId();
  if (!clientId) {
    clearSpotifyAuth();
    throw new Error('Set Spotify Client ID to refresh your saved Spotify session.');
  }
  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: 'refresh_token',
    refresh_token: spotifyToken.refreshToken,
  });

  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!response.ok) {
    clearSpotifyAuth();
    throw new Error(`Token refresh failed (${response.status}). Please sign in again.`);
  }

  const token = await response.json();
  spotifyToken.accessToken = token.access_token;
  if (token.refresh_token) {
    spotifyToken.refreshToken = token.refresh_token;
  }
  spotifyToken.expiresAt = Date.now() + token.expires_in * 1000 - 10_000;
  saveSpotifyAuth();
  return spotifyToken.accessToken;
}

async function spotifyApi(pathname) {
  const token = await ensureAccessToken();
  if (!token) return null;

  const response = await fetch(`https://api.spotify.com/v1${pathname}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (response.status === 204) return null;
  if (!response.ok) throw new Error(`Spotify API ${response.status}`);
  return response.json();
}

function parseLrc(lrcText) {
  if (!lrcText) return [];
  const lines = lrcText.split(/\r?\n/);
  const parsed = [];

  for (const line of lines) {
    const match = line.match(/^\[(\d+):(\d{2})(?:\.(\d{2,3}))?\](.*)$/);
    if (!match) continue;

    const min = Number(match[1]);
    const sec = Number(match[2]);
    const fracRaw = match[3] || '0';
    const frac = fracRaw.length === 2 ? Number(fracRaw) / 100 : Number(fracRaw) / 1000;
    const text = match[4].trim();
    if (text) parsed.push({ timeMs: (min * 60 + sec + frac) * 1000, text });
  }

  return parsed.sort((a, b) => a.timeMs - b.timeMs);
}

function normalizeText(value) {
  return (value || '')
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toDurationMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1000 ? value : value * 1000;
  }
  if (typeof value === 'string') {
    const asNumber = Number(value);
    if (!Number.isNaN(asNumber)) return asNumber > 1000 ? asNumber : asNumber * 1000;
    const parts = value.split(':').map((x) => Number(x));
    if (parts.length === 2 && parts.every((n) => Number.isFinite(n))) {
      return (parts[0] * 60 + parts[1]) * 1000;
    }
  }
  return null;
}

function scoreLyricCandidate(track, candidate) {
  if (!candidate?.syncedLyrics) return -1;

  let score = 0;
  const trackName = normalizeText(track.name);
  const artists = track.artists.map((a) => normalizeText(a.name));
  const albumName = normalizeText(track.album?.name || '');
  const candidateTrack = normalizeText(candidate.trackName || candidate.name || '');
  const candidateArtist = normalizeText(candidate.artistName || candidate.artist || '');
  const candidateAlbum = normalizeText(candidate.albumName || candidate.album || '');

  if (!candidateTrack || !candidateArtist) return -1;

  if (candidateTrack === trackName) {
    score += 18;
  } else if (candidateTrack.includes(trackName) || trackName.includes(candidateTrack)) {
    score += 10;
  } else {
    score -= 12;
  }

  const artistMatchCount = artists.filter((a) => a && candidateArtist.includes(a)).length;
  score += artistMatchCount * 8;

  if (albumName && candidateAlbum) {
    if (albumName === candidateAlbum) score += 10;
    else if (albumName.includes(candidateAlbum) || candidateAlbum.includes(albumName)) score += 4;
    else score -= 3;
  }

  const hasRemasterTag = /\b(remaster|remastered|live|acoustic|sped up|slowed|karaoke)\b/.test(trackName);
  const candidateHasRemasterTag = /\b(remaster|remastered|live|acoustic|sped up|slowed|karaoke)\b/.test(
    candidateTrack
  );
  if (hasRemasterTag !== candidateHasRemasterTag) {
    score -= 6;
  }

  const candidateDurationMs = toDurationMs(candidate.duration || candidate.durationMs || candidate.length);
  if (candidateDurationMs && track.duration_ms) {
    const diff = Math.abs(candidateDurationMs - track.duration_ms);
    if (diff < 750) score += 16;
    else if (diff < 2000) score += 10;
    else if (diff < 5000) score += 5;
    else if (diff > 12000) score -= 15;
  }

  return score;
}

async function fetchLyrics(track) {
  const key = `${track.id}:${track.name}:${track.artists[0].name}`;
  if (lyricCache.has(key)) return lyricCache.get(key);

  const params = new URLSearchParams({
    track_name: track.name,
    artist_name: track.artists.map((a) => a.name).join(', '),
  });

  const exactParams = new URLSearchParams({
    track_name: track.name,
    artist_name: track.artists.map((a) => a.name).join(', '),
    album_name: track.album?.name || '',
    duration: String(Math.round((track.duration_ms || 0) / 1000)),
  });

  try {
    const exactResponse = await fetch(`https://lrclib.net/api/get?${exactParams.toString()}`);
    if (exactResponse.ok) {
      const exact = await exactResponse.json();
      const parsed = parseLrc(exact?.syncedLyrics || '');
      if (parsed.length) {
        lyricCache.set(key, parsed);
        return parsed;
      }
    }
  } catch {
    // Fall back to search endpoint below.
  }

  const response = await fetch(`https://lrclib.net/api/search?${params.toString()}`);
  if (!response.ok) {
    lyricCache.set(key, []);
    return [];
  }

  const results = await response.json();
  if (!Array.isArray(results) || results.length === 0) {
    lyricCache.set(key, []);
    return [];
  }

  const candidate = results
    .filter((item) => item && item.syncedLyrics)
    .sort((a, b) => scoreLyricCandidate(track, b) - scoreLyricCandidate(track, a))[0];
  if (!candidate || scoreLyricCandidate(track, candidate) < 8) {
    lyricCache.set(key, []);
    return [];
  }

  const parsed = parseLrc(candidate.syncedLyrics || '');
  lyricCache.set(key, parsed);
  return parsed;
}

function getCurrentLyricIndex(lyrics, progressMs) {
  if (!lyrics.length) return -1;
  let index = -1;
  for (let i = 0; i < lyrics.length; i += 1) {
    if (progressMs >= lyrics[i].timeMs) index = i;
    else break;
  }
  return index;
}

function buildDisplayedLines(lyrics, idx, progressMs) {
  if (!lyrics.length) {
    return {
      prev: '',
      line: '',
      next: '',
      instrumental: false,
    };
  }

  if (idx < 0) {
    return {
      prev: '',
      line: '',
      next: lyrics[0].text,
      instrumental: false,
      lineProgress: 0,
    };
  }

  const currentLyric = lyrics[idx];
  const prevLyric = idx > 0 ? lyrics[idx - 1] : null;
  const nextLyric = idx + 1 < lyrics.length ? lyrics[idx + 1] : null;

  const lineDurationMs = nextLyric ? Math.max(300, nextLyric.timeMs - currentLyric.timeMs) : 2500;
  const lineProgress = Math.max(0, Math.min(1, (progressMs - currentLyric.timeMs) / lineDurationMs));

  return {
    prev: prevLyric ? prevLyric.text : '',
    line: currentLyric.text,
    next: nextLyric ? nextLyric.text : '',
    instrumental: false,
    lineProgress,
  };
}

function pushStatus(message) {
  if (!mainWindow) return;
  mainWindow.webContents.send('state:update', {
    status: message,
    needsClientId: !hasSpotifyClientId(),
    mode: store.get('mode'),
    opacity: store.get('opacity'),
    zoom: store.get('zoom'),
    theme: store.get('theme'),
    clickThrough: store.get('clickThrough'),
    autoHideWhenPaused: store.get('autoHideWhenPaused'),
    lyricOffsetMs: store.get('lyricOffsetMs'),
  });
}

function pushUiState(extra = {}) {
  if (!mainWindow) return;
  mainWindow.webContents.send('state:update', {
    needsClientId: !hasSpotifyClientId(),
    mode: store.get('mode'),
    opacity: store.get('opacity'),
    zoom: store.get('zoom'),
    theme: store.get('theme'),
    clickThrough: store.get('clickThrough'),
    autoHideWhenPaused: store.get('autoHideWhenPaused'),
    lyricOffsetMs: store.get('lyricOffsetMs'),
    ...extra,
  });
}

async function pollPlayback() {
  try {
    const playback = await spotifyApi('/me/player/currently-playing');
    if (!playback || !playback.item) {
      hiddenByPause = false;
      pushUiState({ status: 'Open Spotify and play a song.', current: null });
      return;
    }

    if (!playback.is_playing && store.get('autoHideWhenPaused')) {
      if (mainWindow?.isVisible()) {
        mainWindow.hide();
        hiddenByPause = true;
      }
      pushUiState({ status: 'Paused. Overlay hidden until playback resumes.' });
      return;
    }

    if (playback.is_playing && hiddenByPause) {
      mainWindow.showInactive();
      hiddenByPause = false;
    }

    const track = playback.item;
    if (!track.id) {
      pushUiState({ status: 'No track metadata found.', current: null });
      return;
    }

    if (track.id !== currentTrackId) {
      currentTrackId = track.id;
      currentLyrics = await fetchLyrics(track);
    }

    const syncOffsetMs = store.get('lyricOffsetMs');
    const rawProgressMs = (playback.progress_ms || 0) + syncOffsetMs;
    const trackDurationMs = track.duration_ms || rawProgressMs;
    const progressMs = Math.max(0, Math.min(trackDurationMs, rawProgressMs));
    const idx = getCurrentLyricIndex(currentLyrics, progressMs);
    const displayed = buildDisplayedLines(currentLyrics, idx, progressMs);

    pushUiState({
      status: currentLyrics.length
        ? `${track.name} - ${track.artists.map((a) => a.name).join(', ')}${syncOffsetMs ? ` (sync ${syncOffsetMs}ms)` : ''}`
        : `No synced lyrics found for ${track.name}`,
      track: {
        id: track.id,
        name: track.name,
        artist: track.artists.map((a) => a.name).join(', '),
      },
      current: displayed,
    });
  } catch (err) {
    pushUiState({ status: `Error: ${err.message}` });
  }
}

function startPlaybackPolling() {
  if (playbackTimer) clearInterval(playbackTimer);
  pollPlayback();
  playbackTimer = setInterval(pollPlayback, 350);
}

app.whenReady().then(() => {
  const existingOffset = Number(store.get('lyricOffsetMs')) || 0;
  if (Math.abs(existingOffset) > 1000) {
    store.set('lyricOffsetMs', 0);
  }
  createWindow();
  createTray();
  registerShortcuts();
  const restored = restoreSpotifyAuth();
  if (!hasSpotifyClientId()) {
    pushStatus('Paste Spotify Client ID in overlay setup, then sign in from tray.');
  } else if (restored) {
    pushStatus('Restored Spotify session.');
    startPlaybackPolling();
  } else {
    pushStatus('Sign in from tray menu to start lyrics overlay.');
  }

  ipcMain.handle('overlay:set-mode', (_, mode) => {
    if (mode !== 'focus' && mode !== 'context') return;
    store.set('mode', mode);
    rebuildTrayMenu();
    pushUiState();
  });

  ipcMain.handle('overlay:update-zoom', (_, delta) => updateZoom(delta));
  ipcMain.handle('overlay:toggle-click-through', () => toggleClickThrough());
  ipcMain.handle('overlay:hide-window', () => {
    if (!mainWindow) return;
    mainWindow.hide();
  });
  ipcMain.handle('overlay:set-client-id', (_, clientId) => {
    const clean = setSpotifyClientId(clientId);
    clearSpotifyAuth();
    pushUiState({
      status: clean
        ? 'Spotify Client ID saved. Use tray -> Sign In to Spotify.'
        : 'Spotify Client ID cleared.',
    });
    return { ok: Boolean(clean) };
  });
  ipcMain.handle('overlay:open-spotify-dashboard', async () => {
    await openExternal('https://developer.spotify.com/dashboard');
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (authServer) authServer.close();
  if (playbackTimer) clearInterval(playbackTimer);
});
