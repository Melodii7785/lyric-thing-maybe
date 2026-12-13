// Fullscreen view: the artwork block on one side with the playback controls fading in when the
// pointer moves, the lyrics filling the rest of the screen. The layout, proportions and the
// controls/artwork fade levels follow the fullscreen view of Spicy Lyrics (AGPL-3.0); the page
// plumbing is rebuilt for the web (the browser's own Fullscreen API instead of Spotify's window).
const IDLE_MS = 750; // controls fade this long after the pointer stops, unless it is over the artwork
const CLOSE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

export function createFullscreen(deps) {
  const { $, onChange, getDeviceClass, setDeviceClass, suggestConsole } = deps;
  const body = document.body;
  const media = $('nowbar').querySelector('.nb-media');
  let isOpen = false;
  let usedBrowserFullscreen = false;
  let idleTimer = 0;
  let overMedia = false;
  let wakeLock = null;
  let pinned = false; // controls kept on screen (set from a gamepad's B button)

  $('fs-close').innerHTML = CLOSE_ICON;

  // The renderer rebuilds its page element for each song, so the class is re-applied when it does.
  const lyricHost = $('lyrics');
  function markPage() {
    lyricHost.querySelector('.SpicyLyricsPage')?.classList.toggle('Fullscreen', isOpen);
  }
  new MutationObserver(markPage).observe(lyricHost, { childList: true });

  function settleLayout() {
    // The lyric virtualizer measures its box; tell it the box just changed shape.
    window.requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    window.setTimeout(() => window.dispatchEvent(new Event('resize')), 350);
  }

  // ---- controls fade -------------------------------------------------------
  function setActive(active) {
    body.classList.toggle('fs-active', active && !overMedia);
    body.classList.toggle('fs-hover', overMedia);
    body.classList.toggle('fs-idle', !active && !overMedia);
  }
  function poke() {
    if (!isOpen) return;
    setActive(true);
    window.clearTimeout(idleTimer);
    // Over the artwork the controls stay; elsewhere they fade once the pointer is still.
    if (!overMedia && !pinned) idleTimer = window.setTimeout(() => setActive(false), IDLE_MS);
  }
  function setPinned(next) {
    pinned = !!next;
    window.clearTimeout(idleTimer);
    if (!isOpen) return;
    if (pinned) setActive(true); else poke();
  }
  document.addEventListener('pointermove', poke, { passive: true });
  document.addEventListener('pointerdown', poke, { passive: true });
  media.addEventListener('pointerenter', () => { overMedia = true; window.clearTimeout(idleTimer); setActive(true); });
  media.addEventListener('pointerleave', () => { overMedia = false; poke(); });

  // ---- open / close --------------------------------------------------------
  async function requestWake() {
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { wakeLock = null; }
  }
  function releaseWake() {
    try { wakeLock?.release(); } catch { /* already released */ }
    wakeLock = null;
  }
  // The first time, ask what the page is running on. Answered once, changeable in the settings.
  function askDevice() {
    return new Promise(resolve => {
      const dialog = $('fs-device');
      const computer = $('fs-device-computer');
      const consoleBtn = $('fs-device-console');
      const finish = value => {
        dialog.hidden = true;
        document.removeEventListener('keydown', onKey, true);
        computer.onclick = consoleBtn.onclick = null;
        resolve(value);
      };
      function onKey(event) {
        if (event.key === 'Escape') { event.stopPropagation(); finish(''); return; }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          (document.activeElement === computer ? consoleBtn : computer).focus();
        }
      }
      computer.onclick = () => finish('computer');
      consoleBtn.onclick = () => finish('console');
      document.addEventListener('keydown', onKey, true);
      dialog.hidden = false;
      (suggestConsole?.() ? consoleBtn : computer).focus();
    });
  }
  async function open() {
    if (isOpen) return;
    if (!getDeviceClass?.()) {
      const answer = await askDevice();
      if (!answer) return;
      setDeviceClass?.(answer);
    }
    if (isOpen) return;
    isOpen = true;
    body.classList.add('fs-open');
    markPage();
    setActive(true);
    poke();
    void requestWake();
    try {
      const el = document.documentElement;
      const request = el.requestFullscreen || el.webkitRequestFullscreen;
      if (request && !document.fullscreenElement) {
        await request.call(el);
        usedBrowserFullscreen = true;
      }
    } catch { usedBrowserFullscreen = false; /* the view still works inside the window */ }
    settleLayout();
    onChange?.({ open: true });
  }
  async function close() {
    if (!isOpen) return;
    isOpen = false;
    window.clearTimeout(idleTimer);
    overMedia = false;
    pinned = false;
    body.classList.remove('fs-open', 'fs-active', 'fs-hover', 'fs-idle');
    markPage();
    releaseWake();
    if (usedBrowserFullscreen && document.fullscreenElement) {
      try { await document.exitFullscreen(); } catch { /* already out */ }
    }
    usedBrowserFullscreen = false;
    settleLayout();
    onChange?.({ open: false });
  }
  function toggle() { return isOpen ? close() : open(); }

  $('fs-open').addEventListener('click', () => void open());
  $('fs-close').addEventListener('click', () => void close());
  // Leaving through the browser (Esc, the system back gesture) leaves the view too.
  document.addEventListener('fullscreenchange', () => { if (isOpen && usedBrowserFullscreen && !document.fullscreenElement) void close(); });
  document.addEventListener('visibilitychange', () => { if (isOpen && document.visibilityState === 'visible') void requestWake(); });
  document.addEventListener('keydown', event => {
    const typing = /^(input|textarea|select)$/i.test(event.target?.tagName || '') || event.target?.isContentEditable;
    if (event.key === 'Escape' && isOpen) { void close(); return; }
    if (!typing && !event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === 'f' && !body.classList.contains('mp-open')) {
      if (!$('lyrics-panel').hidden || isOpen) void toggle();
    }
  });
  // The phone player has its own full-screen page.
  window.matchMedia('(max-width:900px)').addEventListener?.('change', event => { if (event.matches && isOpen) void close(); });

  return { open, close, toggle, poke, setPinned, isPinned: () => pinned, isOpen: () => isOpen };
}
