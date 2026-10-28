# Slashy+

A Chrome extension that adds extra features to Slashy. It lets you rename email thread titles in [Slashy](https://www.slashy.com) with your own display names. Renamed titles are visually marked so it is always obvious the text is your label, not the real subject line of the thread.

## What it looks like

A renamed thread shows an amber "✎ renamed" badge, and the title itself is amber, italic, and dotted-underlined. Hovering the row shows a tooltip with the actual subject. Everything else in Slashy is untouched.

## Install

1. Open Chrome and go to `chrome://extensions`
2. Turn on **Developer mode** (toggle in the top right)
3. Click **Load unpacked**
4. Select this folder
5. Reload your Slashy tab

## Use

- Hover over any thread row in the Slashy list and click the small **✎** button that appears next to the title
- Type a new display name and press Enter (or click Save)
- **Restore original** in the same popover removes the rename
- Click the extension icon in the toolbar to see, edit, or remove all your renames in one place

## Mute (v1.3)

- Hover a thread and click the speaker icon (next to ✎), in the list or in the thread view heading
- The extension opens that thread in a minimized Gmail window, uses Gmail's own **More > Mute**, confirms it, and closes the window. Nothing shows up in your tab bar. Future replies skip your inbox exactly like a Gmail mute
- Muted rows are dimmed in Slashy with the speaker icon always visible; click it again to **unmute**
- The popup lists everything you've muted from Slashy, with **Unmute in Gmail**
- If anything fails (signed out, wrong account, Gmail redesign), the Gmail window is brought to the front so you can finish by hand
- Why not an API call: Gmail's public API has no mute endpoint, and the IMAP `\Muted` label only half-applies, so driving Gmail's own Mute is the only way to get real mute behavior
- Account: taken from Slashy's thread link when it contains an email or account number; otherwise the popup's **Gmail account for muting** setting is used (default `0`, the first signed-in Google account)

## How it works

- Renames are keyed to Slashy's `data-thread-id` (the Gmail thread ID), so they survive re-sorting, scrolling, view changes, and reloads
- Renames are display-only: nothing is ever changed on the actual email or sent to anyone
- Renames are saved in `chrome.storage.sync`, so they follow your Chrome profile across machines
- When you open a renamed thread, the extension also swaps the subject heading in the thread view and marks it the same way

## Notes

- If Slashy ships a redesign that changes its DOM structure, the title targeting may need a small update in `content.js` (`findSubjectSpan`)
