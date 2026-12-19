# What stays on your device

[Back to the walkthrough](../README.md) · [How the estimates work](ENGINEERING.md)

I wanted a reminder I could use in a conversation containing private work. The extension needs access to the page to do that. Its calculations and storage run in your browser. There is no extension server, telemetry service, external API call or API key. ChatGPT and Gemini still communicate with their own services.

## Access by site

| Page | What the extension does |
| --- | --- |
| ChatGPT | Reads rendered messages, message IDs, conversation IDs, relevant controls and timing labels. Provides the panel, handoff tools and prompt shortcuts. A history scan may cause the site to load older messages. |
| Gemini | Provides the shortcut picker, draft insertion and local use counts. Conversation tracking and handoff research are absent. |

Both scripts run in the top frame on their listed HTTPS hosts. The [manifest](../Extension/manifest.json) requests `storage` for records and `unlimitedStorage` for growing local history. The settings page reports actual storage use. Available disk space, memory and browser transfer limits still apply.

## What is saved

- **Readings** contain conversation IDs, numerical estimates, fingerprints derived from message IDs, selected labels, timing evidence and planning settings. The extension reads visible text to calculate estimates and saves no chat transcript. On a new chat, it can briefly compare the first draft with the rendered message in memory.
- **Shortcuts** include the prompt text you save, names, tags, descriptions, arrangement, favorites and insertion statistics. Statistics include times, recent daily counts, site totals and estimated characters saved. A selected draft becomes visible to the site before you send it. Avoid putting secrets in templates.
- **Local preferences and checkpoints** include the compact panel background and the last turn you marked as verified. You decide where to keep the summary itself.
- **Optional handoff research** is disabled by default. When enabled, it records observations such as timings, budget choices, outcome labels and warnings. It checks visible alerts and can recognize markers in sidebar titles. It saves no full titles. The numerical export omits chat URLs, conversation IDs, message fingerprints and transcript text. Times and usage patterns can still be sensitive.

## Moving or removing your data

Export both backups before moving profiles or replacing records. Restore the tracking file first, then the shortcut file.

| File | Includes |
| --- | --- |
| Tracking backup | Readings, settings, conversation identifiers and saved commands with their prompt text |
| Shortcut backup | Commands, prompt text, groups, order, favorites, descriptions, tags and usage |
| Optional Markdown library | Readable commands and prompt text. A linked file can refresh during tracking backup. |
| Usage summary and research exports | Analysis data. You cannot restore the extension from these files. |

**Exports are unencrypted.** Checksums can catch accidental damage. Only import files you trust. Keep them outside the repository. If you link a Markdown file, the browser stores the handle locally. Unlinking leaves the file on disk. A synced folder can copy files to another service.

To remove a shortcut and its counts, delete the shortcut and save. You can clear research separately. Clearing all readings also clears associated research. Uninstalling can erase profile data. Delete downloaded or synced copies separately.
