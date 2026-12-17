const { app, screen, BrowserWindow, Menu, Tray, ipcMain, nativeImage, globalShortcut } = require('electron');
const media = require('./media');
const path = require('path');
const Store = require('electron-store').default;
if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}

const iconPath = path.join(__dirname, 'wave.ico');

function revealOverlay() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  keepVisible = true;
  hiddenByPause = false;
  mainWindow.showInactive();
}
app.on('second-instance', revealOverlay);

const DEFAULT_ADVANCE = 1850;
const store = new Store({
  name: 'trylic-data',
  defaults: {
    provider: 'apple',
    mode: 'context',
    opacity: 0.82,
    zoom: 1,
    theme: 'sleek',
    clickThrough: false,
    autoHideWhenPaused: false,
    lyricOffsetMs: DEFAULT_ADVANCE,
    windowBounds: { width: 560, height: 220, x: 80, y: 80 },
  },
});

const MUSIC_SYMBOL = '🎵';
const MIN_INSTRUMENTAL_GAP_MS = 5200;
const MIN_BOUNDARY_BUFFER_MS = 1100;

let mainWindow;
let tray;
let settingsPanel;
let settingsActions = [];
let playbackTimer;
let generation = 0;
let keepVisible = false;
let warningUntil = 0;

function selectProvider(provider, launch = false) {
  if (!['apple', 'spotify'].includes(provider)) return;
  store.set('provider', provider);
  generation++;
  clearInterval(playbackTimer);
  resetLyrics();
  hiddenByPause = false;
  keepVisible = true;
  warningUntil = 0;
  mainWindow.showInactive();
  pushUiState({ current: null, status: 'Connecting…', playing: false });
  rebuildTrayMenu();
  if (launch) {
    if (provider === 'apple') {
      const explorer = path.join(process.env.SystemRoot, 'explorer.exe');
      require('node:child_process').spawn(explorer, ['shell:AppsFolder\\AppleInc.AppleMusicWin_nzyj5cx40ttqa!App'], { windowsHide: true })
        .on('error', () => pushStatus('Open Apple Music from Start.'));
    } else {
      require('electron').shell.openExternal('spotify:').catch(() => pushStatus('Open Spotify from Start.'));
    }
  }
  startPlaybackPolling();
}

async function control(action) {
  const version = generation;
  try {
    const result = await media.request(store.get('provider'), action);
    if (!result.ok) throw new Error();
  } catch {
    if (version !== generation) return;
    warningUntil = Date.now() + 3000;
    pushStatus('Start playback in the selected Windows app to use controls.');
  }
}

let currentTrackId = null;
const { stabilize } = require('./clock');
const { lookup } = require('./lyrics');
let lyricRequest;
let lyricResult = {};
let retryAt = Infinity;
let retries = 0;

let clockSample;
let lineTimer;
function stopClock() {
  clearTimeout(lineTimer);
  clockSample = null;
}
function resetLyrics() {
  stopClock();
  lyricRequest?.abort();
  currentTrackId = null;
  lyricResult = {};
  retryAt = Infinity;
  retries = 0;
}

async function loadLyrics(track) {
  lyricRequest?.abort();
  lyricRequest = new AbortController();
  const {signal} = lyricRequest;
  retryAt = Infinity;
  if (!lyricResult.text) lyricResult = {kind:'loading'};
  let result;
  try {
    result = await lookup(track, signal);
  } catch {
    result = {kind:'offline', retry:true};
  }
  if (signal.aborted || !result) return;
  lyricRequest.abort();
  if (!lyricResult.text || result.lines || result.text) lyricResult = result;
  renderClock();
  if (result.retry && retries < 3) retryAt = Date.now() + [8000, 20000, 60000][retries++];
}

