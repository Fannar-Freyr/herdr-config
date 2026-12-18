# herdr-config

My [Herdr](https://herdr.dev) desktop app config: themes, keys, layouts and mods.

Clone it to `%USERPROFILE%\.config\herdr-app` (Herdr 0.1.20 or newer). Herdr writes its own
layouts, themes and mods there on start; `.gitignore` keeps those out.

## Work and home

Create `machine.local.json` beside `settings.json` on each computer. It is
Git-ignored. For an existing home layout the minimum is:

```json
{ "profile": "home" }
```

This selects Pi and turns off Jira, Copilot usage collection and work team
review searches. It doesn't replace your layout. See
[home](tools/machine.home.example.json) and [work](tools/machine.work.example.json)
for examples. Replace placeholder paths and layout names or omit those fields.
Restart Herdr after editing, then search for `machine` in Ctrl+Shift+P.

See [machine settings](AGENTS.local.md#machine-settings) for paths, defaults,
local layouts and how to use the preferred agent in a space profile.

`AGENTS.local.md` has notes on each change. `THIRD_PARTY_NOTICES.md` lists the code from other
projects and its licenses.
