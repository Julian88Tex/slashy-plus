/* Slashy+: content script (v1.5)
 *
 * Renames thread titles in the Slashy email list and thread view, keyed by
 * Gmail thread ID (data-thread-id on list rows / the /t/<acct>/<id> URL).
 *
 * Renamed titles are amber, italic, dotted-underlined, with the ✎ edit
 * button always visible right after the name. Non-renamed titles show the
 * ✎ button on hover. The thread view only ever touches the subject <h1> —
 * never the compose area.
 *
 * v1.5: the Gmail mute button (v1.3) was removed.
 */

(() => {
  'use strict';

  const KEY_PREFIX = 'rename:';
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
    document.querySelectorAll('.str-edit-btn, .str-editor').forEach((el) => el.remove());
    return false;
  }

  /** threadId -> { name, original, ts } */
  let renames = {};
  let applying = false; // guard against reacting to our own DOM writes

  // ---------------------------------------------------------------- storage

  function loadAll() {
    return new Promise((resolve) => {
      storage.get(null, (items) => {
        renames = {};
        for (const [k, v] of Object.entries(items || {})) {
          if (k.startsWith(KEY_PREFIX) && v && v.name) {
            renames[k.slice(KEY_PREFIX.length)] = v;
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
      h.querySelectorAll('.str-edit-btn').forEach((b) => b.remove());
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
  }

  function applyAll() {
    if (!alive()) return;
    applying = true;
    try {
      document.querySelectorAll('[data-thread-id]').forEach(applyRow);
      applyDetailView();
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
