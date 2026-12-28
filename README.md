<p align="center"><img src="Extension/icons/icon128.png" width="68" height="68" alt=""></p>
<h1 align="center">Chat Length Watch</h1>
<p align="center"><strong>Know when to pause a long ChatGPT session and capture what worked.</strong></p>
<p align="center"><strong>Public source and offline demo · v0.5.89</strong></p>
<p align="center"><a href="#try-the-demo">Try the demo</a> &nbsp; · &nbsp; <a href="#feature-tour">Feature tour</a> &nbsp; · &nbsp; <a href="#insights">Insights preview</a> &nbsp; · &nbsp; <a href="#prompt-shortcuts">Public shortcuts</a> &nbsp; · &nbsp; <a href="#verification">Verification</a></p>

**[New in the v0.5.97 tour](#save-a-shortcut-where-it-belongs)** · Save a prompt in its group, find it from chat and check [how often you use it](#insights).

The [public panel](docs/images/timeline.png), source and [offline demo](demo.html) remain at **v0.5.89**. The product tour shows the newer private build with fictional data. Weekly usage, Insights, encrypted backups and Drive sync are outside the public download.

[![Private development v0.5.91 · Synthetic data. At 132 user turns the solid panel suggests a handoff. At 163 turns the transparent panel says Prepare handoff.](docs/images/v0.5.91/warnings.webp)](docs/images/v0.5.91/warnings.webp)

*The same debugging session, 31 turns later. Text has reached just 65% of the plan, but 163 of 180 turns is already 91%. The higher percentage triggers the reminder.*

## Why I built it

When I debug something in a long chat, the most useful part is rarely the last reply. The original constraint might be near the top, a failed approach halfway down, and the test that finally passed at the bottom. Starting over meant piecing all of that back together.

My first version, **Chat Handoff Meter**, reminded me to pause and write a summary. But debugging often means dozens of short exchanges. That's why Chat Length Watch tracks turns alongside text.

## Try the demo

Choose **Code → Download ZIP** and extract it. Open [demo.html](demo.html) from the extracted folder in your browser. No installation, sign-in or API key is needed. The demo uses the [extension's estimator](Extension/core.js) with fictional messages. Reload to reset the example.

| Try this | Estimated tokens | User turns | Reminder |
| --- | ---: | ---: | --- |
| Open the sample chat | 52,800 · 53% | 132 · 73% | Consider handoff |
| **Show last 8 again** | 52,800 · 53% | 132 · 73% | Consider handoff |
| **Add 31 turns** | 65,200 · 65% | 163 · 91% | Prepare handoff |
| Change the budget to **200 turns** | 65,200 · 65% | 163 · 82% | Consider handoff |

The second row was the hard part. ChatGPT can remove older messages from the page and show them again later. Counting only what's visible would lose 124 turns. Adding every message again would count eight twice. When stable message IDs are available, the extension stores fingerprints of those IDs to recognize what it already counted.

The higher percentage drives the reminder. At **70%** I gather the details. At **90%** I use **Copy handoff prompt** in ChatGPT and check the resulting summary against my files. Moving the budget changes the warning without changing the conversation.

**The meter can't see how much context the model retains.** Messages that never loaded may be missing. Edits and alternate replies can inflate a reading.

## Feature tour

**Private build · [v0.5.97 shortcuts](#save-a-shortcut-where-it-belongs) and [Insights](#insights)** · Earlier panel examples are from v0.5.91.

Imagine debugging a map filter that still fails when two filters overlap. The next chat needs the failing example, the last passing test and a place to start. Select any image to see it full size.

<details>
<summary><strong>Why does CLW show 163 turns when only 16 messages are loaded?</strong></summary>

Only the last eight exchanges are on the page. CLW remembers earlier readings, so the total stays at 163 user turns. **Partial history** explains what may still be missing. **Auto** shows which model and effort the page exposes.

[![Private development v0.5.91 · Synthetic data. The history view shows 16 loaded messages out of 163 observed turns. Auto identifies the model and effort from the visible picker.](docs/images/v0.5.91/signals.webp)](docs/images/v0.5.91/signals.webp)

</details>

<details>
<summary><strong>Set the warnings and verify a handoff</strong></summary>

Adjust the thresholds in **Settings**. At **Prepare**, use **Copy prompt** to request a summary. Check it against the last passing test and save it somewhere you can reopen. **Checkpoint verified** records the turn and time. You keep the summary.

[![Private development v0.5.91 · Synthetic data. Handoff readiness offers a continuity check and a verified checkpoint. Settings shows the 70% and 90% thresholds.](docs/images/v0.5.91/handoff.webp)](docs/images/v0.5.91/handoff.webp)

</details>

### Weekly reset tracker

**Private development preview · v0.5.91**

This chat has used **91% of its turn budget**, yet ChatGPT still shows **63% of the weekly allowance left**. The handoff warning applies to this conversation. The violet bar shows how much weekly usage remains across chats.

[![Private development v0.5.91 · Synthetic data. Compact and expanded views show 63% left, a May 22 reset and two banked resets. The gold May 19 notice is a separate public announcement.](docs/images/v0.5.91/reset-tracker.png)](docs/images/v0.5.91/reset-tracker.png)

**Show details** reveals the source and time of the reading. Here, ChatGPT reports two banked resets and a personal reset on May 22. The gold May 19 link is an optional, unofficial public announcement in Central time. It doesn’t confirm a reset for this account.

### Save a shortcut where it belongs

When a test fails, I often ask for the smallest example that reproduces the bug. I can save that request once and type `/verify` the next time it happens.

1. In **Shortcuts → Groups**, choose **New shortcut** under **Projects & Coding**. The group is already selected.
2. Type `/verify` and the prompt. Add a star if you want it in Favorites.
3. Choose **Save shortcut**. In a chat, type `/verify` and press **Tab** to insert the prompt. Review it before sending.

[![Saving /verify to Projects & Coding. The command, group, prompt, optional details and Save shortcut share one form.](docs/images/v0.5.97/new-shortcut.webp)](docs/images/v0.5.97/new-shortcut.webp)

<details>
<summary><strong>Start from a chat</strong></summary>

Use **New shortcut** on the monitor or in the picker. The editor opens in a separate tab and leaves the draft in place.

<img src="docs/images/v0.5.97/chat.webp" width="360" alt="The compact conversation panel shows 33% of the planning budget used, partial history and links to Shortcuts and New shortcut.">

</details>

<details>
<summary><strong>Browse by task or move a shortcut</strong></summary>

Each group has its own **New shortcut** button. Clear the search and choose **Manual order** to drag a shortcut between groups.

[![Twelve example shortcuts in four columns. Each group has its own New shortcut action.](docs/images/v0.5.97/groups.webp)](docs/images/v0.5.97/groups.webp)

</details>

<details>
<summary><strong>Find a prompt and read its count</strong></summary>

Search for a command, a phrase or a tag. Selecting `/clarify` shows its eight lifetime uses. The count belongs to that command. Four of those uses were in the last seven days.

[![The selected /clarify command has eight lifetime uses, including four in the last seven days. Group and tags appear above Usage.](docs/images/v0.5.97/library.webp)](docs/images/v0.5.97/library.webp)

</details>

### Find the prompt without remembering its name

In this earlier picker example, the tag `testing` finds three useful commands. Choose `/checkpoint` to prepare the handoff or `/repro` to isolate the failure first.

[![Private development v0.5.91 · Synthetic data. Searching for testing finds /checkpoint, /repro and /edge. The first command is highlighted for insertion.](docs/images/v0.5.91/picker.webp)](docs/images/v0.5.91/picker.webp)

### After the handoff

[Explore the newer conversation charts](#how-long-are-the-saved-conversations) or expand the sections below for research and backups.

<details>
<summary><strong>Review handoff outcomes</strong></summary>

Open **Insights → Research** to review handoff outcomes. Recording is off by default. If you opt in, you can label how a chat ended and compare that outcome with the earlier warning.

[![Insights with Research selected. Local recording is off. The page explains which information it would record.](docs/images/v0.5.97/research.webp)](docs/images/v0.5.97/research.webp)

</details>

<details>
<summary><strong>Back up readings and shortcuts</strong></summary>

In v0.5.97, **Data & Sync** shows connection status and **Sync now** alongside backup and restore. One encrypted backup covers a browser profile. Keep the password separate. The [public build](#public-build-and-privacy) still uses unencrypted exports.

</details>

## Insights

**Private v0.5.97 · Synthetic data** · Choose **Shortcut activity**, **Conversation estimates** or **Research**. Each view shows its own actions.

### Which shortcuts get used most?

In this example, `/quiz` accounts for **12 of 50 expansions** over 30 days. Every successful insertion counts once, even if the draft is discarded. Switch to **7 days** to focus on recent activity. The **Lifetime** total keeps the full count.

[![Shortcut activity over 30 days. The most used prompt is /quiz, with 12 of the 50 expansions.](docs/images/v0.5.97/insight.webp)](docs/images/v0.5.97/insight.webp)

<details>
<summary><strong>Compare groups over seven days</strong></summary>

In this earlier v0.5.94 example, choose **Groups** and select **Projects &amp; Coding**. Its three commands account for **27 of 77 expansions** that week. The table keeps the other groups visible for comparison. Select **All shortcuts** to return to the full chart.

[![Projects and Coding selected, with 27 expansions across six active days and a peak of nine on December 23.](docs/images/v0.5.94/group-activity.png)](docs/images/v0.5.94/group-activity.png)

[View the same week in a narrow window](docs/images/v0.5.94/narrow.png)

</details>

### How long are the saved conversations?

Of the 32 sample chats, **18** have fewer than 50,000 estimated visible tokens. A few long chats raise the mean to about 50,800. The median is about 39,000.

[![Conversation estimates for 32 sample chats, grouped by length, session type, model and reasoning effort. Export chat totals is above the chart.](docs/images/v0.5.97/estimates.webp)](docs/images/v0.5.97/estimates.webp)

CLW counts each conversation once using its highest saved readings. **Last seen** identifies a picker observation. Missing labels stay **Unknown**. **Export chat totals** saves a numeric summary without prompts or conversation IDs.

The estimates cover visible text and user turns. They cannot tell you how many tokens you used on a given day or how much context remains. ChatGPT’s [weekly allowance](#weekly-reset-tracker) appears separately in the chat panel.

## Prompt shortcuts

**Available in public v0.5.89.** A fresh install starts with one editable shortcut, `/resume`. Browse the [public groups editor](docs/images/groups.png) and [public picker](docs/images/picker.png) to see the interface included here.

In ChatGPT or Gemini, type `//` and press <kbd>Tab</kbd> to browse. <kbd>Enter</kbd> inserts a draft. You decide when to send it. One successful insertion counts once, even if you discard the draft.

[Browser setup, transparent mode and how to undo a trial](docs/TRYING.md)

## Research in progress

When Chat and Work moved into one picker, I lost a signal the earlier version relied on. A model name alone can't identify the old session type. New observations leave it unknown. Older conversations keep their existing budgets.

I'm testing a practical question. **Would reply timing have given me a useful warning earlier, or just more false alarms?** A long wait can include tool use. I keep timing separate from the two bars while I compare warnings with the points where I needed a handoff. [How I'm evaluating the estimates](docs/ENGINEERING.md)

### Public build and privacy

The public extension saves readings and shortcuts in your browser profile. It needs no API key or separate CLW account. Optional research is off by default. The site can see a draft as soon as it’s inserted. Backups are unencrypted.

[Data and permissions](docs/PRIVACY.md) · [Inspect the manifest](Extension/manifest.json) · [Network and permission checks](Extension/tests/security.test.cjs)

## Verification

These checks cover **public v0.5.89**. The private tour uses synthetic data. The v0.5.97 update and sync passed on four browser installations across three Windows environments. That result applies to the private build only.

I designed the handoff workflow, asked for groups I could rearrange by topic and tested the changes in Brave. I used AI for implementation, regression tests, documentation and the new icon. One bug was easy to miss. Moving the caret immediately after an expansion could leave the draft correct and the count wrong. [What changed in v0.5.89](docs/ENGINEERING.md)

- **Offline demo** runs the estimator and message matching with simulated inputs. Try **Reset** to restore the original reading.
- **Automated checks** passed all 393 tests on Node.js 24, including the 132-turn example, rejected imports and shortcut counts. Browser APIs and site pages are simulated.
- **Browser extension** uses Manifest V3 and targets Brave and Chromium 114+. I tried grouping and expansion on the development build. This separate snapshot still needs a live installation check. Gemini support is experimental and limited to shortcuts.

Run the tests from the repository root.

```sh
cd Extension
node --test
```

[Project history, credits and license status](NOTICE.md) · Independent of OpenAI and Google.
