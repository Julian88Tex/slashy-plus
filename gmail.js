/* Slashy+: Gmail helper (v1.3)
 *
 * Runs on mail.google.com but does nothing unless the extension's
 * background worker asks it to. When asked, it waits for the thread to
 * open, then uses Gmail's own toolbar: More (⋮) > Mute / Unmute.
 * This is Gmail's real mute, so it behaves exactly like muting in Gmail.
 */

(() => {
  'use strict';

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function visible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  // Gmail's buttons react to the full mouse sequence, not just click().
  function press(el) {
    for (const type of ['mouseover', 'mousedown', 'mouseup', 'click']) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    }
  }

  async function waitFor(fn, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const v = fn();
      if (v) return v;
      await sleep(250);
    }
    return null;
  }

  function labelOf(el) {
    return ((el.getAttribute('aria-label') || el.getAttribute('data-tooltip') || '') + '').trim();
  }

  function threadOpen() {
    const main = document.querySelector('[role="main"]');
    const subject = main && main.querySelector('h2');
    return visible(subject) ? subject : null;
  }

  function threadMissing() {
    const t = (document.querySelector('[role="main"]') || {}).innerText || '';
    return /could not be loaded|does not exist|conversation .*not (be )?found/i.test(t);
  }

  // The "More" button in the main toolbar above the thread (gh="mtb"),
  // not the per-message "More" menus further down.
  function findToolbarMore() {
    const bars = [...document.querySelectorAll('[gh="mtb"]')].filter(visible);
    for (const bar of bars) {
      const btns = [...bar.querySelectorAll('[role="button"]')].filter(visible);
      const more = btns.find((b) => /^more( email)? options$/i.test(labelOf(b)))
        || btns.find((b) => /^more$/i.test(labelOf(b)));
      if (more) return more;
    }
    return null;
  }

  function menuItem(re) {
    return [...document.querySelectorAll('[role="menuitem"]')]
      .filter(visible)
      .find((m) => re.test((m.innerText || m.textContent || '').trim()));
  }

  function closeMenu() {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
  }

  // Returns 'muted', 'unmuted', or null if the menu could not be read.
  async function readState() {
    const more = findToolbarMore();
    if (!more) return null;
    press(more);
    const item = await waitFor(() => menuItem(/^(un)?mute$/i), 3000);
    const state = item ? (/^unmute$/i.test(item.innerText.trim()) ? 'muted' : 'unmuted') : null;
    closeMenu();
    await sleep(300);
    return state;
  }

  async function doAction(action) {
    const want = action === 'unmute' ? 'unmuted' : 'muted';

    const opened = await waitFor(() => threadOpen() || (threadMissing() && 'missing'), 30000);
    if (!opened) return { ok: false, error: 'Thread never opened in Gmail (wrong account or not signed in?)' };
    if (opened === 'missing') return { ok: false, error: 'Gmail could not find this thread in that account' };

    const more = await waitFor(findToolbarMore, 8000);
    if (!more) return { ok: false, error: 'Could not find Gmail\'s More menu' };

    press(more);
    const item = await waitFor(() => menuItem(/^(un)?mute$/i), 4000);
    if (!item) {
      closeMenu();
      return { ok: false, error: 'Mute was not in Gmail\'s More menu' };
    }

    const isMutedNow = /^unmute$/i.test(item.innerText.trim());
    if ((want === 'muted') === isMutedNow) {
      closeMenu();
      return { ok: true, state: want, already: true };
    }

    press(item);
    await sleep(1500);

    // Muting closes the thread view; if it is still open, double check.
    if (threadOpen()) {
      const s = await readState();
      if (s && s !== want) return { ok: false, error: 'Gmail did not confirm the ' + action };
    }
    return { ok: true, state: want };
  }

  let busy = false;
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.type !== 'STR_DO_MUTE') return false;
    if (busy) { sendResponse(null); return false; } // background retries
    busy = true;
    doAction(msg.action)
      .catch((e) => ({ ok: false, error: String((e && e.message) || e) }))
      .then((res) => { busy = false; sendResponse(res); });
    return true;
  });
})();
