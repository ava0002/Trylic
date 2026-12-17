const overlay = document.getElementById('overlay');
const statusEl = document.getElementById('status');
const prevEl = document.getElementById('prevLine');
const currentEl = document.getElementById('currentLine');
const nextEl = document.getElementById('nextLine');
const focusEl = document.getElementById('focusLine');

const gear = document.getElementById('settings');
const controls = [...document.querySelectorAll('header button')];
let clickThrough = false;
let overControl = false;

// Windows forwards mouse movement even while the overlay ignores clicks.
function updateControlHover(inside) {
  if (inside === overControl) return;
  overControl = inside;
  window.overlayApi.controlHover(inside);
}
window.addEventListener('mousemove', event => {
  if (clickThrough) updateControlHover(controls.some(button => button.contains(event.target)));
});
document.addEventListener('mouseleave', () => updateControlHover(false));
gear.addEventListener('click', event => {
  event.stopPropagation();
  window.overlayApi.openSettings();
});

const toggle = document.querySelector('[data-action="toggle"]');
document.querySelectorAll('button[data-action]').forEach(button => {
  button.addEventListener('click', event => {
    event.stopPropagation();
    window.overlayApi.control(button.dataset.action);
  });
});
let lastCurrentLine = '';
let lastInstrumental = false;
let tapCount = 0;
let tapTimer = null;

function swapLine(target, text) {
  if (target.dataset.requested === text) return false;
  target.dataset.requested = text;

  target._transition?.cancel();
  const words = document.createElement('span');
  words.textContent = text;
  if (text && target !== prevEl) {
    words.className = 'sync-words';
    words.title = 'Click when you hear this line to sync lyrics';
    words.addEventListener('pointerdown', event => {
      if (event.button === 0 && Number.isFinite(target.cue)) {
        window.overlayApi.syncLine(target.trackId, target.cue);
      }
    });
    words.addEventListener('click', event => event.stopPropagation());
  }
  target.replaceChildren(words);
  if (text && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const active = target === currentEl || target === focusEl;
    target._transition = target.animate(
      [
        { opacity: active ? 0.72 : 0.28, transform: 'translateY(12px) scale(0.975)' },
        { opacity: 1, transform: 'translateY(0) scale(1)' }
      ],
      { duration: active ? 300 : 340, easing: 'cubic-bezier(0.2, 0.75, 0.25, 1)' }
    );
  }
  return true;
}

let feedbackTimer;
let latestStatus = statusEl.textContent;
window.overlayApi.onStateUpdate((state) => {
  if (typeof state.clickThrough === 'boolean' && clickThrough !== state.clickThrough) {
    clickThrough = state.clickThrough;
    updateControlHover(clickThrough && controls.some(button => button.matches(':hover')));
  }
  if (state.provider) {
    overlay.dataset.provider = state.provider;
  }
  if ('playing' in state) {
    toggle.textContent = state.playing ? 'Ⅱ' : '▶';
    toggle.title = state.playing ? 'Pause' : 'Play';
  }
  if (typeof state.opacity === 'number') {
    document.documentElement.style.setProperty('--overlay-opacity', String(state.opacity));
  }
  if (state.theme) {
    overlay.dataset.theme = state.theme;
  }
  if (state.mode) {
    overlay.classList.toggle('mode-focus', state.mode === 'focus');
    overlay.classList.toggle('mode-context', state.mode === 'context');
  }
  if (state.status) {
    latestStatus = state.status;
    if (!feedbackTimer) statusEl.textContent = latestStatus;
  }
  if (state.syncFeedback) {
    clearTimeout(feedbackTimer);
    statusEl.textContent = state.syncFeedback;
    statusEl.classList.add('sync-feedback');
    feedbackTimer = setTimeout(() => {
      feedbackTimer = null;
      statusEl.classList.remove('sync-feedback');
      statusEl.textContent = latestStatus;
    }, 1800);
  }

  if ('plain' in state || state.current === null) {
    const plain = document.getElementById('plain');
    const text = state.plain || '';
    if (plain.textContent !== text) {
      plain.textContent = text;
      plain.scrollTop = 0;
    }
    plain.hidden = !text;
    overlay.classList.toggle('unsynced', Boolean(text));
  }

  if (state.current) {
    for (const target of [currentEl, focusEl, nextEl]) {
      target.trackId = state.track?.id;
      target.cue = target === nextEl ? state.current.nextCue : state.current.cue;
    }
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

  if (state.current === null) {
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

window.addEventListener('keydown', async (event) => {
  if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'm') {
    const nextMode = overlay.classList.contains('mode-focus') ? 'context' : 'focus';
    await window.overlayApi.setMode(nextMode);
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
