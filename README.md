<p align="center"><img src="Extension/icons/icon128.png" width="68" height="68" alt=""></p>
<h1 align="center">Chat Length Watch</h1>
<p align="center"><strong>Know when to pause a long ChatGPT session and capture what worked.</strong></p>
<p align="center"><strong>Offline demo</strong> &nbsp; · &nbsp; v0.5.89 &nbsp; · &nbsp; Sample data &nbsp; · &nbsp; Planning estimates</p>
<p align="center"><a href="#try-the-demo">Try the demo</a> &nbsp; · &nbsp; <a href="#research-in-progress">Research</a> &nbsp; · &nbsp; <a href="#prompt-shortcuts">Shortcuts</a> &nbsp; · &nbsp; <a href="#verification">Verification</a></p>

## Why I built it

When I debug something in a long chat, the most useful part is rarely the last reply. The original constraint might be near the top, a failed approach halfway down, and the test that finally passed at the bottom. Starting over meant piecing all of that back together.

My first version, **Chat Handoff Meter**, reminded me to pause and write a summary. But debugging often means dozens of short exchanges. That's why Chat Length Watch tracks turns alongside text.

![The same chat at 132 and 163 user turns. The solid panel says Consider handoff at 73 percent. The transparent panel says Prepare handoff at 91 percent.](docs/images/timeline.png)

*Extension panels captured offline with generated messages. After 31 new turns, the text estimate is only 65% of the plan. The turn count has already crossed 90%.*

## Try the demo

Extract the source ZIP and open [demo.html](demo.html) in a browser. No installation, sign-in or API key is needed. The demo uses the [extension's estimator](Extension/core.js) with fictional messages. Everything resets when you reload.

| Try this | Estimated tokens | User turns | Reminder |
| --- | ---: | ---: | --- |
| Open the sample chat | 52,800 · 53% | 132 · 73% | Consider handoff |
| **Show last 8 again** | 52,800 · 53% | 132 · 73% | Consider handoff |
| **Add 31 turns** | 65,200 · 65% | 163 · 91% | Prepare handoff |
| Change the budget to **200 turns** | 65,200 · 65% | 163 · 82% | Consider handoff |

The second row was the hard part. ChatGPT can remove older messages from the page and show them again later. Counting only what's visible would lose 124 turns. Adding every message again would count eight twice. When stable message IDs are available, the extension stores fingerprints of those IDs to recognize what it already counted.

The higher percentage drives the reminder. At **70%** I gather the details. At **90%** I use **Copy handoff prompt** in ChatGPT and check the resulting summary against my files. Moving the budget changes the warning without changing the conversation.

**The meter can't see how much context the model retains.** Messages that never loaded may be missing. Edits and alternate replies can inflate a reading.

## Research in progress

When Chat and Work moved into one picker, I lost a signal the earlier version relied on. A model name alone can't identify the old session type. New observations leave it unknown. Older conversations keep their existing budgets.

I'm testing a practical question. **Would reply timing have given me a useful warning earlier, or just more false alarms?** A long wait can include tool use. I keep timing separate from the two bars while I compare warnings with the points where I needed a handoff. [How I'm evaluating the estimates](docs/ENGINEERING.md)

### Why keep it local?

I wouldn't want to give a browser extension an API key or send unfinished work to another service just to get a reminder. Local processing means there's no extra account to set up, no API key to leak and no external API call carrying your chat elsewhere.

Optional research is off by default. The extension saves readings and shortcuts in your browser profile. The site can see a draft as soon as it's inserted. Backups are unencrypted. [Data and permissions](docs/PRIVACY.md) · [Inspect the manifest](Extension/manifest.json) · [Network and permission checks](Extension/tests/security.test.cjs)

## Prompt shortcuts

I kept writing variations of the same instructions. Saving them helped until I had to remember what I called each one. I kept the alphabetical editor and added editable groups, favorites and an in-chat picker.

![Nine sample prompts grouped by topic with use counts, favorites and reorder controls.](docs/images/groups.png)

*Offline capture with sample prompts and counts. A fresh install starts with one editable shortcut, `/resume`.*

In ChatGPT or Gemini, type `//` and press <kbd>Tab</kbd> to browse. <kbd>Enter</kbd> inserts a draft. You decide when to send it. One successful insertion counts once, even if you discard the draft.

[See the picker, transparent mode, browser setup and how to undo a trial](docs/TRYING.md)

## Verification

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
