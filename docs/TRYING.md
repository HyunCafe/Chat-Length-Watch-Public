# Trying the browser extension

[Back to the demo](../README.md) · [Data and permissions](PRIVACY.md)

This guide covers the **v0.5.89 public source and demo**. The [v0.5.97 screenshot tour](../README.md#save-a-shortcut-where-it-belongs) shows the private build.

These are optional instructions for evaluating the unpacked source. The offline demo needs no extension permissions. The steps below require access to the chat site. This exact source snapshot still needs a fresh-profile check on the live sites.

## Install

1. Start in a separate test profile. Extract the source ZIP into a permanent folder or clone the repository.
2. Open `brave://extensions` or `chrome://extensions` and enable **Developer mode**.
3. Choose **Load unpacked** and select the `Extension` folder containing `manifest.json`.
4. Review access to ChatGPT and Gemini, local storage and `unlimitedStorage`. Refresh open chat tabs. Open a ChatGPT conversation to see the meter. Click the extension icon to manage shortcuts.

This is an unpacked extension. **ChatGPT** supports the meter, handoffs and shortcuts. **Gemini** support is experimental and limited to shortcuts.

### Check a fresh installation

With an empty composer, type `/resume` on its own and press Tab. Expect a draft that starts with “Resume from the last verified execution state.” Discard it. Now type `Notes /resume` and press Tab. The existing words must remain in place. Check for one use in **All shortcuts**.

### Undo the trial

Delete the sample shortcut and choose **Save changes** to remove its counts. If you loaded the extension solely for this trial, open the browser's Extensions page, choose **Remove** and refresh both sites. Save any backups you want first. Delete downloaded files separately. Leave any existing installation and its folder alone.

## Keeping your settings

The browser profile holds readings and saved prompts. The extension uses visible messages for estimation and saves no conversation transcripts. **The site can see a draft as soon as you insert it.**

When moving profiles, export **both** backups. Restore **Tracking** first for readings, settings and prompt text, then **Shortcut backup** for your groups, favorites, tags and usage. Keep both files private. They are unencrypted.

[Data and permissions](PRIVACY.md) · [Inspect the manifest](../Extension/manifest.json) · [See the network and permission checks](../Extension/tests/security.test.cjs)

## Reading the meter

The half-filled circle beside **Details** toggles the compact background. **Details** opens a solid reading surface. **Settings → Planning budget** shows the active thresholds. **Saved** identifies a previous reading. **Partial history** means earlier messages may be missing. Edits and alternate replies can inflate totals.

When you want to switch chats, choose **Details → Copy handoff prompt**. Paste it in the current chat, review it and send it. Check the summary against your files and last test result. Save it somewhere you can reopen, then mark **Handoff readiness → Checkpoint verified**. This records a turn locally. Bring the summary and any files you need to the next chat yourself.

## How to use shortcuts

1. Open **Shortcuts** from the extension icon. Add `/quiz` with the prompt “Ask one question at a time.”
2. Open **Groups**. Clear search and choose **Manual order**. Drag the card into **Studying & Learning** if it's elsewhere. Star it and choose **Save changes**. You can rename any column or add one with **+ Group**.
3. In an empty ChatGPT or Gemini draft, type `//` and press <kbd>Tab</kbd>. Pick the group, use the arrow keys and press <kbd>Enter</kbd> to insert the draft.

<p align="center"><img src="images/picker.png" width="540" alt="The picker filtered to Studying and Learning. The highlighted quiz shortcut previews the line Ask one question at a time."></p>

Already know the command? Type `/quiz` or a unique prefix on its own and press <kbd>Tab</kbd>. You can also open the picker with <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>P</kbd> in an empty draft. **You choose when to send.**

**What counts as a use?** Insert `/quiz` once on each site and you'll see two lifetime uses, even if you discard both drafts. Sending adds nothing. **All shortcuts** also shows the last 7 and 30 days, first and last use, site totals and estimated characters saved. Renaming keeps the count.