function lyricStatus(track) {
  const label = track.name + ' — ' + track.artists.map(a => a.name).join(', ');
  switch (lyricResult.kind) {
    case 'synced': return label;
    case 'plain': return 'Unsynced · Scroll for lyrics · ' + label;
    case 'offline': return (retryAt < Infinity ? 'Lyrics unavailable · Retrying · ' : 'Lyrics service unavailable · ') + label;
    case 'missing': return 'No matching lyrics · ' + label;
    case 'instrumental': return 'Instrumental · ' + label;
    default: return 'Finding lyrics… ' + label;
  }
}

let hiddenByPause = false;

function createWindow() {
  const saved = store.get('windowBounds');
  const zoom = store.get('zoom');
  const base = store.get('unscaledSize') || {width: saved.width, height: saved.height};
  const bounds = scaledBounds(saved, base, zoom);
  store.set({windowBounds: bounds, unscaledSize: base});
  mainWindow = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    icon: iconPath,
    resizable: true,
    movable: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      zoomFactor: zoom,
    },
  });

  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.once('ready-to-show', () => {
    if (!hiddenByPause) mainWindow.showInactive();
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('close', (event) => {
    if (!app.isQuiting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });


  mainWindow.on('moved', persistWindowBounds);
  mainWindow.on('will-resize', (_, bounds) => {
    const factor = store.get('zoom');
    store.set('unscaledSize', {width: bounds.width / factor, height: bounds.height / factor});
  });
  mainWindow.on('resized', persistWindowBounds);
  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow.webContents.setZoomFactor(store.get('zoom'));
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
  tray = new Tray(nativeImage.createFromPath(iconPath));
  tray.on('click', revealOverlay);
  tray.setToolTip('Trylic');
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

  const items = [
    {
      label: 'Show Overlay',
      click: revealOverlay,
    },
    {
      label: 'Open Spotify',
      click: () => selectProvider('spotify', true),
    },
    {
      label: 'Open Apple Music',
      click: () => selectProvider('apple', true),
    },
    {
      label: 'Music Source',
      submenu: ['spotify', 'apple'].map(id => ({
        label: id === 'apple' ? 'Apple Music' : 'Spotify',
        type: 'radio', checked: store.get('provider') === id,
        click: () => selectProvider(id),
      })),
    },
    ...['previous', 'toggle', 'next'].map((action, i) => ({
      label: ['Previous', 'Play / Pause', 'Next'][i], click: () => control(action),
    })),
    { type: 'separator',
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
          label: 'Advance Lyrics 100 ms',
          click: () => adjustSync(100),
        },
        {
          label: 'Delay Lyrics 100 ms',
          click: () => adjustSync(-100),
        },
        { label: 'Advance Lyrics 500 ms', click: () => adjustSync(500) },
        { label: 'Delay Lyrics 500 ms', click: () => adjustSync(-500) },
        { label: 'Reset to 1,850 ms earlier', click: () => setSync(DEFAULT_ADVANCE) },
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
  ];
  settingsActions = items;
  tray.setContextMenu(Menu.buildFromTemplate(items));
  refreshPanel();
}

function refreshPanel() {
  if (!settingsPanel || settingsPanel.isDestroyed()) return;
  const describe = ({label, type, checked, submenu}) => ({
    label, type, checked, children: submenu?.map(describe),
  });
  settingsPanel.webContents.send('settings:items', settingsActions.map(describe), store.get('zoom'));
}

function openPanel() {
  if (!settingsPanel) {
    const panel = settingsPanel = new BrowserWindow({
      show: false, frame: false, skipTaskbar: true, resizable: false,
      alwaysOnTop: true, backgroundColor: '#171922', icon: iconPath,
      webPreferences: { partition: 'settings', preload: path.join(__dirname, 'settings-preload.js'), zoomFactor: 1 },
    });
    panel.setAlwaysOnTop(true, 'screen-saver');
    panel.on('blur', () => panel.hide());
    panel.on('closed', () => { settingsPanel = null; });
    panel.webContents.on('did-finish-load', () => {
      panel.webContents.setZoomFactor(1);
      refreshPanel();
      panel.show();
    });
    panel.loadFile(path.join(__dirname, 'renderer', 'settings.html'));
  }
  const point = screen.getCursorScreenPoint();
  const area = screen.getDisplayNearestPoint(point).workArea;
  const width = Math.min(218, area.width);
  const height = Math.min(380, area.height - 12);
  const x = Math.max(area.x, Math.min(point.x - width + 25, area.x + area.width - width));
  const y = Math.max(area.y, Math.min(point.y + 12, area.y + area.height - height));
  settingsPanel.setBounds({x, y, width, height});
  if (!settingsPanel.webContents.isLoading()) {
    refreshPanel();
    settingsPanel.show();
  }
}

function scaledBounds(bounds, base, zoom) {
  const area = screen.getDisplayMatching(bounds).workArea;
  const width = Math.round(base.width * zoom);
  const height = Math.round(base.height * zoom);
  const x = Math.max(area.x, Math.min(bounds.x, area.x + area.width - width));
  const y = Math.max(area.y, Math.min(bounds.y, area.y + area.height - height));
  return {x, y, width, height};
}

function updateZoom(delta) {
  if (!Number.isFinite(delta)) return;
  const current = store.get('zoom');
  const next = Math.max(0.6, Math.min(2.4, Math.round((current + delta) * 10) / 10));
  if (next === current) return;
  const old = mainWindow.getBounds();
  const base = store.get('unscaledSize');
  const bounds = scaledBounds(old, base, next);
  const area = screen.getDisplayMatching(old).workArea;
  if (next > current && (bounds.width > area.width || bounds.height > area.height)) {
    pushUiState({syncFeedback: 'Maximum size for this screen'});
    return;
  }
  store.set('zoom', next);
  mainWindow.setBounds(bounds);
  mainWindow.webContents.setZoomFactor(next);
  persistWindowBounds();
  refreshPanel();
  pushUiState({syncFeedback: 'Overlay size · ' + Math.round(next * 100) + '%'});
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

let controlHovered = false;
function applyClickThrough(enabled) {
  if (!mainWindow) return;
  controlHovered = false;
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
  globalShortcut.register('CommandOrControl+Shift+Right', () => adjustSync(100));
  globalShortcut.register('CommandOrControl+Shift+Left', () => adjustSync(-100));
}

function adjustSync(delta) {
  setSync(Number(store.get('lyricOffsetMs')) + delta);
}

function setSync(value) {
  const ms = Math.max(-4000, Math.min(4000, Math.round(value)));
  store.set('lyricOffsetMs', ms);
  renderClock();
  const amount = 'Lyric timing updated';
  pushUiState({syncFeedback: amount + (Math.abs(ms) === 4000 ? ' · Limit reached' : '')});
  rebuildTrayMenu();
}

function syncToLine(trackId, timeMs) {
  if (!clockSample || trackId !== currentTrackId || !Number.isFinite(timeMs)) return;
  const { playback, at } = clockSample;
  if (!playback.is_playing || !lyricResult.lines?.some(line => line.timeMs === timeMs)) {
    pushUiState({syncFeedback: 'Play the song to match a line'});
    return;
  }
  const position = playback.progress_ms + (performance.now() - at) * (playback.rate ?? 1);
  // Use the timestamp the user actually tapped, even across a line transition.
  const offset = timeMs - position;
  if (Math.abs(offset) > 4000) {
    pushUiState({syncFeedback: 'Tap the line when the vocals start'});
    return;
  }
  setSync(Math.ceil(offset));
}

function normalizeText(value) {
  return (value || '')
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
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

function isInstrumentalCue(text) {
  const normalized = normalizeText(text);
  if (!normalized && String(text || '').includes(MUSIC_SYMBOL)) return true;

  return (
    normalized === 'instrumental' ||
    normalized === 'interlude' ||
    normalized === 'music' ||
    normalized === 'musical interlude' ||
    /\b(instrumental|interlude)\b/.test(normalized) ||
    /^[♪♫🎵🎶\s]+$/u.test(String(text || '').trim())
  );
}

function shouldShowGapMarker(previousTimeMs, nextTimeMs, progressMs) {
  if (!Number.isFinite(previousTimeMs) || !Number.isFinite(nextTimeMs)) return false;

  const gapMs = nextTimeMs - previousTimeMs;
  if (gapMs < MIN_INSTRUMENTAL_GAP_MS) return false;

  const elapsedIntoGap = progressMs - previousTimeMs;
  const remainingGap = nextTimeMs - progressMs;

  // Only show the icon well inside long gaps, never right after or before a lyric line.
  const boundaryBufferMs = Math.max(MIN_BOUNDARY_BUFFER_MS, Math.min(1900, Math.floor(gapMs * 0.22)));
  return elapsedIntoGap >= boundaryBufferMs && remainingGap >= boundaryBufferMs;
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
  const explicitInstrumental = isInstrumentalCue(currentLyric.text);
  // Do not replace sustained vocals with a gap marker after just one second.
  const longGapMarker = nextLyric && progressMs - currentLyric.timeMs >= 5000 &&
    shouldShowGapMarker(currentLyric.timeMs, nextLyric.timeMs, progressMs);
  const instrumental = explicitInstrumental || longGapMarker;

  return {
    prev: prevLyric ? prevLyric.text : '',
    line: instrumental ? MUSIC_SYMBOL : currentLyric.text,
    next: nextLyric ? nextLyric.text : '',
    instrumental,
    lineProgress,
  };
}

function pushStatus(message) {
  if (!mainWindow) return;
  mainWindow.webContents.send('state:update', {
    status: message,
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
    mode: store.get('mode'),
    opacity: store.get('opacity'),
    zoom: store.get('zoom'),
    theme: store.get('theme'),
    clickThrough: store.get('clickThrough'),
    autoHideWhenPaused: store.get('autoHideWhenPaused'),
    lyricOffsetMs: store.get('lyricOffsetMs'),
    provider: store.get('provider'),
    ...extra,
  });
}

// Schedule boundaries locally between player samples. Each new sample replaces
// the pending deadline, including after a seek, pause or track change.
function renderClock() {
    clearTimeout(lineTimer);
    if (!clockSample) return;
    const {playback, at} = clockSample;
    const track = playback.item;
    const elapsed = performance.now() - at;
    const currentLyrics = lyricResult.lines || [];
    const syncOffsetMs = store.get('lyricOffsetMs');
    const rate = playback.is_playing ? (playback.rate ?? 1) : 0;
    const rawProgressMs = (playback.progress_ms || 0) + elapsed * rate + syncOffsetMs;
    const trackDurationMs = track.duration_ms || rawProgressMs;
    const progressMs = Math.max(0, Math.min(trackDurationMs, rawProgressMs));
    const idx = getCurrentLyricIndex(currentLyrics, progressMs);
    const displayed = buildDisplayedLines(currentLyrics, idx, progressMs);
    displayed.cue = currentLyrics[idx]?.timeMs;
    displayed.nextCue = currentLyrics[idx + 1]?.timeMs;

    pushUiState({
      playing: playback.is_playing,
      status: lyricStatus(track),
      plain: lyricResult.text || '',
      track: {
        id: track.id,
        name: track.name,
        artist: track.artists.map((a) => a.name).join(', '),
      },
      current: displayed,
    });
    const next = currentLyrics[idx + 1];
    if (rate > 0 && next && elapsed < 2500 && (!track.duration_ms || next.timeMs <= track.duration_ms)) {
      const delay = (next.timeMs - rawProgressMs) / rate;
      if (delay > 0 && delay < 2500) lineTimer = setTimeout(renderClock, Math.ceil(delay));
    }
}

async function pollPlayback(version) {
  const apple = store.get('provider') === 'apple';
  try {
    const provider = apple ? 'apple' : 'spotify';
    const playback = media.playback(await media.request(provider, 'read'), provider);
    if (generation !== version || Date.now() < warningUntil) return;
    if (!playback || !playback.item) {
      if (currentTrackId) resetLyrics();
      if (hiddenByPause) mainWindow.showInactive();
      hiddenByPause = false;
      pushUiState({ status: apple ? 'Play in Apple Music or select Spotify in settings.' : 'Open Spotify and play a song.', current: null, playing: false });
      return;
    }

    if (playback.is_playing) keepVisible = false;
    if (!keepVisible && !playback.is_playing && store.get('autoHideWhenPaused')) {
      stopClock();
      if (mainWindow?.isVisible()) mainWindow.hide();
      hiddenByPause = true;
      pushUiState({ status: 'Paused. Overlay hidden until playback resumes.' });
      return;
    }

    if (playback.is_playing && hiddenByPause) {
      mainWindow.showInactive();
      hiddenByPause = false;
    }

    const track = playback.item;
    if (!track.id) {
      stopClock();
      pushUiState({ status: 'No track metadata found.', current: null });
      return;
    }

    if (track.id !== currentTrackId) {
      resetLyrics();
      currentTrackId = track.id;
      loadLyrics(track);
    } else if (Date.now() >= retryAt) {
      loadLyrics(track);
    }
    const now = performance.now();
    clockSample = { playback: stabilize(playback, clockSample, now), at: now };
    renderClock();
  } catch (err) {
    if (generation !== version) return;
    stopClock();
    pushUiState({ current: null, status: `Error: ${err.message}` });
  }
}

function startPlaybackPolling() {
  if (playbackTimer) clearInterval(playbackTimer);
  const version = ++generation;
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try { await pollPlayback(version); } finally { busy = false; }
  }
  tick();
  playbackTimer = setInterval(tick, store.get('provider') === 'apple' ? 200 : 350);
}

app.whenReady().then(() => {
  const existingOffset = Number(store.get('lyricOffsetMs')) || 0;
  if (!Number.isFinite(existingOffset) || Math.abs(existingOffset) > 4000) {
    store.set('lyricOffsetMs', DEFAULT_ADVANCE);
  }
  createWindow();
  createTray();
  registerShortcuts();
  ipcMain.on('overlay:control-hover', (event, hovered) => {
    if (event.sender !== mainWindow.webContents || typeof hovered !== 'boolean') return;
    if (!store.get('clickThrough') || controlHovered === hovered) return;
    controlHovered = hovered;
    mainWindow.setIgnoreMouseEvents(!hovered, { forward: true });
  });
  ipcMain.on('overlay:sync-line', (event, id, cue) => {
    if (event.sender === mainWindow.webContents) syncToLine(id, cue);
  });
  ipcMain.handle('overlay:settings', (event) => {
    if (event.sender !== mainWindow.webContents) return;
    openPanel();
  });
  ipcMain.on('settings:fit', (event, height) => {
    if (event.sender !== settingsPanel?.webContents || !Number.isInteger(height)) return;
    const bounds = settingsPanel.getBounds();
    const limit = screen.getDisplayMatching(bounds).workArea.height - 12;
    const next = Math.min(380, limit, Math.max(80, height));
    if (Math.abs(next - bounds.height) > 1) settingsPanel.setBounds({...bounds, height: next});
  });
  ipcMain.on('settings:choose', (event, index, child) => {
    if (event.sender !== settingsPanel?.webContents || !Number.isInteger(index)) return;
    const item = settingsActions[index];
    const action = child === null ? item : Number.isInteger(child) && item?.submenu?.[child];
    if (typeof action?.click === 'function') action.click();
  });
  ipcMain.handle('music:control', (_, action) => control(action));
  startPlaybackPolling();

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

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => {
  settingsPanel?.destroy();
  stopClock();
  media.stop();
  globalShortcut.unregisterAll();
  if (playbackTimer) clearInterval(playbackTimer);
});
