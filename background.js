/* Slashy+: background service worker (v1.3)
 *
 * Gmail has no public API for "Mute", so muting is done by Gmail itself:
 * we open the thread in a minimized Gmail window, gmail.js clicks
 * More > Mute (or Unmute) in Gmail's own toolbar, confirms it took, and
 * the window closes. If anything fails, the window is brought to the front so
 * you can see what happened and finish it by hand.
 */

const SETTING_ACCOUNT = 'setting:gmailAccount';
const TAB_LOAD_TIMEOUT = 30000;
const MUTE_TIMEOUT = 45000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getSetting(key) {
  return new Promise((resolve) => {
    chrome.storage.sync.get(key, (items) => resolve(items ? items[key] : undefined));
  });
}

// Slashy URLs look like /t/<account>/<threadId>. If <account> is an email
// or a Gmail index we use it directly; otherwise fall back to the account
// set in the popup (default: the first signed-in Gmail account, u/0).
async function resolveAccount(account) {
  const a = (account || '').trim();
  if (a.includes('@') || /^\d+$/.test(a)) return a;
  const saved = await getSetting(SETTING_ACCOUNT);
  return (saved && String(saved).trim()) || '0';
}

// Gmail rejects /mail/u/<email>/ with "Temporary Error"; ?authuser=<email>
// picks the right signed-in account and redirects to /mail/u/<n>/.
function gmailThreadUrl(account, threadId) {
  if (/^\d+$/.test(account)) {
    return 'https://mail.google.com/mail/u/' + account + '/#all/' + threadId;
  }
  return 'https://mail.google.com/mail/?authuser=' + encodeURIComponent(account) + '#all/' + threadId;
}

function waitTabComplete(tabId, timeout) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpd);
      reject(new Error('Gmail took too long to load'));
    }, timeout);
    function onUpd(id, info) {
      if (id === tabId && info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpd);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(onUpd);
    chrome.tabs.get(tabId, (t) => {
      if (!chrome.runtime.lastError && t && t.status === 'complete') onUpd(tabId, { status: 'complete' });
    });
  });
}

// The Gmail content script may not be listening yet right after load.
async function sendWithRetry(tabId, msg, timeout) {
  const end = Date.now() + timeout;
  let lastErr = 'No response from Gmail';
  while (Date.now() < end) {
    try {
      const res = await chrome.tabs.sendMessage(tabId, msg);
      if (res) return res;
    } catch (e) {
      lastErr = String((e && e.message) || e);
    }
    await sleep(600);
  }
  return { ok: false, error: lastErr };
}

// Gmail runs in its own minimized window so nothing appears in your tab bar.
// It is only brought forward when something fails and needs a human.
function showWindow(win) {
  if (win) chrome.windows.update(win.id, { state: 'normal', focused: true }).catch(() => {});
}

async function runGmailAction({ threadId, account, action }) {
  const acct = await resolveAccount(account);
  let win;
  try {
    win = await chrome.windows.create({ url: gmailThreadUrl(acct, threadId), state: 'minimized', focused: false });
    const tab = win.tabs[0];
    await waitTabComplete(tab.id, TAB_LOAD_TIMEOUT);
    const res = await sendWithRetry(tab.id, { type: 'STR_DO_MUTE', threadId, action }, MUTE_TIMEOUT);
    if (res && res.ok) {
      chrome.windows.remove(win.id).catch(() => {});
      return { ...res, account: acct };
    }
    showWindow(win);
    return { ok: false, account: acct, error: (res && res.error) || 'Mute did not complete' };
  } catch (e) {
    showWindow(win);
    return { ok: false, account: acct, error: String((e && e.message) || e) };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'STR_GMAIL_MUTE') {
    runGmailAction(msg).then(sendResponse);
    return true; // async response
  }
  return false;
});
