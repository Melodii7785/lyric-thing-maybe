// Phone player page (#/player): a full-screen lyrics view with a small header,
// a controls sheet that opens when you tap near the bottom of the screen, and a
// big-cover view that fills the screen with Apple's tall motion cover or a
// Spotify Canvas (your choice of which comes first), else the plain cover.
//
// The layout and behaviour are adapted from Spicy Lyrics Mobile
// (spicylyrics/mobile, AGPL-3.0), rebuilt for the web.
import { NOWBAR_ICONS as ICON } from './nowbar-icons.js';

const ROUTE = '#/player';
const PHONE = '(max-width:900px)';
const TAP_ZONE = 0.62; // taps below this fraction of the screen height toggle the controls
const RESYNC_BACK_MS = 300;
const CONTROLS_HIDE_MS = 3000; // the controls fade this long after the last touch
const PREFER_KEY = 'lyricthing.bigCoverPrefers';
const loadPrefer = () => { try { return localStorage.getItem(PREFER_KEY) === 'canvas' ? 'canvas' : 'animated'; } catch { return 'animated'; } };
const clamp01 = value => Math.min(1, Math.max(0, value));
const formatTime = ms => {
  const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};

const PILL_ICONS = {
  resync: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 0 0-14.5-4.4L4 8.5"/><path d="M4 4v4.5h4.5"/><path d="M4 13a8 8 0 0 0 14.5 4.4L20 15.5"/><path d="M20 20v-4.5h-4.5"/></svg>',
  cover: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3"/></svg>',
  like: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.8 2.8L16.5 9.5"/></svg>',
  queue: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h11M4 12h8M4 17h8"/><path d="M17 12v8m-4-4h8"/></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
};

