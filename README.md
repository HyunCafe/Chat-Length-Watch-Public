<p align="center"><img src="Extension/icons/icon128.png" width="68" height="68" alt=""></p>
<h1 align="center">Chat Length Watch</h1>
<p align="center"><strong>Know when to pause a long ChatGPT session and capture what worked.</strong></p>
<p align="center"><strong>Public source and offline demo · v0.5.89</strong></p>
<p align="center"><a href="#try-the-demo">Try the demo</a> &nbsp; · &nbsp; <a href="#feature-tour">Feature tour</a> &nbsp; · &nbsp; <a href="#prompt-shortcuts">Public shortcuts</a> &nbsp; · &nbsp; <a href="#verification">Verification</a></p>

**Private development preview · v0.5.91**

The screenshots show a newer private build with synthetic data. The download includes the [v0.5.89 panel](docs/images/timeline.png) and [offline demo](demo.html). The new interface, weekly reset tracker and Drive sync are private.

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

**Private development v0.5.91 · Synthetic examples**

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

### Save the questions worth asking again

I saved the handoff instructions as `/checkpoint` in this example. The Library keeps the command, prompt and tags together. The counter records insertions, including drafts that never get sent. In this build, <kbd>Ctrl</kbd> + <kbd>S</kbd> saves edits across the Library and Groups.

[![Private development v0.5.91 · Synthetic data. The Library shows /checkpoint, a fictional map debugging prompt with tags, a description and 26 uses.](docs/images/v0.5.91/library.webp)](docs/images/v0.5.91/library.webp)

<details>
<summary><strong>Organize the same nine shortcuts by task</strong></summary>

The **Groups** view keeps the prompt text out of the way. Star a frequent command, move it to a different group or reorder it within its column.

[![Private development v0.5.91 · Synthetic data. Nine shortcuts arranged in Handoffs, Debugging and Documentation, with favorites and ordering controls.](docs/images/v0.5.91/groups.webp)](docs/images/v0.5.91/groups.webp)

</details>

### Find the prompt without remembering its name

The tag `testing` finds three useful commands. Choose `/checkpoint` to prepare the handoff or `/repro` to isolate the failure first.

[![Private development v0.5.91 · Synthetic data. Searching for testing finds /checkpoint, /repro and /edge. The first command is highlighted for insertion.](docs/images/v0.5.91/picker.webp)](docs/images/v0.5.91/picker.webp)

### After the handoff

<details>
<summary><strong>Read the totals across chats</strong></summary>

**Estimates** adds the highest saved reading for each conversation. The totals describe observed text and turns. They cannot establish billable usage, remaining context or a daily allowance.

[![Private development v0.5.91 · Synthetic data. Estimates shows 12 saved conversations, about 284,600 visible tokens and 716 user turns.](docs/images/v0.5.91/estimates.webp)](docs/images/v0.5.91/estimates.webp)

</details>

<details>
<summary><strong>Review handoff outcomes</strong></summary>

**Research** is off by default. If you opt in, you can label how a chat ended and compare that outcome with the earlier warning.

[![Private development v0.5.91 · Synthetic data. Handoff research shows local recording switched off and controls to review cases and outcomes.](docs/images/v0.5.91/research.webp)](docs/images/v0.5.91/research.webp)

</details>

<details>
<summary><strong>Back up readings and shortcuts</strong></summary>

The tracking export includes readings and prompt text. The shortcut export preserves groups, tags, favorites and counts. Keep both unencrypted files private. The optional Drive connection shown here belongs to the private build.

[![Private development v0.5.91 · Synthetic data. Backups offers separate exports for the shortcut library and tracking data. Private Drive sync is optional.](docs/images/v0.5.91/backups.webp)](docs/images/v0.5.91/backups.webp)

</details>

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

These checks cover **public v0.5.89**. The v0.5.91 images above illustrate the newer design with simulated browser data.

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
