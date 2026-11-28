// Desktop NowBar: artwork crossfade, metadata fade and marquee, a controls
// overlay opened by clicking the artwork, a like button, a timeline and a
// volume capsule, plus a left/right side swap.
//
// The look and behaviour follow the NowBar of Spicy Lyrics
// (spicylyrics/spicy-lyrics, AGPL-3.0), rebuilt on plain DOM for this app.
import { NOWBAR_ICONS as ICON } from './nowbar-icons.js';

const SIDE_KEY = 'lyricthing.nowbarSide';
const clamp01 = value => Math.min(1, Math.max(0, value));
const formatTime = ms => {
  const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};

export function createNowbar(deps) {
  const { $, api, selectedDevice, seekTo, click, getPositionMs, getDurationMs } = deps;
  const root = $('nowbar');
  const panel = $('lyrics-panel');
  const toggle = $('nb-toggle');
  const heart = $('nb-heart');
  const volume = $('nb-volume');
  const timeline = $('nb-timeline');
  const note = $('nb-note');
  let open = false;
  let currentUri = null;
  let liked = false;
  let likeBusy = false;
  let draggingTimeline = false;
  let volumeLevel = 0.5;
  let lastAudible = 0.5;
  let volumeSupported = true;
  let volumeSendTimer = 0;
  let volumeSentAt = 0;

  // ---- static markup -------------------------------------------------------
  heart.innerHTML = ICON.heart;
  $('nb-shuffle').innerHTML = ICON.shuffle;
  $('nb-prev').innerHTML = ICON.skip;
  $('nb-next').innerHTML = ICON.skip;
  $('nb-loop-icon').innerHTML = ICON.loop + ICON.looptrack;
  $('nb-volume-icon').innerHTML = ICON.volume;
  const playIcon = () => ICON.play;
  const pauseIcon = () => ICON.pause;
  $('nb-play').innerHTML = playIcon();

  // ---- expand / collapse ---------------------------------------------------
  function setOpen(next) {
    open = next;
    root.classList.toggle('nb-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Hide playback controls' : 'Show playback controls');
  }
  toggle.addEventListener('click', () => setOpen(!open));

  // ---- side swap -----------------------------------------------------------
  function applySide(side) {
    const left = side === 'left';
    panel.classList.toggle('nb-left', left);
    const button = $('nb-swap');
    button.setAttribute('aria-label', left ? 'Move the NowBar to the right' : 'Move the NowBar to the left');
    button.title = left ? 'Move to the right' : 'Move to the left';
  }
  let side = 'right';
  try { side = localStorage.getItem(SIDE_KEY) === 'left' ? 'left' : 'right'; } catch { /* storage can be blocked */ }
  applySide(side);
  $('nb-swap').addEventListener('click', () => {
    side = side === 'left' ? 'right' : 'left';
    try { localStorage.setItem(SIDE_KEY, side); } catch { /* storage can be blocked */ }
    applySide(side);
    window.requestAnimationFrame(refreshMarquees);
  });

  // ---- artwork -------------------------------------------------------------
  function setCover(src) {
    const cover = $('nowbar-cover');
    const from = $('nowbar-cover-from');
    const previous = cover.getAttribute('src');
    if (previous) {
      from.src = previous;
      from.classList.remove('nb-from-out');
      void from.offsetWidth;
      from.classList.add('nb-from-out');
    }
    cover.classList.remove('art-changing');
    void cover.offsetWidth;
    cover.src = src;
    cover.classList.add('art-changing');
  }

  // ---- title and artist ----------------------------------------------------
  function measureMarquee(el) {
    const span = el.firstElementChild;
    if (!span) return;
    el.classList.remove('nb-scroll');
    const overflow = Math.ceil(span.scrollWidth - el.clientWidth);
    if (overflow > 2) {
      el.style.setProperty('--nb-shift', -overflow + 'px');
      el.style.setProperty('--nb-scroll-time', Math.max(8, overflow / 14 + 6) + 's');
      el.classList.add('nb-scroll');
    }
  }
  function refreshMarquees() {
    measureMarquee($('nowbar-title'));
    measureMarquee($('nowbar-artist'));
  }
  window.addEventListener('resize', refreshMarquees);
  let metaTimer = 0;
  let shownTitle = '';
  let shownArtist = '';
  function setMeta(title, artist) {
    if (title === shownTitle && artist === shownArtist) return;
    const meta = root.querySelector('.nb-meta');
    const apply = () => {
      $('nowbar-title').firstElementChild.textContent = title;
      $('nowbar-artist').firstElementChild.textContent = artist;
      shownTitle = title;
      shownArtist = artist;
      meta.classList.remove('nb-hidden');
      window.requestAnimationFrame(refreshMarquees);
    };
    window.clearTimeout(metaTimer);
    if (!shownTitle) { apply(); return; }
    meta.classList.add('nb-hidden');
    metaTimer = window.setTimeout(apply, 350);
  }

  // ---- playback buttons ----------------------------------------------------
  for (const [id, target] of [['nb-shuffle', 'shuffle-toggle'], ['nb-prev', 'previous-track'], ['nb-play', 'play-pause'], ['nb-next', 'next-track'], ['nb-loop', 'repeat-toggle']]) {
    $(id).addEventListener('click', () => click(target));
  }
  function sync({ playing, shuffle, repeat, durationMs }) {
    $('nb-play').innerHTML = playing ? pauseIcon() : playIcon();
    $('nb-play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
    $('nb-shuffle').classList.toggle('nb-on', !!shuffle);
    $('nb-shuffle').setAttribute('aria-pressed', String(!!shuffle));
    $('nb-loop').classList.toggle('nb-on', repeat !== 'off');
    $('nb-loop').classList.toggle('nb-track', repeat === 'track');
    $('nb-loop').setAttribute('aria-pressed', String(repeat !== 'off'));
    $('nb-loop').setAttribute('aria-label', 'Repeat ' + repeat);
    $('nb-duration').textContent = formatTime(durationMs);
  }

  // ---- generic pointer slider ---------------------------------------------
  function bindSlider(el, { vertical, onMove, onCommit, onHover, onLeave }) {
    let active = false;
    const fraction = event => {
      const rect = el.getBoundingClientRect();
      return vertical ? clamp01(1 - (event.clientY - rect.top) / rect.height) : clamp01((event.clientX - rect.left) / rect.width);
    };
    el.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      active = true;
      el.setPointerCapture(event.pointerId);
      el.classList.add('nb-dragging');
      onMove(fraction(event), true);
      event.preventDefault();
    });
    el.addEventListener('pointermove', event => {
      const value = fraction(event);
      if (active) onMove(value, true);
      else if (onHover) onHover(value);
    });
    const finish = event => {
      if (!active) return;
      active = false;
      el.classList.remove('nb-dragging');
      onCommit(fraction(event));
    };
    el.addEventListener('pointerup', finish);
    el.addEventListener('pointercancel', () => { active = false; el.classList.remove('nb-dragging'); onLeave?.(); });
    el.addEventListener('pointerleave', () => { if (!active) onLeave?.(); });
  }

  // ---- timeline ------------------------------------------------------------
  const preview = $('nb-preview');
  function showPreview(value) {
    preview.textContent = formatTime(value * getDurationMs());
    preview.style.left = value * 100 + '%';
    preview.classList.add('nb-visible');
  }
  function paintTimeline(value) {
    timeline.style.setProperty('--nb-progress', String(value));
    timeline.setAttribute('aria-valuenow', String(Math.round(value * 100)));
  }
  bindSlider(timeline, {
    vertical: false,
    onMove(value) {
      if (!getDurationMs()) return;
      draggingTimeline = true;
      paintTimeline(value);
      $('nb-position').textContent = formatTime(value * getDurationMs());
      showPreview(value);
    },
    onCommit(value) {
      preview.classList.remove('nb-visible');
      if (!draggingTimeline) return;
      draggingTimeline = false;
      if (getDurationMs()) seekTo(Math.round(value * getDurationMs()));
    },
    onHover(value) { if (getDurationMs()) showPreview(value); },
    onLeave() { preview.classList.remove('nb-visible'); },
  });
  timeline.addEventListener('keydown', event => {
    const step = event.key === 'ArrowRight' ? 5000 : event.key === 'ArrowLeft' ? -5000 : 0;
    if (!step || !getDurationMs()) return;
    event.preventDefault();
    seekTo(Math.min(getDurationMs(), Math.max(0, getPositionMs() + step)));
  });
  function tick() {
    const duration = getDurationMs();
    $('nb-duration').textContent = formatTime(duration);
    if (draggingTimeline) return;
    const position = Math.min(duration, Math.max(0, getPositionMs()));
    $('nb-position').textContent = formatTime(position);
    paintTimeline(duration ? position / duration : 0);
    timeline.classList.toggle('nb-disabled', !duration);
  }

  // ---- volume --------------------------------------------------------------
  function paintVolume() {
    volume.style.setProperty('--nb-level', String(volumeLevel));
    volume.classList.toggle('nb-muted', volumeLevel === 0);
    volume.classList.toggle('nb-low', volumeLevel > 0 && volumeLevel < 0.5);
    volume.classList.toggle('nb-icon-on-fill', volumeLevel > 0.12);
    volume.setAttribute('aria-valuenow', String(Math.round(volumeLevel * 100)));
  }
  async function sendVolume() {
    volumeSentAt = Date.now();
    try {
      await api('/api/spotify/player/volume', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ volume_percent: Math.round(volumeLevel * 100), device_id: selectedDevice() || undefined }),
      });
    } catch (error) {
      showNote(error.message === 'spotify_access_denied' ? 'that device will not take volume changes from here.' : 'could not change the volume: ' + error.message);
    }
  }
  function queueVolume(final) {
    window.clearTimeout(volumeSendTimer);
    const wait = final ? 0 : Math.max(0, 160 - (Date.now() - volumeSentAt));
    volumeSendTimer = window.setTimeout(sendVolume, wait);
  }
  function setVolume(level, final) {
    volumeLevel = clamp01(level);
    if (volumeLevel > 0) lastAudible = volumeLevel;
    paintVolume();
    queueVolume(final);
  }
  bindSlider(volume, {
    vertical: true,
    onMove: value => { setVolume(value, false); showVolumePreview(value); },
    onCommit: value => { setVolume(value, true); hideVolumePreview(); },
    onHover: showVolumePreview,
    onLeave: hideVolumePreview,
  });
  const volumePreview = $('nb-volume-preview');
  function showVolumePreview(value) {
    volumePreview.textContent = Math.round(value * 100) + '%';
    volumePreview.style.bottom = value * 100 + '%';
    volumePreview.classList.add('nb-visible');
  }
  function hideVolumePreview() { volumePreview.classList.remove('nb-visible'); }
  volume.addEventListener('wheel', event => {
    event.preventDefault();
    setVolume(volumeLevel + (event.deltaY < 0 ? 0.05 : -0.05), true);
  }, { passive: false });
  volume.addEventListener('keydown', event => {
    const step = event.key === 'ArrowUp' || event.key === 'ArrowRight' ? 0.05 : event.key === 'ArrowDown' || event.key === 'ArrowLeft' ? -0.05 : 0;
    if (!step) return;
    event.preventDefault();
    setVolume(volumeLevel + step, true);
  });
  // The mute button sits on the slider; a click on it must not start a drag.
  $('nb-volume-icon').addEventListener('pointerdown', event => event.stopPropagation());
  $('nb-volume-icon').addEventListener('click', () => setVolume(volumeLevel === 0 ? (lastAudible || 0.5) : 0, true));
  function setDevice(device) {
    volumeSupported = !device || device.supportsVolume !== false;
    root.classList.toggle('nb-no-volume', !volumeSupported);
    if (device && Number.isFinite(Number(device.volumePercent))) {
      volumeLevel = clamp01(Number(device.volumePercent) / 100);
      if (volumeLevel > 0) lastAudible = volumeLevel;
    }
    paintVolume();
  }

  // ---- like ----------------------------------------------------------------
  function showNote(text) {
    note.textContent = text;
    note.hidden = !text;
  }
  function paintHeart() {
    heart.classList.toggle('nb-filled', liked);
    heart.setAttribute('aria-pressed', String(liked));
    heart.setAttribute('aria-label', liked ? 'Remove from Liked Songs' : 'Add to Liked Songs');
  }
  async function loadLiked(uri) {
    currentUri = uri && /^spotify:track:/.test(uri) ? uri : null;
    liked = false;
    heart.hidden = !currentUri;
    paintHeart();
    if (!currentUri) return;
    const asked = currentUri;
    try {
      const data = await api('/api/spotify/library?uri=' + encodeURIComponent(asked));
      if (asked !== currentUri) return;
      liked = !!data.liked;
      paintHeart();
      showNote('');
    } catch (error) {
      if (asked !== currentUri) return;
      if (error.message === 'library_scope_missing') {
        heart.classList.add('nb-disabled');
        heart.title = 'log in with Spotify again to enable hearts';
        showNote('log out and connect Spotify again to enable the heart button.');
      }
    }
  }
  heart.addEventListener('click', async () => {
    if (!currentUri || likeBusy || heart.classList.contains('nb-disabled')) return;
    likeBusy = true;
    const asked = currentUri;
    const next = !liked;
    liked = next;
    heart.classList.remove('nb-press', 'nb-press-reverse');
    void heart.offsetWidth;
    heart.classList.add(next ? 'nb-press' : 'nb-press-reverse');
    paintHeart();
    try {
      await api('/api/spotify/library?uri=' + encodeURIComponent(asked), { method: next ? 'PUT' : 'DELETE' });
    } catch (error) {
      if (asked === currentUri) { liked = !next; paintHeart(); }
      showNote(error.message === 'library_scope_missing' ? 'log out and connect Spotify again to enable the heart button.' : 'could not update your library: ' + error.message);
      if (error.message === 'library_scope_missing') heart.classList.add('nb-disabled');
    } finally {
      likeBusy = false;
    }
  });
  heart.addEventListener('animationend', () => heart.classList.remove('nb-press', 'nb-press-reverse'));

  paintVolume();
  return { setCover, setMeta, sync, tick, setDevice, loadLiked, refreshMarquees };
}