export function createMobilePlayer(deps) {
  const { $, api, Hls, click, seekTo, getPositionMs, getDurationMs, getMotionEnabled, openSettings, onStageChange, onMotionVideo } = deps;
  const phone = window.matchMedia(PHONE);
  const root = $('mp');
  const stage = $('mp-stage');
  const video = $('mp-video');
  let isOpen = false;
  let controlsOpen = false;
  let bigCover = false;
  let track = null;
  let mediaToken = 0;
  let canvasToken = 0;
  let media = null; // { kind: 'animated' } | { kind: 'canvas', url } | null (plain cover)
  let stageHls = null;
  let wakeLock = null;
  let draggingTimeline = false;
  const canvasMemo = new Map();

  // ---- static markup -------------------------------------------------------
  $('mp-shuffle').innerHTML = ICON.shuffle;
  $('mp-prev').innerHTML = ICON.skip;
  $('mp-next').innerHTML = ICON.skip;
  $('mp-loop').innerHTML = ICON.loop + ICON.looptrack;
  $('mp-play').innerHTML = ICON.play;
  $('mp-close').innerHTML = PILL_ICONS.close;
  for (const [id, key] of [['mp-resync', 'resync'], ['mp-cover-btn', 'cover'], ['mp-like', 'like'], ['mp-queue', 'queue'], ['mp-settings', 'settings']]) {
    $(id).innerHTML = PILL_ICONS[key];
  }

  // ---- open / close (a route, so the back button closes it) ----------------
  function apply() {
    // Without a song there is nothing to show, and the page behind has the connect button: a direct
    // launch at #/player (the installed app does that) waits until playback is known.
    const want = location.hash === ROUTE && phone.matches && !!track;
    if (want === isOpen) return;
    isOpen = want;
    document.body.classList.toggle('mp-open', isOpen);
    root.setAttribute('aria-hidden', String(!isOpen));
    if (isOpen) {
      setControls(false);
      tick();
      void requestWake();
      if (bigCover && media?.kind === 'canvas') playCanvas();
      window.requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
      notifyStage();
    } else {
      releaseWake();
      setBigCover(false);
      window.requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
      notifyStage();
    }
  }
  window.addEventListener('hashchange', apply);
  phone.addEventListener?.('change', () => { apply(); void resolveMedia(); });
  let openedByUs = false;
  $('mp-open').addEventListener('click', () => { openedByUs = true; location.hash = ROUTE; });
  $('mp-close').addEventListener('click', () => {
    // Back out of the history entry we added; a direct visit to #/player just clears the hash.
    if (openedByUs) { openedByUs = false; history.back(); } else location.hash = '';
  });
  async function requestWake() {
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { wakeLock = null; }
  }
  function releaseWake() {
    try { wakeLock?.release(); } catch { /* already released */ }
    wakeLock = null;
  }
  document.addEventListener('visibilitychange', () => { if (isOpen && document.visibilityState === 'visible') void requestWake(); });

  // ---- controls sheet: tap near the bottom ---------------------------------
  // Over the lyrics and over a Canvas the sheet fades by itself; over Apple's cover or the plain
  // cover it stays, since the cover isn't competing with anything.
  let hideTimer = 0;
  const autoHides = () => !bigCover || stage.dataset.mode === 'canvas';
  function armHide() {
    window.clearTimeout(hideTimer);
    if (!controlsOpen || !autoHides()) return;
    hideTimer = window.setTimeout(() => {
      // Never fade the controls out from under a finger that is still dragging the timeline.
      if (draggingTimeline) { armHide(); return; }
      setControls(false);
    }, CONTROLS_HIDE_MS);
  }
  function setControls(next) {
    controlsOpen = autoHides() ? next : true;
    root.classList.toggle('mp-controls', controlsOpen);
    armHide();
  }
  // Touching the sheet keeps it up for another stretch.
  $('mp-sheet').addEventListener('pointerdown', armHide, true);
  $('mp-sheet').addEventListener('click', armHide, true);
  // Capture phase: a tap in the bottom zone belongs to the controls, so it is stopped before
  // a lyric line under it can treat it as "jump to this line".
  document.addEventListener('click', event => {
    if (!isOpen) return;
    if (event.target.closest('button, a, input, select, [role="slider"], #mp-header')) return;
    if (bigCover) {
      // Only a Canvas hides its controls, so only a Canvas needs a tap to bring them back. Its
      // sheet stays on screen (title and timeline), so a tap on it counts too.
      if (stage.dataset.mode !== 'canvas') return;
    } else if (event.target.closest('#mp-sheet') || event.clientY < window.innerHeight * TAP_ZONE) return;
    event.stopPropagation();
    event.preventDefault();
    setControls(!controlsOpen);
  }, true);

  // ---- header and meta -----------------------------------------------------
  function setCover(src) {
    for (const id of ['mp-cover', 'mp-still']) $(id).src = src;
  }
  function setTrack(next) {
    // Playback polls call this every few seconds; only a new song does any work.
    if (track && track.id === next.id) { track = { ...track, ...next, image: track.image }; return; }
    track = next;
    apply();
    const sub = [next.artist, next.year].filter(Boolean).join(' · ');
    $('mp-title').textContent = next.title || '';
    $('mp-sub').textContent = sub;
    $('mp-sheet-title').textContent = next.title || '';
    $('mp-sheet-sub').textContent = sub;
    $('mp-still-title').textContent = next.title || '';
    $('mp-still-sub').textContent = sub;
    if (next.image) setCover(next.image);
    void resolveMedia();
  }

  // ---- playback buttons ----------------------------------------------------
  for (const [id, target] of [['mp-shuffle', 'shuffle-toggle'], ['mp-prev', 'previous-track'], ['mp-play', 'play-pause'], ['mp-next', 'next-track'], ['mp-loop', 'repeat-toggle']]) {
    $(id).addEventListener('click', () => click(target));
  }
  function sync({ playing, shuffle, repeat, durationMs }) {
    $('mp-play').innerHTML = playing ? ICON.pause : ICON.play;
    $('mp-play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
    $('mp-shuffle').classList.toggle('mp-on', !!shuffle);
    $('mp-shuffle').setAttribute('aria-pressed', String(!!shuffle));
    $('mp-loop').classList.toggle('mp-on', repeat !== 'off');
    $('mp-loop').classList.toggle('mp-track', repeat === 'track');
    $('mp-loop').setAttribute('aria-pressed', String(repeat !== 'off'));
    $('mp-duration').textContent = formatTime(durationMs);
  }

  // ---- timeline ------------------------------------------------------------
  const timeline = $('mp-timeline');
  function paintTimeline(value) {
    timeline.style.setProperty('--mp-progress', String(value));
    timeline.setAttribute('aria-valuenow', String(Math.round(value * 100)));
  }
  function timelineFraction(event) {
    const rect = timeline.getBoundingClientRect();
    return clamp01((event.clientX - rect.left) / rect.width);
  }
  timeline.addEventListener('pointerdown', event => {
    if (!getDurationMs()) return;
    draggingTimeline = true;
    timeline.setPointerCapture(event.pointerId);
    const value = timelineFraction(event);
    paintTimeline(value);
    $('mp-position').textContent = formatTime(value * getDurationMs());
    event.preventDefault();
  });
  timeline.addEventListener('pointermove', event => {
    if (!draggingTimeline) return;
    const value = timelineFraction(event);
    paintTimeline(value);
    $('mp-position').textContent = formatTime(value * getDurationMs());
  });
  timeline.addEventListener('pointerup', event => {
    if (!draggingTimeline) return;
    draggingTimeline = false;
    seekTo(Math.round(timelineFraction(event) * getDurationMs()));
  });
  timeline.addEventListener('pointercancel', () => { draggingTimeline = false; });
  function tick() {
    if (!isOpen) return;
    const duration = getDurationMs();
    $('mp-duration').textContent = formatTime(duration);
    if (draggingTimeline) return;
    const position = Math.min(duration, Math.max(0, getPositionMs()));
    $('mp-position').textContent = formatTime(position);
    paintTimeline(duration ? position / duration : 0);
  }

  // ---- pill ----------------------------------------------------------------
  $('mp-resync').addEventListener('click', () => {
    // Step back a hair and re-seek, so the lyrics pick the position up again.
    const button = $('mp-resync');
    button.classList.remove('mp-spin');
    void button.offsetWidth;
    button.classList.add('mp-spin');
    seekTo(Math.max(0, Math.round(getPositionMs() - RESYNC_BACK_MS)));
  });
  $('mp-cover-btn').addEventListener('click', () => setBigCover(!bigCover));
  $('mp-settings').addEventListener('click', () => { location.hash = ''; window.setTimeout(openSettings, 60); });
  $('mp-like').addEventListener('click', () => $('nb-heart').click());
  const heart = $('nb-heart');
  function paintLike() {
    const liked = heart.classList.contains('nb-filled');
    $('mp-like').classList.toggle('mp-on', liked);
    $('mp-like').setAttribute('aria-pressed', String(liked));
    $('mp-like').setAttribute('aria-label', liked ? 'Remove from Liked Songs' : 'Add to Liked Songs');
    $('mp-like').hidden = heart.hidden;
  }
  new MutationObserver(paintLike).observe(heart, { attributes: true, attributeFilter: ['class', 'hidden'] });
  paintLike();
  let queueTimer = 0;
  $('mp-queue').addEventListener('click', async () => {
    if (!track?.uri) return;
    const label = $('mp-toast');
    const say = text => {
      label.textContent = text;
      label.classList.add('mp-visible');
      window.clearTimeout(queueTimer);
      queueTimer = window.setTimeout(() => label.classList.remove('mp-visible'), 2200);
    };
    try {
      await api('/api/spotify/player/queue', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ uri: track.uri, device_id: deps.selectedDevice() || undefined }),
      });
      say('added to your queue');
    } catch (error) {
      say('could not queue it: ' + error.message);
    }
  });

  // ---- big cover -----------------------------------------------------------
  // Tells the page what the stage hides, so it can stop animating things nobody can see.
  function notifyStage() {
    const covered = isOpen && bigCover;
    document.body.classList.toggle('mp-covered', covered);
    onStageChange?.({ covered, opaque: covered && stage.dataset.mode === 'canvas' });
  }
  new MutationObserver(notifyStage).observe(stage, { attributes: true, attributeFilter: ['data-mode'] });
  // One <video> serves two jobs. When Apple's animated cover wins it is attached at song load and
  // keeps playing for the whole song: the page's Kawarp background samples it (onMotionVideo) and
  // the big cover just shows it. A Canvas is different: only its lookup happens at song load, and
  // its mp4 is loaded when the big cover opens and dropped when it closes.
  function setBigCover(next) {
    if (next === bigCover) return;
    bigCover = next;
    root.classList.toggle('mp-big', bigCover);
    $('mp-cover-btn').classList.toggle('mp-on', bigCover);
    $('mp-cover-btn').setAttribute('aria-pressed', String(bigCover));
    setControls(controlsOpen);
    if (bigCover) { if (media?.kind === 'canvas') playCanvas(); } else unloadCanvas();
    notifyStage();
    if (bigCover) setControls(true);
  }
  function setStill() {
    stage.dataset.mode = 'still';
    if (bigCover) setControls(true);
  }
  function dropVideo() {
    if (stageHls) { stageHls.destroy(); stageHls = null; }
    video.onloadeddata = null;
    video.onerror = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    setStill();
  }
  function unloadCanvas() {
    if (media?.kind !== 'canvas') return;
    canvasToken++;
    dropVideo();
  }
  function playCanvas() {
    const token = ++canvasToken;
    video.muted = true; video.loop = true; video.playsInline = true;
    video.onloadeddata = () => { if (token === canvasToken) { stage.dataset.mode = 'canvas'; video.play().catch(() => {}); setControls(true); } };
    video.onerror = () => { if (token === canvasToken) setStill(); };
    video.src = media.url;
  }
  function playAnimated(found, token) {
    video.muted = true; video.loop = true; video.playsInline = true;
    const ready = () => {
      if (token !== mediaToken) return;
      stage.dataset.mode = found.mode;
      video.play().catch(() => {});
      if (bigCover) setControls(true);
      onMotionVideo?.(video);
    };
    const failed = () => {
      if (token !== mediaToken) return;
      media = null;
      dropVideo();
      onMotionVideo?.(null, true);
    };
    video.onloadeddata = ready;
    video.onerror = failed;
    if (Hls.isSupported()) {
      stageHls = new Hls();
      stageHls.on(Hls.Events.ERROR, (_event, data) => { if (data.fatal) { stageHls?.destroy(); stageHls = null; failed(); } });
      stageHls.loadSource(found.url);
      stageHls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) video.src = found.url;
    else failed();
  }
  async function fetchCanvas() {
    if (!/^[A-Za-z0-9]{22}$/.test(track.id || '')) return null;
    if (canvasMemo.has(track.id)) return canvasMemo.get(track.id);
    try {
      const data = await api('/api/spotify/canvas?id=' + track.id);
      canvasMemo.set(track.id, data.url || null);
      return data.url || null;
    } catch { return null; /* the service is optional decoration */ }
  }
  async function fetchAnimated() {
    try {
      const motion = await api('/api/apple-motion');
      const url = motion.tall || motion.square;
      return url ? { url, mode: motion.tall ? 'tall' : 'square' } : null;
    } catch { return null; }
  }
  // Runs once per song (and when the preference or the motion switch changes), not when the big
  // cover is opened. The preferred kind is asked first; the other is only asked if it has nothing,
  // so a song never pays for both.
  async function resolveMedia() {
    const token = ++mediaToken;
    canvasToken++;
    const hadAnimated = media?.kind === 'animated';
    media = null;
    dropVideo();
    if (hadAnimated) onMotionVideo?.(null);
    if (!track || !phone.matches || !getMotionEnabled()) return;
    const order = loadPrefer() === 'canvas' ? ['canvas', 'animated'] : ['animated', 'canvas'];
    for (const kind of order) {
      if (kind === 'canvas') {
        const url = await fetchCanvas();
        if (token !== mediaToken) return;
        if (url) { media = { kind: 'canvas', url }; onMotionVideo?.(null, true); if (bigCover && isOpen) playCanvas(); return; }
      } else {
        const found = await fetchAnimated();
        if (token !== mediaToken) return;
        if (found) { media = { kind: 'animated' }; playAnimated(found, token); return; }
      }
    }
    onMotionVideo?.(null, true);
  }
  $('big-cover-prefers')?.addEventListener('change', () => {
    try { localStorage.setItem(PREFER_KEY, $('big-cover-prefers').value); } catch { /* storage can be blocked */ }
    void resolveMedia();
  });
  if ($('big-cover-prefers')) $('big-cover-prefers').value = loadPrefer();
  for (const id of ['mp-still']) $(id).addEventListener('error', () => {});

  apply();
  return { setTrack, setCover, sync, tick, refreshMedia: resolveMedia };
}
