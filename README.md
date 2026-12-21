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

## How it works

- Renames are keyed to Slashy's `data-thread-id` (the Gmail thread ID), so they survive re-sorting, scrolling, view changes, and reloads
- Renames are display-only: nothing is ever changed on the actual email or sent to anyone
- Renames are saved in `chrome.storage.sync`, so they follow your Chrome profile across machines
- When you open a renamed thread, the extension also swaps the subject heading in the thread view and marks it the same way

## Notes

- If Slashy ships a redesign that changes its DOM structure, the title targeting may need a small update in `content.js` (`findSubjectSpan`)
