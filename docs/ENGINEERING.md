# What can a browser extension measure?

[Back to the walkthrough](../README.md) · [Data and permissions](PRIVACY.md)

A page can show me a user message, a reply, and sometimes a timer. It cannot show me which parts of a conversation are still available to the model. I use two repeatable observations to decide when to write a summary, and keep the harder question of prediction separate.

## Reproduce the 132-turn example

From the repository root, use Node.js 24 to run the worked example in isolation.

```sh
cd Extension
node --test --test-name-pattern="README walkthrough" tests/content.test.cjs
```

The [test](../Extension/tests/content.test.cjs) connects the content script to the storage worker in a simulated browser. Each pair has a user message of 400 ASCII letters and a reply of 1,200. For this input, the estimator assigns four letters per token. Each pair adds 400 estimated tokens and one user turn.

| Input | Independent expectation |
| --- | --- |
| Show 132 pairs | 132 × 400 = 52,800 estimated tokens. 132 ÷ 180 ≈ 73.3%. |
| Remove the rows and render pairs 125 through 132 again with the same IDs | No new messages. Both totals must stay fixed. |
| Append pairs 133 through 163 | 31 × 400 = 12,400 more estimated tokens. 163 ÷ 180 ≈ 90.6%. The second warning should appear. |

The test checks the stored counts, both percentages on screen and the reminder. The actual comparisons use unrounded ratios. Code, numbers and non-ASCII text can have different weights. The example checks the extension's math against known inputs. It cannot establish agreement with a model's tokenizer.

### What happens when history scrolls away?

The detector looks for stable message identifiers. The worker merges observations using fingerprints of those identifiers and a bounded record of prior measurements. It can recognize messages after the page recreates their HTML. Using a row's screen position as its identity would break when the visible window moves.

There are limits. A message that never loaded can be absent from the total. Edited branches may leave earlier observations behind. **Scan older history** can load more evidence by scrolling the page, with no guarantee that it reaches the beginning.

## The question I'm still testing

The unified Chat and Work picker can expose model and effort while leaving the old session type unknown. Earlier versions had separate budgets. Switching models now leaves the active budget in place. Preserving an older thread's settings keeps a change in the interface from looking like a change in how fast the conversation grew.

My baseline is the earlier warning from visible text or user turns. I want to know whether adding reply timing gives useful extra notice before a handoff. The optional local study records the budget in effect, observed timing and warning decisions. I can compare those with a marked decline in quality, a useful checkpoint or a visible length warning. A subjective judgment and a site warning carry different evidence.

A tool can spend a minute waiting for a file. Counting that minute as reasoning would distort the estimate. The study keeps the timer source and separates comparable readings. A missing timer stays missing. The estimates do not establish a universal cutoff or a measured improvement in accuracy.

## The shortcut that worked but didn't count

When a user pressed Tab and immediately moved the caret, the text could already be in the composer by the time the usage check ran. Focus and caret position had changed. Using those signals to decide whether insertion succeeded could lose a real use.

In v0.5.89 the extension checks the actual text. A matching insertion can be confirmed on the next animation frame or just before a trusted edit or send. The first successful check clears the pending use. A rejected or truncated insertion earns no credit. Draft recovery has stricter rules so it cannot replace a later edit.

The [shortcut tests](../Extension/tests/organizer.test.cjs) exercise caret movement, focus changes, truncated drafts and writes from both sites. For a manual check, expand a short command, immediately move left, then look for one additional use. Sending the draft should leave the count unchanged.

## How to read the evidence

The automated suite uses simulated pages and browser APIs. The screenshots show the extension rendering sample data offline. Live sites can change composer markup, labels and how they load older messages. Test those interactions in a separate browser profile before relying on a new release.

### What I checked on v0.5.89

| Environment | Exercise | Observed result |
| --- | --- | --- |
| Offline browser, extracted files | Repeat eight exchanges, add 31, change the budget to 200 and reset | 73% → 73% → 91% → 82% → 73%. No sign-in or saved settings. |
| Offline browser, incomplete copy | Open the demo without the estimator | Controls stay disabled. The page explains how to extract the full package. |
| Simulated ChatGPT and Gemini editors, empty storage | Expand `/resume`, then try `Notes /resume` | The first action inserted the complete draft. The second left the existing text alone. One recorded use and zero sends on each fresh profile. |
| Simulated storage | Change the contents of a shortcut backup before importing it | The extension rejected the damaged file. The original restored the prompts, layout and usage. |

These checks use generated inputs. A live test of the separate extension package remains outstanding.
