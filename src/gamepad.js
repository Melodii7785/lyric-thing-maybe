// Controller support for the fullscreen view (built for an Xbox browser in gamepad mode, but any
// standard-mapping gamepad works).
//
//   A play/pause        B show or hide the controls    X like       Y fullscreen view on/off
//   LB previous / RB next (previous restarts the song after the first 3 seconds, like the buttons)
//   LT resync lyrics    D-pad left/right  -/+ 10 seconds (presses are batched into one seek)
//   D-pad up/down: lyrics sooner / later by 50 ms (for TVs and speakers that lag behind)
//
// The browser keeps Menu (hold it to go back to cursor mode) for itself, so B pressed a few times
// or held shows a reminder of that.
const BTN = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
const SEEK_STEP_MS = 10000;
const SEEK_SETTLE_MS = 350;
const REPEAT_FIRST_MS = 420;
const REPEAT_EVERY_MS = 140;
const RESYNC_BACK_MS = 300;
const HINT_PRESSES = 3;
const HINT_WINDOW_MS = 2000;
const HINT_HOLD_MS = 1200;

const formatTime = ms => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};

export function createGamepadControls(deps) {
  const { $, fullscreen, click, seekTo, getPositionMs, getDurationMs, adjustLyricOffset } = deps;
  const toast = $('fs-toast');
  let toastTimer = 0;
  function say(text, ms = 1600) {
    toast.textContent = text;
    toast.classList.add('fs-toast-on');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('fs-toast-on'), ms);
  }

  // ---- batched seeking -----------------------------------------------------
  let pendingSeek = 0;
  let seekTimer = 0;
  function nudgeSeek(direction) {
    const duration = getDurationMs() || Infinity;
    const base = getPositionMs();
    pendingSeek += direction * SEEK_STEP_MS;
    const target = Math.min(Math.max(0, base + pendingSeek), Math.max(0, duration - 1000));
    say((direction > 0 ? '▶▶ ' : '◀◀ ') + formatTime(target), SEEK_SETTLE_MS + 900);
    window.clearTimeout(seekTimer);
    seekTimer = window.setTimeout(() => {
      const final = Math.min(Math.max(0, getPositionMs() + pendingSeek), Math.max(0, duration - 1000));
      pendingSeek = 0;
      seekTo(Math.round(final));
    }, SEEK_SETTLE_MS);
  }

  // ---- B reminder ----------------------------------------------------------
  let bTimes = [];
  let bDownAt = 0;
  function remindMenu() { say('Hold Menu to leave gamepad mode', 4500); }

  // ---- the "computer or console" prompt ------------------------------------
  function dialogOpen() { return !$('fs-device').hidden; }
  function dialogPress(index) {
    const choices = [$('fs-device-computer'), $('fs-device-console')];
    if (index === BTN.LEFT) choices[0].focus();
    else if (index === BTN.RIGHT) choices[1].focus();
    else if (index === BTN.A) {
      (choices.includes(document.activeElement) ? document.activeElement : choices[0]).click();
    }
  }

  // ---- actions -------------------------------------------------------------
  function press(index) {
    if (dialogOpen()) { dialogPress(index); return; }
    if (index === BTN.B) {
      const now = performance.now();
      bDownAt = now;
      bTimes = bTimes.filter(t => now - t < HINT_WINDOW_MS);
      bTimes.push(now);
      if (bTimes.length >= HINT_PRESSES) { bTimes = []; remindMenu(); }
      if (fullscreen.isOpen()) fullscreen.setPinned(!fullscreen.isPinned());
      return;
    }
    if (index === BTN.Y) { void fullscreen.toggle(); return; }
    if (!fullscreen.isOpen()) {
      // Outside the fullscreen view the buttons that need no screen still work.
      if (index === BTN.A) click('play-pause');
      else if (index === BTN.LB) click('previous-track');
      else if (index === BTN.RB) click('next-track');
      return;
    }
    fullscreen.poke();
    switch (index) {
      case BTN.A: click('play-pause'); break;
      case BTN.X: click('nb-heart'); break;
      case BTN.LB: click('previous-track'); break;
      case BTN.RB: click('next-track'); break;
      case BTN.LT: seekTo(Math.max(0, Math.round(getPositionMs() - RESYNC_BACK_MS))); say('lyrics resynced'); break;
      case BTN.LEFT: nudgeSeek(-1); break;
      case BTN.RIGHT: nudgeSeek(1); break;
      case BTN.UP: say(adjustLyricOffset(50)); break;
      case BTN.DOWN: say(adjustLyricOffset(-50)); break;
      default: break;
    }
  }

  // ---- polling -------------------------------------------------------------
  const down = new Map(); // index -> { since, lastRepeat }
  const REPEATING = new Set([BTN.LEFT, BTN.RIGHT, BTN.UP, BTN.DOWN]);
  function frame(now) {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let pad = null;
    for (let i = 0; i < pads.length; i++) if (pads[i]) { pad = pads[i]; break; }
    if (pad) {
      for (let index = 0; index < pad.buttons.length; index++) {
        const pressed = pad.buttons[index].pressed || pad.buttons[index].value > 0.6;
        const state = down.get(index);
        if (pressed && !state) { down.set(index, { since: now, lastRepeat: now }); press(index); }
        else if (pressed && state && REPEATING.has(index) && !dialogOpen()
          && now - state.since > REPEAT_FIRST_MS && now - state.lastRepeat > REPEAT_EVERY_MS) {
          state.lastRepeat = now;
          press(index);
        } else if (!pressed && state) {
          down.delete(index);
          if (index === BTN.B) bDownAt = 0;
        }
      }
      const b = down.get(BTN.B);
      if (b && bDownAt && now - bDownAt > HINT_HOLD_MS) { bDownAt = 0; remindMenu(); }
    }
    window.requestAnimationFrame(frame);
  }
  window.requestAnimationFrame(frame);

  return { say };
}
