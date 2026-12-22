// Slashy+: toolbar popup
'use strict';

const TITLE_PREFIX = 'title:';
const SETTING_CLEAN = 'setting:cleanLook';
const SETTING_PREVIEW = 'setting:hidePreview';
const storage = chrome.storage.local;

const $ = (id) => document.getElementById(id);

let statusTimer;
function status(text) {
  $('status').textContent = text || '';
  clearTimeout(statusTimer);
  if (text) statusTimer = setTimeout(() => { $('status').textContent = ''; }, 2500);
}

function xIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  for (const d of ['M6 6l12 12', 'M18 6L6 18']) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}

function row(name, sub, tip, onClick) {
  const item = document.createElement('div');
  item.className = 'item';
  const text = document.createElement('div');
  text.className = 'text';
  const n = document.createElement('div');
  n.className = 'name';
  n.textContent = name;
  n.title = name;
  text.appendChild(n);
  if (sub && sub !== name) {
    const o = document.createElement('div');
    o.className = 'sub';
    o.textContent = sub;
    o.title = sub;
    text.appendChild(o);
  }
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'x';
  b.title = tip;
  b.setAttribute('aria-label', tip);
  b.appendChild(xIcon());
  b.addEventListener('click', onClick);
  item.append(text, b);
  return item;
}

function empty(text) {
  const d = document.createElement('div');
  d.className = 'empty';
  d.textContent = text;
  return d;
}

function render(all) {
  const renamed = $('renamed');
  renamed.replaceChildren();

  const pick = (prefix) => Object.keys(all)
    .filter((k) => k.startsWith(prefix))
    .map((k) => ({ id: k.slice(prefix.length), ...all[k] }))
    .sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const titles = pick(TITLE_PREFIX);

  if (!titles.length) renamed.appendChild(empty('Nothing renamed yet.'));
  for (const t of titles) {
    renamed.appendChild(row(t.title, t.original, 'Remove label', () => {
      storage.remove(TITLE_PREFIX + t.id);
    }));
  }

  $('clean').checked = all[SETTING_CLEAN] !== false;
  $('hidePreview').checked = all[SETTING_PREVIEW] !== false;
}

function load() {
  storage.get(null, (all) => render(all || {}));
}

$('clean').addEventListener('change', () => {
  storage.set({ [SETTING_CLEAN]: $('clean').checked });
});

$('hidePreview').addEventListener('change', () => {
  storage.set({ [SETTING_PREVIEW]: $('hidePreview').checked });
});

// Export and import your labels, for example to move them to another computer.
$('export').addEventListener('click', () => {
  storage.get(null, (all) => {
    const out = {};
    for (const k in all || {}) if (k.startsWith(TITLE_PREFIX)) out[k] = all[k];
    const blob = new Blob([JSON.stringify({ slashyPlus: 1, labels: out }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'slashy-plus-labels.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status('Exported ' + Object.keys(out).length);
  });
});

$('import').addEventListener('click', () => $('importFile').click());
$('importFile').addEventListener('change', async () => {
  const file = $('importFile').files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const labels = (data && data.labels) || {};
    const clean = {};
    for (const k in labels) {
      const v = labels[k];
      if (!k.startsWith(TITLE_PREFIX) || !/^[A-Za-z0-9_-]{1,64}$/.test(k.slice(TITLE_PREFIX.length))) continue;
      if (!v || typeof v.title !== 'string' || !v.title.trim()) continue;
      clean[k] = {
        title: v.title.slice(0, 300),
        original: typeof v.original === 'string' ? v.original.slice(0, 500) : '',
        ts: Number(v.ts) || Date.now()
      };
    }
    await storage.set(clean);
    status('Imported ' + Object.keys(clean).length);
  } catch (e) {
    status("That isn't a Slashy+ export.");
  }
  $('importFile').value = '';
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') load();
});

load();
