// Slashy+: people per company in the sender column.
// Runs in the page (MAIN world) because the participant list lives in
// Slashy's own page data, not in the visible row. Read-only: it never
// sends anything anywhere. CSS decides whether to show it (clean look).
(() => {
  'use strict';

  const BOT = /^(no-?reply|donotreply|do-not-reply|reminder|notifications?|calendar|mailer-daemon|postmaster)\b/i;
  const CONSUMER = new Set([
    'gmail.com', 'googlemail.com', 'yahoo.com', 'ymail.com', 'hotmail.com', 'outlook.com',
    'live.com', 'msn.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com'
  ]);
  const SECOND_LEVEL = /^(co|com|org|net|gov|ac|edu)$/;

  // Real names for companies whose domain doesn't read like their name.
  const KNOWN = {
    cambiahealth: 'Cambia', extremenetworks: 'Extreme Networks', zoominfo: 'ZoomInfo',
    cloudmasonry: 'Cloud Masonry', vizio: 'VIZIO', regence: 'Regence', brillio: 'Brillio',
    copado: 'Copado', salesforce: 'Salesforce', servicenow: 'ServiceNow', hubspot: 'HubSpot',
    linkedin: 'LinkedIn', paypal: 'PayPal', youtube: 'YouTube', github: 'GitHub', gitlab: 'GitLab',
    docusign: 'DocuSign', mulesoft: 'MuleSoft', netsuite: 'NetSuite', workday: 'Workday',
    paloaltonetworks: 'Palo Alto Networks', crowdstrike: 'CrowdStrike', snowflake: 'Snowflake',
    tmobile: 'T-Mobile', att: 'AT&T', ibm: 'IBM', amd: 'AMD', hpe: 'HPE', f5: 'F5',
    unitedhealthgroup: 'UnitedHealth Group', bcbs: 'Blue Cross Blue Shield', kp: 'Kaiser Permanente',
    datadoghq: 'Datadog', google: 'Google', microsoft: 'Microsoft', amazon: 'Amazon'
  };
  // Common words glued onto company names in domains ("extremenetworks").
  const TAIL = ['networks', 'network', 'healthcare', 'health', 'systems', 'solutions', 'technologies',
    'technology', 'software', 'group', 'labs', 'cloud', 'data', 'digital', 'consulting', 'partners',
    'services', 'global', 'bank', 'energy', 'media', 'security', 'analytics', 'capital', 'financial',
    'insurance', 'foods', 'motors', 'pharma', 'therapeutics', 'medical', 'logistics', 'ventures',
    'studios', 'games', 'mobile', 'markets', 'brands', 'industries', 'international', 'resources',
    'masonry', 'works', 'tech', 'hq', 'inc', 'corp'];
  const DROP = new Set(['hq', 'inc', 'corp']);
  const HEAD = ['get', 'try'];
  const DROP_HEAD = new Set(HEAD);
  const cap = (w) => (w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1));

  function splitWords(base) {
    for (const t of TAIL) {
      if (base.length > t.length + 2 && base.endsWith(t)) {
        const rest = splitWords(base.slice(0, -t.length));
        return DROP.has(t) ? rest : rest.concat(t);
      }
    }
    for (const h of HEAD) {
      if (base.length > h.length + 2 && base.startsWith(h)) {
        const rest = splitWords(base.slice(h.length));
        return DROP_HEAD.has(h) ? rest : [h].concat(rest);
      }
    }
    return [base];
  }

  function companyName(domain) {
    const parts = domain.split('.');
    let base = parts.length > 2 && SECOND_LEVEL.test(parts[parts.length - 2])
      ? parts[parts.length - 3]
      : parts[parts.length - 2];
    if (!base) base = domain;
    base = base.toLowerCase();
    if (KNOWN[base]) return KNOWN[base];
    if (base.length <= 3) return base.toUpperCase();
    return base.split('-').filter(Boolean).flatMap(splitWords).map(cap).join(' ');
  }

  function threadsProps(row) {
    const key = Object.keys(row).find((k) => k.startsWith('__reactFiber'));
    let f = key && row[key];
    for (let i = 0; i < 14 && f; i++) {
      const p = f.memoizedProps;
      if (p && Array.isArray(p.threads)) return p;
      f = f.return;
    }
    return null;
  }

  function addrs(v) {
    if (!v) return [];
    return Array.isArray(v) ? v : [v];
  }

  // Returns { text, title } or null when the thread has no outside company.
  function summarize(thread, mine) {
    const people = new Map(); // email -> domain
    for (const m of thread.messages || []) {
      for (const k of ['from', 'to', 'cc']) {
        for (const a of addrs(m[k])) {
          const email = String((a && (a.email || a.address)) || '').toLowerCase().trim();
          const at = email.lastIndexOf('@');
          if (at < 1 || mine.has(email) || BOT.test(email.slice(0, at))) continue;
          people.set(email, email.slice(at + 1));
        }
      }
    }
    const myDomains = new Set([...mine].map((e) => e.split('@')[1]).filter((d) => d && !CONSUMER.has(d)));
    const counts = new Map(); // label -> { n, own }
    for (const domain of people.values()) {
      const label = CONSUMER.has(domain) ? 'Personal' : companyName(domain);
      const own = myDomains.has(domain);
      const c = counts.get(label) || { n: 0, own };
      c.n += 1;
      counts.set(label, c);
    }
    const outside = [...counts.entries()].filter(([l, c]) => !c.own && l !== 'Personal');
    if (!outside.length) return null;
    // Outside companies only, biggest first; your own coworkers go in the tooltip.
    const ordered = [...counts.entries()].sort((a, b) =>
      (a[1].own - b[1].own) || ((a[0] === 'Personal') - (b[0] === 'Personal')) || (b[1].n - a[1].n));
    const fmt = (list) => list.map(([l, c]) => l + ' ' + c.n).join(', ');
    const parts = ordered.filter(([, c]) => !c.own).map(([l, c]) => [l, c.n]);
    return {
      parts,
      key: JSON.stringify(parts),
      title: ordered.map(([l, c]) => l + ': ' + c.n + (c.n === 1 ? ' person' : ' people')).join('\n') + '\n(not counting you)'
    };
  }

  // Show as many companies as fit beside each other; the rest become "+N".
  function fit(el, box) {
    const w = String(box.clientWidth);
    if (el.dataset.w === w) return;
    el.dataset.w = w;
    const cos = [...el.querySelectorAll(':scope > .str-co')];
    const more = el.querySelector(':scope > .str-more');
    if (!cos.length || !more) return;
    el.classList.add('str-measure');
    cos.forEach((c) => { c.hidden = false; });
    more.hidden = false;
    more.textContent = '+' + cos.length;
    const gap = 14;
    const others = [...box.children].filter((c) => c !== el && c.offsetParent !== null);
    const avail = box.clientWidth - others.reduce((a, c) => a + c.offsetWidth + 8, 0);
    const widths = cos.map((c) => c.offsetWidth);
    const moreW = more.offsetWidth;
    el.classList.remove('str-measure');
    let shown = cos.length;
    const total = (k) => widths.slice(0, k).reduce((a, x) => a + x, 0) + gap * (k - 1);
    if (total(shown) > avail) {
      shown = 1;
      while (shown + 1 < cos.length && total(shown + 1) + gap + moreW <= avail) shown++;
    }
    cos.forEach((c, i) => { c.hidden = i >= shown; });
    more.hidden = shown >= cos.length;
    more.textContent = '+' + (cos.length - shown);
  }

  function apply() {
    const rows = document.querySelectorAll('[data-thread-id]');
    if (!rows.length) return;
    const props = threadsProps(rows[0]);
    if (!props) return;
    const mine = new Set((props.userEmailAddresses || []).map((e) => String(e).toLowerCase()));
    const byId = new Map();
    for (const t of props.threads) {
      if (t.thread_id) byId.set(t.thread_id, t);
      for (const m of t.messages || []) if (m.threadId) byId.set(m.threadId, t);
    }
    for (const row of rows) {
      const t = byId.get(row.getAttribute('data-thread-id'));
      const box = row.querySelector('.items-baseline.gap-1\\.5');
      const name = box && box.querySelector(':scope > span:not(.str-people)');
      let el = box && box.querySelector(':scope > .str-people');
      const s = t && name ? summarize(t, mine) : null;
      if (!s) {
        if (el) el.remove();
        row.removeAttribute('data-str-people');
        continue;
      }
      if (!el) {
        el = document.createElement('span');
        name.insertAdjacentElement('afterend', el);
      }
      const cls = name.className + ' str-people';
      if (el.className !== cls) el.className = cls;
      if (el.dataset.key !== s.key) {
        // Each company: name, then a person icon with how many people from there.
        el.replaceChildren();
        for (const [label, n] of s.parts) {
          const co = document.createElement('span');
          co.className = 'str-co';
          const nm = document.createElement('span');
          nm.className = 'str-cname';
          nm.textContent = label;
          co.appendChild(nm);
          const num = document.createElement('span');
          num.className = 'str-n';
          num.textContent = n;
          co.appendChild(num);
          el.appendChild(co);
        }
        const more = document.createElement('span');
        more.className = 'str-more';
        el.appendChild(more);
        el.dataset.w = '';
        el.dataset.key = s.key;
      }
      if (el.hasAttribute('title')) el.removeAttribute('title');
      fit(el, box);
      row.setAttribute('data-str-people', '1');
    }
  }

  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    setTimeout(() => { queued = false; try { apply(); } catch (e) { /* keep Slashy working */ } }, 250);
  };
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(schedule, 2000);
  schedule();
})();
