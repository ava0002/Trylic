const overlay = document.getElementById('overlay');
const statusEl = document.getElementById('status');
const prevEl = document.getElementById('prevLine');
const currentEl = document.getElementById('currentLine');
const nextEl = document.getElementById('nextLine');
const focusEl = document.getElementById('focusLine');
const setupCard = document.getElementById('setupCard');
const clientIdInput = document.getElementById('clientIdInput');
const saveClientIdBtn = document.getElementById('saveClientIdBtn');
const dashboardBtn = document.getElementById('dashboardBtn');

let lastCurrentLine = '';
let lastInstrumental = false;
let tapCount = 0;
let tapTimer = null;

function swapLine(target, text) {
  if ((target.dataset.raw || '') === text) return false;

  if (target._swapTimer) clearTimeout(target._swapTimer);
  target.animate(
    [
      { opacity: 1, transform: 'translateY(0px) scale(1)' },
      { opacity: 0, transform: 'translateY(-8px) scale(0.985)' },
    ],
    { duration: 140, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' }
  );

  target._swapTimer = setTimeout(() => {
    target.dataset.raw = text;
    target.textContent = text;
    target.animate(
      [
        { opacity: 0, transform: 'translateY(10px) scale(0.985)' },
        { opacity: 1, transform: 'translateY(0px) scale(1)' },
      ],
      { duration: 240, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards' }
    );
  }, 125);

  return true;
}

window.overlayApi.onStateUpdate((state) => {
  if (typeof state.opacity === 'number') {
    document.documentElement.style.setProperty('--overlay-opacity', String(state.opacity));
  }
  if (typeof state.zoom === 'number') {
    document.documentElement.style.setProperty('--font-scale', String(state.zoom));
  }
  if (state.theme) {
    overlay.dataset.theme = state.theme;
  }
  if (state.mode) {
    overlay.classList.toggle('mode-focus', state.mode === 'focus');
    overlay.classList.toggle('mode-context', state.mode === 'context');
  }
  if (state.status) {
    statusEl.textContent = state.status;
  }
  if (typeof state.needsClientId === 'boolean') {
    setupCard.classList.toggle('hidden', !state.needsClientId);
  }

  if (state.current) {
    const activeLine = state.current.line || '';
    const isInstrumental = Boolean(state.current.instrumental);

    overlay.classList.toggle('instrumental', isInstrumental);
    swapLine(prevEl, state.current.prev || '');
    swapLine(currentEl, activeLine);
    swapLine(nextEl, state.current.next || '');
    swapLine(focusEl, activeLine);
    focusEl.classList.toggle('show', Boolean(activeLine));

    lastCurrentLine = activeLine;
    lastInstrumental = isInstrumental;
    return;
  }

  if (lastCurrentLine || lastInstrumental) {
    overlay.classList.remove('instrumental');
    swapLine(prevEl, '');
    swapLine(currentEl, '');
    swapLine(nextEl, '');
    swapLine(focusEl, '');
    focusEl.classList.remove('show');
    lastCurrentLine = '';
    lastInstrumental = false;
  }
});

saveClientIdBtn.addEventListener('click', async () => {
  const value = clientIdInput.value.trim();
  if (!value) return;
  await window.overlayApi.setClientId(value);
  clientIdInput.value = '';
});

dashboardBtn.addEventListener('click', async () => {
  await window.overlayApi.openSpotifyDashboard();
});

window.addEventListener('keydown', async (event) => {
  if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'm') {
    const nextMode = overlay.classList.contains('mode-focus') ? 'context' : 'focus';
    await window.overlayApi.setMode(nextMode);
  }

  if (event.ctrlKey && event.shiftKey && event.key === 'ArrowUp') {
    await window.overlayApi.updateZoom(0.1);
  }
  if (event.ctrlKey && event.shiftKey && event.key === 'ArrowDown') {
    await window.overlayApi.updateZoom(-0.1);
  }
});

overlay.addEventListener('click', () => {
  tapCount += 1;
  if (tapTimer) clearTimeout(tapTimer);

  tapTimer = setTimeout(async () => {
    if (tapCount >= 4) {
      await window.overlayApi.hideOverlay();
    } else if (tapCount === 3) {
      await window.overlayApi.toggleClickThrough();
    }
    tapCount = 0;
    tapTimer = null;
  }, 320);
});
