const KEY_PREFIX = 'rename:';
const MUTE_PREFIX = 'mute:';
const SETTING_ACCOUNT = 'setting:gmailAccount';
const storage = chrome.storage.sync || chrome.storage.local;

function load() {
  storage.get(null, (items) => {
    const list = document.getElementById('list');
    list.innerHTML = '';
    const entries = Object.entries(items || {})
      .filter(([k, v]) => k.startsWith(KEY_PREFIX) && v && v.name)
      .sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));

    if (!entries.length) {
      list.innerHTML = '<div class="empty">No renamed threads yet.</div>';
      return;
    }

    for (const [key, rec] of entries) {
      const div = document.createElement('div');
      div.className = 'item';

      const name = document.createElement('div');
      name.className = 'name';
      name.textContent = rec.name;

      const orig = document.createElement('div');
      orig.className = 'orig';
      orig.textContent = 'Actual: ' + (rec.original || 'unknown');

      const actions = document.createElement('div');
      actions.className = 'actions';

      const editBtn = document.createElement('button');
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', () => {
        const input = document.createElement('input');
        input.className = 'edit';
        input.value = rec.name;
        name.replaceWith(input);
        input.focus();
        input.select();
        const commit = () => {
          const v = input.value.trim();
          if (v) storage.set({ [key]: { ...rec, name: v, ts: Date.now() } }, load);
          else load();
        };
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') load();
        });
        input.addEventListener('blur', commit);
      });

      const removeBtn = document.createElement('button');
      removeBtn.className = 'remove';
      removeBtn.textContent = 'Restore original';
      removeBtn.addEventListener('click', () => storage.remove(key, load));

      actions.append(editBtn, removeBtn);
      div.append(name, orig, actions);
      list.appendChild(div);
    }
  });
}

document.getElementById('exportBtn').addEventListener('click', () => {
  storage.get(null, (items) => {
    const data = {};
    for (const [k, v] of Object.entries(items || {})) {
      if (k.startsWith(KEY_PREFIX)) data[k] = v;
    }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const d = new Date().toISOString().slice(0, 10);
    a.download = 'slashy-renames-' + d + '.json';
    a.click();
    URL.revokeObjectURL(a.href);
  });
});

document.getElementById('importBtn').addEventListener('click', () => {
  document.getElementById('importFile').click();
});

document.getElementById('importFile').addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      const valid = {};
      for (const [k, v] of Object.entries(data || {})) {
        if (k.startsWith(KEY_PREFIX) && v && typeof v.name === 'string') valid[k] = v;
      }
      if (Object.keys(valid).length) storage.set(valid, load);
    } catch (err) {
      // invalid file; ignore
    }
    e.target.value = '';
  };
  reader.readAsText(file);
});

document.getElementById('clearAll').addEventListener('click', () => {
  storage.get(null, (items) => {
    const keys = Object.keys(items || {}).filter((k) => k.startsWith(KEY_PREFIX));
    if (keys.length) storage.remove(keys, load);
  });
});

function loadMuted() {
  storage.get(null, (items) => {
    const box = document.getElementById('muted');
    box.innerHTML = '';
    const entries = Object.entries(items || {})
      .filter(([k, v]) => k.startsWith(MUTE_PREFIX) && v)
      .sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));
    if (!entries.length) {
      box.innerHTML = '<div class="small-empty">Nothing muted from Slashy yet.</div>';
      return;
    }
    for (const [key, rec] of entries) {
      const threadId = key.slice(MUTE_PREFIX.length);
      const div = document.createElement('div');
      div.className = 'item';
      const name = document.createElement('div');
      name.className = 'name';
      name.textContent = rec.subject || threadId;
      const meta = document.createElement('div');
      meta.className = 'orig';
      meta.textContent = 'Muted ' + new Date(rec.ts || Date.now()).toLocaleDateString() +
        (rec.account ? ' · account ' + rec.account : '');
      const actions = document.createElement('div');
      actions.className = 'actions';
      const unmute = document.createElement('button');
      unmute.textContent = 'Unmute in Gmail';
      unmute.addEventListener('click', () => {
        unmute.disabled = true;
        unmute.textContent = 'Unmuting…';
        chrome.runtime.sendMessage(
          { type: 'STR_GMAIL_MUTE', threadId, account: rec.account || '', action: 'unmute' },
          (res) => {
            if (res && res.ok) storage.remove(key, loadMuted);
            else { unmute.disabled = false; unmute.textContent = 'Failed, retry'; unmute.title = (res && res.error) || ''; }
          }
        );
      });
      const forget = document.createElement('button');
      forget.className = 'remove';
      forget.textContent = 'Hide from list';
      forget.title = 'Removes it here only; stays muted in Gmail';
      forget.addEventListener('click', () => storage.remove(key, loadMuted));
      actions.append(unmute, forget);
      div.append(name, meta, actions);
      box.appendChild(div);
    }
  });
}

const acctInput = document.getElementById('acct');
storage.get(SETTING_ACCOUNT, (items) => { acctInput.value = (items && items[SETTING_ACCOUNT]) || ''; });
acctInput.addEventListener('change', () => {
  const v = acctInput.value.trim();
  if (v) storage.set({ [SETTING_ACCOUNT]: v });
  else storage.remove(SETTING_ACCOUNT);
});

load();
loadMuted();
