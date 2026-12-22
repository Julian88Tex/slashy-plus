// Slashy+: content script for Slashy (slashy.com)
//
// 1. Rename: hover a thread title and click ✎ to give it your own label.
//    Renamed titles are clearly marked so you always know they are your
//    labels and not the real subject. Labels are stored only in this browser.
//
// Nothing here talks to any server. Data stays in chrome.storage.local.

(() => {
  'use strict';

  const TITLE_PREFIX = 'title:';
  const storage = chrome.storage.local;

  // Clean look: hides Slashy's message previews and follow-up badges and keeps
  // renamed titles plain. On by default; switch it in the Slashy+ popup.
  const CLEAN_KEY = 'setting:cleanLook';
  function setClean(v) { document.documentElement.classList.toggle('str-clean', v !== false); }
  setClean(true);
  storage.get(CLEAN_KEY, (r) => setClean(r && r[CLEAN_KEY]));
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ch[CLEAN_KEY]) setClean(ch[CLEAN_KEY].newValue);
  });
  // Hides the email text preview Slashy pops up when you hover a thread.
  // On by default; switch it in the Slashy+ popup.
  const PREVIEW_KEY = 'setting:hidePreview';
  function setHidePreview(v) { document.documentElement.classList.toggle('str-no-preview', v !== false); }
  setHidePreview(true);
  storage.get(PREVIEW_KEY, (r) => setHidePreview(r && r[PREVIEW_KEY]));
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ch[PREVIEW_KEY]) setHidePreview(ch[PREVIEW_KEY].newValue);
  });
  // Mark the Starred tab, so clean look can hide the now redundant stars.
  function markTab() {
    document.documentElement.classList.toggle('str-starred-tab', location.pathname.startsWith('/starred'));
  }
  markTab();
  setInterval(markTab, 400);

  const titles = {}; // threadId -> { title, original, ts }

  // ---------------------------------------------------------------- helpers

  const THREAD_PATH = /^\/t\/([^/]+)\/([^/?#]+)/;

  function parseThreadPath(path) {
    if (!path) return null;
    let p = path;
    try { p = new URL(path, location.origin).pathname; } catch (e) { /* keep as is */ }
    const m = p.match(THREAD_PATH);
    if (!m) return null;
    let account = '';
    try { account = decodeURIComponent(m[1]); } catch (e) { account = m[1]; }
    return { account, threadId: m[2] };
  }

  function currentThread() {
    return parseThreadPath(location.pathname);
  }

  function stopAll(e) {
    e.preventDefault();
    e.stopPropagation();
  }

  // The text node a title lives in (we change its value in place so the
  // page's own code keeps working on the same node).
  function textNodeOf(el) {
    for (const n of el.childNodes) {
      if (n.nodeType === Node.TEXT_NODE && n.nodeValue.trim()) return n;
    }
    for (const n of el.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) return n;
    }
    return null;
  }

  // ---------------------------------------------------------- finding titles

  // List rows: <div data-thread-id> ... <a href="/t/{account}/{id}"> ...
  //   <div class="... items-baseline ..."><span>Subject</span><span>Snippet</span>
  function titleSpanForRow(row) {
    const link = row.querySelector('a[href*="/t/"]');
    if (!link) return null;
    // The subject span, not the sender name. Slashy marks the subject with
    // pointer-events-none and puts it in the flex-1 column next to the snippet;
    // the sender span comes first in the row and has neither.
    for (const s of link.querySelectorAll('span')) {
      const c = typeof s.className === 'string' ? s.className : '';
      if (c.includes('text-ellipsis') && c.includes('pointer-events-none') &&
          c.includes('text-[var(--text-primary)]')) return s;
    }
    return (
      link.querySelector('.flex-1.min-w-0 > span:first-child') ||
      link.querySelector('.flex-1.min-w-0 span')
    );
  }

  function threadIdForRow(row) {
    if (row.dataset.threadId) return row.dataset.threadId;
    const link = row.querySelector('a[href*="/t/"]');
    const t = link && parseThreadPath(link.getAttribute('href'));
    return t ? t.threadId : '';
  }

  // ------------------------------------------------------------- renaming

  // Show either the user's label or the real subject in `el`, keeping track
  // of the real subject in data-str-original.
  function applyTitle(el, threadId) {
    if (el.classList.contains('str-editing')) return;
    const node = textNodeOf(el);
    if (!node) return;
    const current = node.nodeValue;

    // If the page changed the text (new subject, recycled row), that is the
    // new original.
    if (el.dataset.strShown !== current || el.dataset.strThreadId !== threadId) {
      el.dataset.strOriginal = current;
    }
    el.dataset.strThreadId = threadId;
    const original = el.dataset.strOriginal;
    const rec = titles[threadId];

    if (rec && rec.title) {
      // Keep the saved real subject correct (older versions saved sender names).
      if (original && original !== rec.title && rec.original !== original) {
        rec.original = original;
        storage.set({ [TITLE_PREFIX + threadId]: rec });
      }
      if (node.nodeValue !== rec.title) node.nodeValue = rec.title;
      el.dataset.strShown = rec.title;
      el.classList.add('str-renamed');
      el.title = 'Your label (Slashy+). Real subject: ' + original;
    } else {
      if (el.classList.contains('str-renamed')) {
        if (node.nodeValue !== original) node.nodeValue = original;
        el.classList.remove('str-renamed');
        el.removeAttribute('title');
      }
      el.dataset.strShown = node.nodeValue;
    }
  }

  function saveTitle(threadId, title, original) {
    const clean = (title || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!clean || clean === original) {
      delete titles[threadId];
      storage.remove(TITLE_PREFIX + threadId);
    } else {
      const rec = { title: clean, original: original || '', ts: Date.now() };
      titles[threadId] = rec;
      storage.set({ [TITLE_PREFIX + threadId]: rec });
    }
    applyAll();
  }

  function startEdit(el, threadId) {
    if (el.classList.contains('str-editing')) return;
    const original = el.dataset.strOriginal || '';
    const rec = titles[threadId];
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'str-edit-input';
    input.value = rec ? rec.title : original;
    input.placeholder = 'Your label (empty = real subject)';
    input.spellcheck = false;
    el.classList.add('str-editing');
    el.insertAdjacentElement('afterend', input);

    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      const value = input.value;
      input.remove();
      el.classList.remove('str-editing');
      if (save) saveTitle(threadId, value, original);
      else applyAll();
    };

    ['mousedown', 'mouseup', 'pointerdown', 'pointerup'].forEach((t) =>
      input.addEventListener(t, (e) => e.stopPropagation())
    );
    input.addEventListener('click', stopAll);
    input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // keep Slashy's shortcuts out of the way
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('keyup', (e) => e.stopPropagation());
    input.addEventListener('keypress', (e) => e.stopPropagation());
    input.addEventListener('blur', () => finish(true));
    input.focus();
    input.select();
  }

  function makeEditButton(getEl, getThreadId) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'str-edit-btn';
    btn.appendChild(pencilIcon());
    btn.title = 'Rename this thread (Slashy+)';
    btn.setAttribute('aria-label', 'Rename this thread');
    btn.addEventListener('mousedown', stopAll);
    btn.addEventListener('click', (e) => {
      stopAll(e);
      const el = getEl();
      const id = getThreadId();
      if (el && id) startEdit(el, id);
    });
    return btn;
  }

  // ----------------------------------------------------------------- icons

  const SVG_NS = 'http://www.w3.org/2000/svg';

  // All Slashy+ icons share one style: 24px grid, 2px outline, round ends.
  function outlineIcon(parts) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('str-icon');
    for (const [tag, attrs] of parts) {
      const el = document.createElementNS(SVG_NS, tag);
      for (const k in attrs) el.setAttribute(k, attrs[k]);
      svg.appendChild(el);
    }
    return svg;
  }
  function pencilIcon() {
    return outlineIcon([
      ['path', { d: 'M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z' }],
      ['path', { d: 'm15 5 4 4' }]
    ]);
  }

  // ------------------------------------------------------- list and header

  function ensureRow(row) {
    const threadId = threadIdForRow(row);
    const span = titleSpanForRow(row);
    if (!threadId || !span || !span.parentElement) return;
    applyTitle(span, threadId);
    const parent = span.parentElement;

    let edit = parent.querySelector(':scope > .str-edit-btn');
    if (!edit) {
      edit = makeEditButton(() => titleSpanForRow(row), () => threadIdForRow(row));
      span.insertAdjacentElement('afterend', edit);
    }
  }

  function ensureHeader() {
    const t = currentThread();
    if (!t) return;
    const h = document.querySelector('h1');
    if (!h) return;
    applyTitle(h, t.threadId);

    if (!h.querySelector(':scope > .str-edit-btn')) {
      h.appendChild(makeEditButton(() => document.querySelector('h1'), () => {
        const c = currentThread();
        return c ? c.threadId : '';
      }));
    }
  }

  // ------------------------------------------------------------- main loop

  function applyAll() {
    document.querySelectorAll('[data-thread-id]').forEach(ensureRow);
    ensureHeader();
  }

  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      try { applyAll(); } catch (e) { /* never break Slashy */ }
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    for (const key in changes) {
      const v = changes[key].newValue;
      if (key.startsWith(TITLE_PREFIX)) {
        const id = key.slice(TITLE_PREFIX.length);
        if (v) titles[id] = v; else delete titles[id];
      }
    }
    schedule();
  });

  // One-time carry-over: older Slashy+ builds (1.3.x) kept renames in
  // chrome.storage.sync as rename:<id> = { name, original, ts }. Copy any of
  // those into this build's title:<id> records so no label is lost.
  function migrateOldRenames(done) {
    const sync = chrome.storage.sync;
    if (!sync) return done();
    sync.get(null, (old) => {
      const keys = Object.keys(old || {}).filter((k) => k.startsWith('rename:'));
      if (!keys.length) return done();
      storage.get(null, (cur) => {
        const add = {};
        for (const k of keys) {
          const v = old[k];
          const id = k.slice('rename:'.length);
          if (v && v.name && !(cur && cur[TITLE_PREFIX + id])) {
            add[TITLE_PREFIX + id] = { title: v.name, original: v.original || '', ts: v.ts || Date.now() };
          }
        }
        if (Object.keys(add).length) storage.set(add, done); else done();
      });
    });
  }

  migrateOldRenames(() => storage.get(null, (all) => {
    for (const key in all || {}) {
      if (key.startsWith(TITLE_PREFIX)) titles[key.slice(TITLE_PREFIX.length)] = all[key];
    }
    applyAll();
    new MutationObserver(schedule).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }));
})();
