/* Slashy+: content script (v1.3)
 *
 * Renames thread titles in the Slashy email list and thread view, keyed by
 * Gmail thread ID (data-thread-id on list rows / the /t/<acct>/<id> URL).
 *
 * Renamed titles are amber, italic, dotted-underlined, with the ✎ edit
 * button always visible right after the name. Non-renamed titles show the
 * ✎ button on hover. The thread view only ever touches the subject <h1> —
 * never the compose area.
 *
 * v1.3: a mute button next to each title mutes the thread with Gmail's own
 * Mute (see background.js / gmail.js). Muted threads are dimmed in Slashy.
 */

(() => {
  'use strict';

  const KEY_PREFIX = 'rename:';
  const MUTE_PREFIX = 'mute:';
  const storage = (chrome.storage && (chrome.storage.sync || chrome.storage.local));

  // After the extension is reloaded, copies of this script still running in
  // already-open tabs lose their connection to Chrome. Detect that and shut
  // this copy down quietly instead of throwing "Extension context invalidated".
  let dead = false;
  function alive() {
    if (dead) return false;
    try { if (chrome.runtime && chrome.runtime.id) return true; } catch (e) { /* invalidated */ }
    dead = true;
    try { observer.disconnect(); } catch (e) { /* not started yet */ }
    document.querySelectorAll('.str-edit-btn, .str-mute-btn, .str-pal-item, .str-editor').forEach((el) => el.remove());
    return false;
  }

  /** threadId -> { name, original, ts } */
  let renames = {};
  /** threadId -> { ts, subject, account } for threads muted via this extension */
  let mutes = {};
  /** threadIds with a mute/unmute in flight */
  const busy = new Set();
  let applying = false; // guard against reacting to our own DOM writes

  // ---------------------------------------------------------------- storage

  function loadAll() {
    return new Promise((resolve) => {
      storage.get(null, (items) => {
        renames = {};
        mutes = {};
        for (const [k, v] of Object.entries(items || {})) {
          if (k.startsWith(KEY_PREFIX) && v && v.name) {
            renames[k.slice(KEY_PREFIX.length)] = v;
          } else if (k.startsWith(MUTE_PREFIX) && v) {
            mutes[k.slice(MUTE_PREFIX.length)] = v;
          }
        }
        resolve();
      });
    });
  }

  function saveRename(threadId, name, original) {
    const rec = { name, original, ts: Date.now() };
    renames[threadId] = rec;
    storage.set({ [KEY_PREFIX + threadId]: rec });
  }

  function removeRename(threadId) {
    delete renames[threadId];
    storage.remove(KEY_PREFIX + threadId);
  }

  chrome.storage.onChanged.addListener((changes) => {
    let touched = false;
    for (const [k, ch] of Object.entries(changes)) {
      if (k.startsWith(MUTE_PREFIX)) {
        const mid = k.slice(MUTE_PREFIX.length);
        if (ch.newValue) mutes[mid] = ch.newValue;
        else delete mutes[mid];
        touched = true;
        continue;
      }
      if (!k.startsWith(KEY_PREFIX)) continue;
      const id = k.slice(KEY_PREFIX.length);
      if (ch.newValue && ch.newValue.name) renames[id] = ch.newValue;
      else delete renames[id];
      touched = true;
    }
    if (touched) applyAll();
  });

  // ------------------------------------------------------------- selectors

  // The subject span in a Slashy list row. Primary match is by the Tailwind
  // classes Slashy uses today; fallbacks keep it working if those shift.
  function findSubjectSpan(row) {
    const spans = row.querySelectorAll('span');
    for (const s of spans) {
      const c = typeof s.className === 'string' ? s.className : '';
      if (
        c.includes('text-ellipsis') &&
        c.includes('pointer-events-none') &&
        c.includes('text-[var(--text-primary)]')
      ) {
        return s;
      }
    }
    const mid = row.querySelector('.flex-1.min-w-0 span');
    if (mid) return mid;
    return null;
  }

  // The thread-view subject heading: the visible <h1> that is not inside a
  // compose editor. Structural — no text matching, so it can never touch
  // recipients, drafts, or message bodies.
  function findThreadHeader() {
    const heads = document.querySelectorAll('h1');
    for (const h of heads) {
      if (h.closest('[contenteditable="true"], form, [role="textbox"], .str-editor')) continue;
      const r = h.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return h;
    }
    return null;
  }

  // ---------------------------------------------------------------- apply

  function applyRow(row) {
    const threadId = row.getAttribute('data-thread-id');
    if (!threadId) return;
    const span = findSubjectSpan(row);
    if (!span) return;

    // Clean up any badge left over from an earlier version
    const oldBadge = span.parentElement && span.parentElement.querySelector('.str-badge');
    if (oldBadge) oldBadge.remove();

    const rec = renames[threadId];

    if (!rec) {
      if (span.dataset.strRenamed === '1') {
        const orig = span.dataset.strOriginal;
        if (orig != null) span.textContent = orig;
        span.classList.remove('str-renamed');
        delete span.dataset.strRenamed;
        delete span.dataset.strOriginal;
        const a = row.querySelector('a[href*="/t/"]');
        if (a && a.dataset.strTitled === '1') { a.removeAttribute('title'); delete a.dataset.strTitled; }
      }
      ensureButton(span, threadId, false);
      ensureMuteButton(row, span, threadId);
      return;
    }

    // Capture the real subject before overwriting it. If React re-rendered,
    // the span's text is the real subject again; keep the record fresh.
    const current = span.textContent;
    if (current !== rec.name) {
      if (current && current.trim() && span.dataset.strRenamed !== '1') {
        span.dataset.strOriginal = current;
        if (rec.original !== current) {
          rec.original = current;
          storage.set({ [KEY_PREFIX + threadId]: rec });
        }
      }
      span.textContent = rec.name;
    }
    span.dataset.strRenamed = '1';
    if (span.dataset.strOriginal == null && rec.original) {
      span.dataset.strOriginal = rec.original;
    }
    span.classList.add('str-renamed');

    const a = row.querySelector('a[href*="/t/"]');
    if (a) {
      a.title = 'Renamed by you — actual subject: ' + (rec.original || 'unknown');
      a.dataset.strTitled = '1';
    }

    ensureButton(span, threadId, true);
    ensureMuteButton(row, span, threadId);
  }

  // Thread view: rename only the subject <h1>.
  function applyDetailView() {
    const m = location.pathname.match(/\/t\/[^/]+\/([0-9a-f]+)/i);
    const h = findThreadHeader();
    if (!h) return;

    const threadId = m && m[1];

    // Stale state from a previous thread shown in the same element
    if (h.dataset.strThreadId && h.dataset.strThreadId !== threadId) {
      h.classList.remove('str-renamed');
      h.removeAttribute('title');
      delete h.dataset.strThreadId;
      delete h.dataset.strRenamed;
      delete h.dataset.strOriginal;
      h.querySelectorAll('.str-edit-btn, .str-mute-btn').forEach((b) => b.remove());
    }
    if (!threadId) return;
    h.dataset.strThreadId = threadId;

    const rec = renames[threadId];
    const btn = h.querySelector('.str-edit-btn');
    const textOf = () => {
      // h1 text excluding our button
      let t = '';
      h.childNodes.forEach(n => { if (n.nodeType === Node.TEXT_NODE) t += n.textContent; });
      return t;
    };

    if (!rec) {
      if (h.dataset.strRenamed === '1') {
        const orig = h.dataset.strOriginal;
        h.textContent = orig != null ? orig : textOf();
        h.classList.remove('str-renamed');
        h.removeAttribute('title');
        delete h.dataset.strRenamed;
        delete h.dataset.strOriginal;
      }
      ensureHeaderButton(h, threadId, false);
      ensureHeaderMute(h, threadId);
      return;
    }

    const current = textOf();
    if (current !== rec.name) {
      if (current && current.trim() && h.dataset.strRenamed !== '1') {
        h.dataset.strOriginal = current;
        if (rec.original !== current) {
          rec.original = current;
          storage.set({ [KEY_PREFIX + threadId]: rec });
        }
      }
      h.textContent = rec.name; // clears children, incl. any old button
    }
    h.dataset.strRenamed = '1';
    if (h.dataset.strOriginal == null && rec.original) h.dataset.strOriginal = rec.original;
    h.classList.add('str-renamed');
    h.title = 'Renamed by you — actual subject: ' + (rec.original || 'unknown');
    ensureHeaderButton(h, threadId, true);
    ensureHeaderMute(h, threadId);
  }

  function applyAll() {
    if (!alive()) return;
    applying = true;
    try {
      document.querySelectorAll('[data-thread-id]').forEach(applyRow);
      applyDetailView();
      ensureToolbarMute();
      ensurePalette();
    } finally {
      setTimeout(() => { applying = false; }, 0);
    }
  }

  // ---------------------------------------------------------- rename button

  function makeButton(threadId, getSpan) {
    const btn = document.createElement('button');
    btn.className = 'str-edit-btn';
    btn.type = 'button';
    btn.title = 'Rename this thread (display only)';
    btn.textContent = '✎';
    btn.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openEditor(btn, threadId, getSpan());
    });
    return btn;
  }

  // List rows: pencil right after the title; always visible when renamed.
  function ensureButton(span, threadId, renamed) {
    const parent = span && span.parentElement;
    if (!parent) return;
    let btn = parent.querySelector('.str-edit-btn');
    if (!btn) {
      btn = makeButton(threadId, () => span);
      parent.insertBefore(btn, span.nextSibling);
    }
    btn.classList.toggle('str-on', !!renamed);
  }

  // Thread view: pencil inside the <h1>, right after the title text.
  function ensureHeaderButton(h, threadId, renamed) {
    let btn = h.querySelector('.str-edit-btn');
    if (!btn) {
      btn = makeButton(threadId, () => h);
      h.appendChild(btn);
    }
    btn.classList.toggle('str-on', !!renamed);
  }

  // ------------------------------------------------------------ mute (Gmail)

  function accountFromPath(path) {
    const m = (path || '').match(/\/t\/([^/]+)\/[0-9a-f]+/i);
    return m ? decodeURIComponent(m[1]) : '';
  }

  function muteTitle(threadId) {
    if (busy.has(threadId)) return 'Working in Gmail…';
    return mutes[threadId]
      ? 'Muted in Gmail. Click to unmute'
      : 'Mute this thread in Gmail (future replies skip your inbox)';
  }

  // Outline speaker with an x, drawn like Slashy's own gray toolbar icons.
  const MUTE_ICON =
    '<svg class="str-mute-icon" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M11 4.7a.7.7 0 0 0-1.2-.5L6.4 7.6A1.4 1.4 0 0 1 5.4 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.4a1.4 1.4 0 0 1 1 .4l3.4 3.4a.7.7 0 0 0 1.2-.5z"/>' +
    '<path d="M22 9l-6 6M16 9l6 6"/></svg>';

  function paintMute(btn, threadId) {
    const on = !!mutes[threadId];
    const working = busy.has(threadId);
    btn.classList.toggle('str-on', on);
    btn.classList.toggle('str-busy', working);
    const look = working ? 'busy' : 'icon';
    if (btn.dataset.strLook !== look) {
      btn.dataset.strLook = look;
      if (working) btn.textContent = '…';
      else btn.innerHTML = MUTE_ICON;
    }
    const t = muteTitle(threadId);
    if (btn.title !== t) btn.title = t;
  }

  function makeMuteButton(threadId, getAccount, getSubject) {
    const btn = document.createElement('button');
    btn.className = 'str-mute-btn';
    btn.type = 'button';
    btn.dataset.strThreadId = threadId;
    btn.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleMute(threadId, getAccount(), getSubject());
    });
    paintMute(btn, threadId);
    return btn;
  }

  function repaintMuteButtons(threadId) {
    document.querySelectorAll('.str-mute-btn').forEach((b) => {
      if (b.dataset.strThreadId === threadId) paintMute(b, threadId);
    });
  }

  function toast(text, isError) {
    const el = document.createElement('div');
    el.className = 'str-toast' + (isError ? ' str-toast-err' : '');
    el.textContent = text;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), isError ? 7000 : 3500);
  }

  function toggleMute(threadId, account, subject) {
    if (busy.has(threadId)) return;
    if (!alive()) { toast('Slashy+ was updated. Reload this tab to use it.', true); return; }
    const action = mutes[threadId] ? 'unmute' : 'mute';
    busy.add(threadId);
    repaintMuteButtons(threadId);
    chrome.runtime.sendMessage({ type: 'STR_GMAIL_MUTE', threadId, account, action }, (res) => {
      busy.delete(threadId);
      const err = chrome.runtime.lastError;
      if (err || !res || !res.ok) {
        toast('Could not ' + action + ' in Gmail: ' + ((res && res.error) || (err && err.message) || 'unknown error') +
          '. The Gmail tab was left open for you.', true);
      } else if (action === 'mute') {
        const rec = { ts: Date.now(), subject: subject || '', account: res.account || account || '' };
        mutes[threadId] = rec;
        storage.set({ [MUTE_PREFIX + threadId]: rec });
        toast(res.already ? 'Already muted in Gmail' : 'Muted in Gmail');
      } else {
        delete mutes[threadId];
        storage.remove(MUTE_PREFIX + threadId);
        toast('Unmuted in Gmail');
      }
      repaintMuteButtons(threadId);
      applyAll();
    });
  }

  // List rows: mute button right after the ✎ button; dim the row when muted.
  function ensureMuteButton(row, span, threadId) {
    const parent = span && span.parentElement;
    if (!parent) return;
    let btn = parent.querySelector('.str-mute-btn');
    if (!btn) {
      const link = () => row.querySelector('a[href*="/t/"]');
      btn = makeMuteButton(
        threadId,
        () => { const a = link(); return accountFromPath(a ? a.getAttribute('href') : ''); },
        () => span.dataset.strOriginal || span.textContent
      );
      const edit = parent.querySelector('.str-edit-btn');
      parent.insertBefore(btn, edit ? edit.nextSibling : span.nextSibling);
    } else {
      paintMute(btn, threadId);
    }
    row.classList.toggle('str-muted-row', !!mutes[threadId]);
  }

  // Thread view: mute button inside the <h1>, after the ✎ button.
  function ensureHeaderMute(h, threadId) {
    let btn = h.querySelector('.str-mute-btn');
    if (!btn) {
      btn = makeMuteButton(
        threadId,
        () => accountFromPath(location.pathname),
        () => h.dataset.strOriginal || [...h.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('')
      );
      h.appendChild(btn);
    } else {
      paintMute(btn, threadId);
    }
  }

  // --------------------------------------------- toolbar + ⌘K palette (mute)

  function currentThread() {
    const m = location.pathname.match(/\/t\/([^/]+)\/([0-9a-f]+)/i);
    return m ? { account: decodeURIComponent(m[1]), threadId: m[2] } : null;
  }

  function currentSubject() {
    const h = findThreadHeader();
    if (!h) return '';
    return (h.dataset.strOriginal ||
      [...h.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('')).trim();
  }

  // Slashy's top bar has unlabeled icon buttons (trash, star, ...). Put mute button
  // just left of the leftmost one on the right-hand side.
  function findToolbarAnchor() {
    const w = window.innerWidth;
    const btns = [...document.querySelectorAll('button')].filter((b) => {
      if (b.closest('.str-toolbar-mute, .command-palette, .str-editor, h1')) return false;
      const r = b.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.top >= 0 && r.top < 120 && r.left > w * 0.5;
    });
    if (!btns.length) return null;
    btns.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    let el = btns[0];
    while (el.parentElement && el.parentElement.children.length === 1) el = el.parentElement;
    return el;
  }

  function ensureToolbarMute() {
    const t = currentThread();
    let btn = document.querySelector('.str-toolbar-mute');
    if (btn && (!t || btn.dataset.strThreadId !== t.threadId || !btn.isConnected)) { btn.remove(); btn = null; }
    if (!t) return;
    if (!btn) {
      const anchor = findToolbarAnchor();
      if (!anchor || !anchor.parentElement) return;
      btn = makeMuteButton(t.threadId, () => (currentThread() || {}).account || '', currentSubject);
      btn.classList.add('str-toolbar-mute');
      anchor.parentElement.insertBefore(btn, anchor);
    } else {
      paintMute(btn, t.threadId);
    }
  }

  const PAL_WORDS = ['mute', 'unmute', 'silence', 'gmail mute'];
  let palSelected = false;
  let palLastQuery = null;

  function palMatch(q) {
    q = (q || '').trim().toLowerCase();
    if (!q) return 'empty';
    return PAL_WORDS.some((w) => w.startsWith(q) || q.startsWith(w)) ? 'match' : null;
  }

  function setPalSel(pal, on) {
    palSelected = !!on;
    const item = pal && pal.querySelector('.str-pal-item');
    if (item) item.classList.toggle('selected', palSelected);
    if (pal) pal.classList.toggle('str-own-sel', palSelected);
  }

  function runPalette() {
    const t = currentThread();
    const pal = document.querySelector('.command-palette');
    const input = pal && pal.querySelector('.command-palette-input');
    setPalSel(pal, false);
    // Close Slashy's palette the way a user would
    (input || document).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    if (t) toggleMute(t.threadId, t.account, currentSubject());
  }

  function ensurePalette() {
    const pal = document.querySelector('.command-palette');
    let item = document.querySelector('.str-pal-item');
    const t = currentThread();
    const list = pal && pal.querySelector('.command-palette-list');
    if (!pal || !list || !t) {
      if (item) item.remove();
      palSelected = false;
      palLastQuery = null;
      return;
    }
    const input = pal.querySelector('.command-palette-input');
    const q = input ? input.value : '';
    const m = palMatch(q);
    if (!m) {
      if (item) item.remove();
      setPalSel(pal, false);
      palLastQuery = q;
      return;
    }
    if (!item) {
      item = document.createElement('div');
      item.setAttribute('role', 'button');
      item.tabIndex = 0;
      item.className = 'command-palette-item keyboard-mode str-pal-item';
      item.innerHTML =
        '<span class="command-palette-icon str-pal-icon">' + MUTE_ICON + '</span>' +
        '<span class="command-palette-label"></span>' +
        '<span class="str-pal-tag">Slashy+</span>';
      item.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
      item.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); runPalette(); });
      item.addEventListener('mouseenter', () => setPalSel(document.querySelector('.command-palette'), true));
    }
    if (list.firstChild !== item) list.insertBefore(item, list.firstChild);
    const label = (mutes[t.threadId] ? 'Unmute' : 'Mute') + ' conversation in Gmail';
    const lab = item.querySelector('.command-palette-label');
    if (lab.textContent !== label) lab.textContent = label;
    // Pre-select our action once the query clearly asks for it ("mu", "mute", "unm"...)
    if (palLastQuery !== q) {
      palLastQuery = q;
      setPalSel(pal, m === 'match' && q.trim().length >= 2);
    } else {
      item.classList.toggle('selected', palSelected);
    }
  }

  // Keyboard: Enter runs our item when it's selected; arrows move between
  // our item and Slashy's list without fighting Slashy's own handling.
  document.addEventListener('keydown', (e) => {
    const item = document.querySelector('.str-pal-item');
    if (!item) return;
    const pal = item.closest('.command-palette');
    const firstNative = pal && pal.querySelector('.command-palette-item:not(.str-pal-item)');
    if (e.key === 'Enter' && palSelected) {
      e.preventDefault();
      e.stopImmediatePropagation();
      runPalette();
    } else if (e.key === 'ArrowDown' && palSelected) {
      e.preventDefault();
      e.stopImmediatePropagation();
      setPalSel(pal, false); // Slashy's first item is still its selection
    } else if (e.key === 'ArrowUp' && !palSelected && firstNative && firstNative.classList.contains('selected')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      setPalSel(pal, true);
    }
  }, true);

  // Hovering one of Slashy's items hands the selection back to Slashy
  document.addEventListener('mouseover', (e) => {
    if (!palSelected) return;
    const it = e.target && e.target.closest && e.target.closest('.command-palette-item');
    if (it && !it.classList.contains('str-pal-item')) setPalSel(it.closest('.command-palette'), false);
  }, true);

  // React updates the list as you type; refresh our item right away too
  document.addEventListener('input', (e) => {
    if (e.target && e.target.classList && e.target.classList.contains('command-palette-input')) scheduleApply();
  }, true);

  // ------------------------------------------------------------ inline editor

  let editorEl = null;

  function closeEditor() {
    if (editorEl) { editorEl.remove(); editorEl = null; }
    document.removeEventListener('mousedown', onDocDown, true);
    document.removeEventListener('keydown', onDocKey, true);
  }
  function onDocDown(e) { if (editorEl && !editorEl.contains(e.target)) closeEditor(); }
  function onDocKey(e) { if (e.key === 'Escape') closeEditor(); }

  function openEditor(anchorBtn, threadId, el) {
    closeEditor();
    const rec = renames[threadId];
    const elText = el ? (el.dataset.strOriginal || el.textContent.replace(/✎\s*$/, '')) : '';
    const original = (rec && rec.original) || elText;

    editorEl = document.createElement('div');
    editorEl.className = 'str-editor';
    editorEl.innerHTML =
      '<div class="str-editor-label">Display name for this thread</div>' +
      '<div class="str-editor-orig"></div>' +
      '<input class="str-editor-input" type="text" spellcheck="false">' +
      '<div class="str-editor-row">' +
      '  <button class="str-btn str-btn-save" type="button">Save</button>' +
      '  <button class="str-btn str-btn-reset" type="button">Restore original</button>' +
      '  <button class="str-btn str-btn-cancel" type="button">Cancel</button>' +
      '</div>';

    editorEl.querySelector('.str-editor-orig').textContent = 'Actual subject: ' + original;
    const input = editorEl.querySelector('.str-editor-input');
    input.value = (rec && rec.name) || original;

    editorEl.querySelector('.str-btn-save').addEventListener('click', () => {
      const v = input.value.trim();
      if (v && v !== original) saveRename(threadId, v, original);
      else removeRename(threadId);
      closeEditor();
      applyAll();
    });
    editorEl.querySelector('.str-btn-reset').addEventListener('click', () => {
      removeRename(threadId);
      closeEditor();
      applyAll();
    });
    editorEl.querySelector('.str-btn-cancel').addEventListener('click', closeEditor);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); editorEl.querySelector('.str-btn-save').click(); }
      e.stopPropagation();
    });
    editorEl.addEventListener('mousedown', (e) => e.stopPropagation());

    document.body.appendChild(editorEl);
    const r = anchorBtn.getBoundingClientRect();
    let left = Math.min(r.left, window.innerWidth - 356);
    let top = r.bottom + 6;
    if (top + 170 > window.innerHeight) top = r.top - 176;
    editorEl.style.left = Math.max(8, left) + 'px';
    editorEl.style.top = Math.max(8, top) + 'px';

    document.addEventListener('mousedown', onDocDown, true);
    document.addEventListener('keydown', onDocKey, true);
    input.focus();
    input.select();
  }

  // -------------------------------------------------------------- observer

  let scheduled = false;
  function scheduleApply() {
    if (scheduled || applying) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      applyAll();
    });
  }

  const observer = new MutationObserver((muts) => {
    if (applying) return;
    for (const mut of muts) {
      if (mut.target && mut.target.closest && mut.target.closest('.str-editor')) continue;
      scheduleApply();
      return;
    }
  });

  // ----------------------------------------------------------------- boot

  loadAll().then(() => {
    // Remove any badges left over from a previous version of this extension
    document.querySelectorAll('.str-badge').forEach((b) => b.remove());
    applyAll();
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true
    });
    // SPA navigation
    let lastPath = location.pathname;
    setInterval(() => {
      if (location.pathname !== lastPath) {
        lastPath = location.pathname;
        scheduleApply();
      }
    }, 500);
  });
})();
