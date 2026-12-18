# Local setup notes

## Work layout: `layouts/work.json`

Check `herdr-app status` first. The tree below shows **block IDs** on the left
and their contents on the right. A layout arranges the window; a [space
profile](#space-layout-profiles) builds the panes inside a tab.

```text
root
├── sidebar
│   ├── brand                     my-chrome
│   ├── sidebar-lists
│   │   ├── spaces                my-spaces
│   │   └── agents                my-agents
│   ├── ai-usage                  ai-usage (sidebar: true)
│   └── mission-tui
│       ├── mission-tui-hdr       mission-tui (controller)
│       └── mission-tui-term      core terminal
└── work
    ├── tabs                      my-tabs
    ├── work-body
    │   ├── terminal-and-tools
    │   │   ├── main              active tab, my-pane headers
    │   │   └── workspace-tools
    │   │       ├── git-compact   git-panel (compact: true)
    │   │       └── files-compact filetree (compact: true)
    │   └── jira
    │       ├── jira-sprint       jira-sprint
    │       └── pr-review         git-panel (prsOnly: true)
    └── status                    my-status
```

- Keep `sidebar` for rail sizing and sidebar commands. `my-status` hides `tabs`
  when the space has at most one unsettled tab. Keep `my-status` **visible** for
  Notes, the prompt editor and space profile commands; Notes itself is a pane.
- Keep `mission-tui` for the palette toggle and `mission-tui-term` for terminal
  binding. The controller must be present even though it draws no controls.
- `terminal-and-tools` is a sizing boundary: moving the divider beside `jira`
  resizes Sprint/PRs against the whole group, not just Git/Files. The compact
  Git panel and the PR inbox are separate copies selected by props, not by ID.
  When moving them, preserve their props and check layout options and key
  targets before renaming blocks.

## Machine settings

`machine.local.json` lives in the Herdr config root, beside `settings.json`.
It's Git-ignored, as are `space-layouts.json` and per-mod `local.json` files.
Start from [work](tools/machine.work.example.json) or
[home](tools/machine.home.example.json); don't copy work paths to another machine.
Restart Herdr after changes so all open panels pick them up. These preferences
belong to the **window**, not to individual SSH spaces. No credentials here.

| Key | Behavior |
|---|---|
| `profile` | `work` (also when absent) or `home`. Explicit fields override the defaults below. |
| `agent` | `copilot` at work, `pi` at home. **Machine: Start Copilot/Pi** in Ctrl+Shift+P opens a new tab. Mission reads Copilot events only for `copilot`. |
| `layout` | Optional existing layout name without `.json`. Search `machine` in the palette and choose the preferred layout. No automatic switching; Herdr remembers the last one shown. Use `layouts/local-<name>.json` and a matching `.svg` for a Git-ignored layout. |
| `jira` | On at work, off at home. Gates Sprint polling, Tourist lookups and Jira links in Git and status. Board URL and label stay in `mods/jira-sprint/local.json`. |
| `worktreeRepo` | Optional absolute checkout path for Sprint's existing New worktree action. Overrides the mod's `local.json`; `null` removes the action. |
| `reviewTeams` | Array of `org/team` strings for the PR inbox. Omit to use `mods/git-panel/local.json` at work or `[]` at home. `[]` keeps direct review requests only. |
| `ciRepo` | Absolute local checkout path for **Mod: CI strip**, including inspections and reruns. Omitted or `null` means no polling. Independent of PR checks. |
| `aiUsage` | On at work, off at home. Controls both usage views, not the agent itself. |
| `node`, `herdrApp` | Executables for Mission TUI (default `node`) and space layout commands (default auto-detect). Use a command on PATH or an absolute path, without arguments. |

Use paths as the program will see them, e.g. `/home/...` or `/mnt/c/...` in
WSL, not `~`. Herdr's own `settings.json` still controls WSL, fonts and zoom.
The machine file never rewrites settings, keys, layouts or saved space profiles.
Invalid JSON or invalid field values disable machine-dependent integrations;
search `machine` in the palette for the error. The reader is owned by
`mods/my-status/machine.js` (see [shared helpers](#shared-helpers-and-regression-tests)).

## Using this config at home (Pi)

Keep the home layout. Port the blocks you want, not terminal IDs, saved clicks
or the work machine's settings. These are integration requirements, not a
claim that the work setup has been tested with Pi.

| Feature | What to check at home |
|---|---|
| Git, PRs, Sprint | No agent required. Check Git and `gh`; `acli` only if enabling Jira. |
| File browsing and editing | No hooks required. External openers and previews depend on the host. |
| New space or tab | `{"run":"@agent"}` follows the machine. Literal commands stay literal. |
| Apply here | Copilot-only session recovery. A fresh Pi launch is not a resume. |
| Agent indicators and navigation | Check that `agents()` reports Pi and its status transitions. |
| File activity | Supply Pi tool events; focused filtering also needs matching session IDs. |
| AI usage | Off by default at home. Leave this block and Sprint out of the home layout; disabled blocks still occupy space. |
| Ctrl+G prompt editor | Currently forwards Ctrl+G to non-Copilot programs. Adapt `my-status/prompt.js` and verify multiline submission. |
| Tourist | Supports Copilot, Claude and Codex, not Pi. A Pi backend needs its own invocation and response parser. |
| Mission TUI | Check runtime and state paths. Herdr agent counts and the Copilot log reader are separate. |

### Bringing up a new machine

- Set `{"profile":"home"}` in `machine.local.json`. For a fresh Pi session, first
  verify `pi` works in a Herdr shell, then use `{"run":"@agent"}` in
  `space-layouts.json` or **Machine: Start Pi** for a single tab. Test profiles with
  **Apply** in a new tab. **Apply here** closes the old tab and only knows how to
  resume Copilot. Save Pi work first; changing the launch command doesn't port resume.
- Check what `agents()` reports for Pi before adapting agent features. The focused
  file filter needs both a terminal-to-session map (`my-status/agent-dirs.js` →
  `filetree.sessions`) and matching `session` values on file activity events.
  A Pi adapter needs to supply both and update `filetree`'s `focusedSession()` guard.
  Normal browsing and editing don't need hooks.
- Check Pi's installed extension and session APIs rather than assuming Copilot
  lock files, CLI flags or event formats apply. Missing cost isn't zero; tokens aren't AIC.
- Check `settings().wsl` before using Windows paths. The optional, Git-ignored
  `mods/git-panel/local.json` accepts `{"reviewTeams":["org/team"]}` and
  `mods/jira-sprint/local.json` uses `boardUrl` for the sprint board. Authenticate
  the CLIs on the machine running them; don't put credentials in these files.
- Run `herdr-app check` on each adapted mod, then try it in the active layout.
  See [Troubleshooting](#troubleshooting) for checks that require a live window.

## Data shared between mods

Check these `shared()` keys before adding a new Git, GitHub or terminal reader.
They hold the last published value, not a guarantee that the producer is running.

| Producer | Key | Consumers and purpose |
|---|---|---|
| Git panel | `git-panel.branch` | Filetree and status bar reuse a recent matching repository snapshot. |
| Git panel | `git-panel.index-changed` | Other Git panels, filetree and status bar invalidate stale reads after Git actions. |
| PR inbox | `git-panel.prs` | Sprint links tickets to PRs; status bar and hover card reuse matching PR updates. |
| Status bar or PR inbox | `prs.refresh` | Manual refresh invalidates inbox, branch PR, GitHub marks and card details. |
| Spaces or Ports | `dev.refresh` | Manual refresh invalidates dev script lookups in both mods. |
| PR inbox and status bar | `ci.prs` | Both reconcile check states by `owner/repo#number`. |
| Sprint | `jira.summary` | PR rows and status bar link ticket keys to Jira. |
| Status bar | `filetree.sessions` | Filetree and AI usage map a local terminal address to a Copilot session. |
| Tab bar | `radio.owner`, `radio.feed` | Agent radio, synth scope and Mission TUI reuse terminal activity. |

Match the machine and repository before reusing a Git snapshot. Check timestamps
and invalidations, not just whether a value exists. Removing the PR inbox stops
its cross-repository updates; the status bar still has its own branch PR reader.

## Themes

- Browse themes waits 160 ms after navigation before applying the highlighted
  theme to the whole app. Moving again cancels the pending preview, so scrolling
  through the list doesn't repaint every terminal for each intermediate theme.
- Add new themes to `themes-library/`, not `themes/`. Herdr's Settings draws every
  theme in `themes/` and fails ("interrupted") with too many (85 broke it, 22 was fine).
- `themes/` holds Herdr's own (`atom-one-dark`, `win98`) and installed themes.
- The `palette` mod (Ctrl+Shift+P → Browse themes…) lists both folders. Previewing or
  picking an installed theme uses it as-is. A library preview uses the reserved,
  Git-ignored `themes/herdr-preview-<name>.json`; Enter installs `<name>.json`.
  The next browse removes only previews marked in the palette's `localStorage`
  (`preview:<alias>`) that still match the library and have no references in
  settings, layouts or layout state. Unreadable references stop cleanup.
  Old, unprefixed copies are treated as installed; remove those manually only
  if unused. Search prefixes: `f:`/`favorites:`/`favourites:`, `l:`/`light:`,
  `d:`/`dark:` (e.g. `d: cat`).
- Theme browser rollback (Esc / click outside): `app.theme` only writes the active
  layout's theme pick in `layouts/.state/` (the half matching the theme's lightness);
  previews only write `appearance` in settings.json when switching light/dark. The undo re-runs `app.theme` with the
  original picks (from `layout().theme`) and restores `appearance` read from the file
  (`settings()` doesn't expose it). Rules that fixed it: let Herdr dismiss the popup
  (no `on_mouse_down_out` with `stop_propagation`), do the undo in `close()` with no
  sleeps (close gets 250 ms), queue all settings.json writes so the undo lands after a
  preview's, never `layout.set` (it bakes clicks into the layout file), and never delete
  a previewed theme file mid-session (a pick naming a missing theme rejects the whole
  layout); the sweep at the next open removes them.

## Spaces group menu and my-worktree

- `mods/my-spaces`: right-clicking a repo/folder group header opens a Popover menu
  (anchored to a zero-width trigger at the header's right end; there is no `+`): "New space"
  (`space.new` in the group's folder) and, for git repos only, "New worktree". Left-click
  folds; the chevron replaces the leading folder icon or count on hover. Spaces under a group are indented
  `GROUP_INDENT` = 4 px.
- Space right-click menu: my-spaces opens `mods/my-menu` (a `mod.clone` of the shipped `menu`); its LOCAL changes open `my-worktree` (not the shipped `worktree`) for New/Open/Remove worktree (remove dialog 460×270) and add an "Icon ›" submenu item (`tab === "space"`) that switches the popup to a 4×8 (32-swatch) Icon picker writing `shared("space.colors")`.
- my-worktree New dialog (`renderNew`, 460×340 from my-spaces and my-menu): accent branch badge (`heading`), the input, a box previewing Folder / From / Space (`spaceName`), Cancel / accent Create buttons.
- my-worktree Remove dialog (`renderRemove`): red trash badge, the folder in a mono box, red warning boxes, Cancel (Esc) / red Remove (↵) buttons (`footer`). The folder shows as soon as `repoOf` returns (`shownRepo`); `git status` and the submodule check run in parallel and Remove shows "Checking…" until they finish.
- my-worktree names each new worktree space after its branch (`spaceName`): it drops any `prefix/` and turns kebab case into words, capitalising the first. For example, `ACQ-2689/kanban-to-program` becomes "Kanban to program". Nesting under the repo comes from git, not the name. Its first tab gets the same name (`tab: p.tab ?? name` on `space.new` and in the space-layouts request); a layout profile that names its first tab overrides it.
- "New worktree" opens `mods/my-worktree` (a clone of the shipped worktree mod)
  with `base: "default"`: it runs `git fetch <remote>`, then
  `git worktree add --no-track -b <branch> <path> <remote>/<default>` (origin/HEAD,
  else origin/main or origin/master). Without `base`, it behaves like the shipped mod
  (branches from the checkout's HEAD). The space right-click menu uses it too (via my-menu).
- Agent status badge: each space mark (`spaceMark` in `main.js`) is a plain 16 px disc with no
  letter or emoji. While an agent works, waits or is done, a 6 px status dot sits on the upper
  right inside a 9 px halo of the row's background: `t.background`, then `t.selected` or `t.hover`
  on top (the row tracks hover in `this.hoverRow` for that). Working breathes the dot's opacity,
  while blocked and done keep it steady (`tone` colours). Everything is a Bézier path in one 20 px box.
  Don't cut a notch out of the disc instead: a polyline notch looked jagged, and a Bézier-arc one wobbly.
  Don't use separate bordered divs either: they snap to pixels on their own and end up off-centre.
- The disc of the 32 predefined marks (5 glossy spheres `orb-*`, 6 vapor/synthwave marks `vapor`/`outrun`/`cyber`/`miami`/`holo`/`plasma`, 15 wacky/cosmic/weird marks `acid`/`lava`/`aurora`/`sherbet`/`oil-slick`/`eclipse`/`toxic`/`glitch`/`thermal`/`nebula`/`prism`/`mercury`/`matcha`/`blood-moon`/`disco`, and `ansi1..6`) is an image, `mods/my-spaces/marks/<name>.svg`: a circle at (9, 11) r 8 in the same 20 px box as the badge paths. `paint_path` with a `Background.linear_gradient` fills only the first stop, so gradients must be SVG images. Custom `#hex` colors stay solid paths. `mods/ai-usage/main.js` mirrors `MARK` hex values for space bars.

## Agent notifications (Windows)

- `mods/my-status/notify.js` (run every second from the status bar, which is always on
  screen) watches `agents()`. While Herdr's window isn't active, an agent turning
  `blocked`, or `working` -> `done`/`idle` (after 1.5s settle), runs
  `mods/my-status/toast.ps1`: a silent native toast under Herdr's Start menu app ID
  (its exe path), plus a taskbar flash. Sub-agents (no pane) are skipped. Returning
  to Herdr clears the sent toasts (`toast.ps1 -Clear`).
- Click: the `herdr-notify:` URL scheme (HKCU\Software\Classes, written by toast.ps1)
  runs `open.ps1` via `conhost --headless`: SetForegroundWindow, then
  `herdr-app do pane.focus --pane <id>`.
- Herdr's own sound and in-app toast are unchanged.

## Status bar snail

- `mods/my-status/snail.js` draws an absolute group relative to the whole status bar. Measured label and hint widths bound its crawl without shifting its position on space changes.
  - It moves at 13 px/s, eases out over the last 22 px, rests 1.6 s, turns, then waits 0.5 s.
  - Each leg is a native `left` transition with one timer per leg. `gen` drops stale timers, and `here()` estimates the position mid-leg.
- The mirrored `snail-body-*.svg` (`muted`) and spiral `snail-shell-*.svg` (`ansi3`) share the same moving parent as the speech bubble and 76 px trail. Its 13 drops appear at crawl speed and fade oldest first on braking, pausing or going to sleep.
- Interaction:
  - Hover pauses it and stops the bob. After 1.2 s it shows a random line from `SAYS` in an `ansi15` bubble with italic `ansi0` text and a `speech-tail-*.svg` notch.
  - Click turns it; dragging moves it (window mouse move and up on the snail).
- Mood (`sync`, fed `agents()` from main.js each render):
  - Defer `sleep` and `say` with `cx.timer.after(0, ...)`: they request redraws, which throw during render.
  - Every agent `idle` (or none): `sleep` eases out from crawl speed over `DOZE` 3 s and stops; the trail fades, the bob stops and a blue (`ansi4`) z appears by its face. A higher Z blinks every second via `.frames`. Each has its own single-line box (`zs`). Hover doesn't mutter while asleep.
  - An agent newly `blocked` or `done`: bubble "Back to work, <loser|nerd|dork>." for 4 s (`say`). No speed-up.
  - Dragging it while asleep wakes it with a `SAYS` line; let go while still sleepy and it stays put and sleeps again after `RENAP` 3 s.
- The bubble is a child of the moving snail, not a separate transition. It uses the room on either side of the current position, reserving space for motion, and flips behind him near an edge.
  - `go()` gates every restart while held or sleepy; it sets off 0.4 s after an agent leaves idle.

## Space layout profiles

- `space-layouts.json` (here): `{ default, profiles: { name: tree } }`. Containers
  `{type: row|column, weight, children}`; leaves `{weight, run?, name?}` (a shell,
  `run` typed into it) or `{weight, mod, props?}`. Weights are shares of their container.
- Engine: `mods/my-status/space-layouts.js` (the status bar is always shown).
  Requests: `setShared("spaceLayouts.request", {id, at, op, ...})` +
  `run("my-status.space-layouts")`; ops `apply`, `new-space {args}`, `capture`, `default`.
  Also `my-status.layout-apply[:name]`, `layout-capture:name`, `layout-default:name`
  (keys.json or `herdr-app do`). It publishes `spaceLayouts.profiles` ({default, names}).
- `create()` uses the IDs returned by `herdr-app do` for `space.new`, `tab.new` and
  `pane.split` and verifies them against live `panes()`/`spaces()`. This costs about
  0.5 s per CLI call in WSL but avoids guessing which new tab or split is ours.
  Types `run` with `hc send` while dragging borders
  with `pane.resize` (shown tabs only), reading weights back from WSL
  `~/.local/state/herdr-core/default/docs.json` via `readTextFile` (waits until it shows every
  split, then polls until each drag lands). Borders moving the same way are dragged
  farthest-first so no pane gets squeezed to its minimum. Px per share differs by border and
  direction (Herdr moves a border dragged through a nested pane by a different amount), so it is
  cached per `container.border+/-` in my-status localStorage `scale4:<profile>`; once learned
  a layout sizes in ~0.3 s. Capture reads the same file and matches pane IDs only
  inside the selected tab. Select an existing profile explicitly (arrows or click),
  then confirm to replace it. A concurrent file edit cancels the write.
- Op `here {name?, tab?, confirmed?}` (also `my-status.layout-here[:name]`) rebuilds the
  shown tab in place: new tab, close the old one, `tab.move` to its index, keep its name.
  Copilot sessions in the old tab are found via WSL `~/.copilot/session-state/<id>/inuse.<pid>.lock`
  (pid under the terminal's foreground pid) and resumed with `--resume=<id>` in the layout's
  `run: "copilot"` leaves, in order. Leftovers are parked per space in my-status localStorage
  `parkedCopilot` and used by the next `apply`/`here` there (only if still free).
  Resumes stay parked until `hc send` succeeds. A failed send shows the terminal
  in an error toast; delivery does not guarantee the launched program succeeded.
  It asks first (confirm mod → `my-status.layout-confirm:<token>`) if a Copilot is mid-turn,
  has no session found, or a mod pane, another agent or non-shell program would close.
- Palette: "Space layout: <name>", "Space layout: Apply <name> here", "Save this tab as…",
  "Make <name> the default". Sidebar group menu "New space"/"New worktree" use the default; other ways stay one shell.

## Third-party mods: filetree, file-icons

Based on [cybertron288/herdr-mods](https://github.com/cybertron288/herdr-mods)
`34e7c33`, `filetree/mods/*`. Preserve these local changes when merging updates.

### Browsing and opening files

- `work` embeds `files-compact` below Git. **Mod: File tree** opens a full
  pane to the right. Neither needs the shipped Files button or `panel-body`.
- `a/b` folds single-folder chains by default. Indent is 8 px. Missing dates
  stay blank. The full view puts controls on the branch line, not in a separate
  folder header. Preview has a back button and file actions. Green commit
  flashes remain even though the footer is gone.
- **Open in VS Code** (`openInCode`, `vscode.svg`) opens the Git root or shown
  folder. Set `vscode` in `mods/filetree/config.json` to `code` or `code-insiders`.
- **Double-click or Enter** uses the local `"open":"window"` setting. `openWindow`
  reuses one `filetree-editor` window; `file-editor.open` adds files as tabs.
  The filetree title bar (`props.bar`) clears `editorWindow` in `close()`.
  Keep `{tab:"filetree-editor", window:true}` on the editor: it stops left
  presses at the root so dragging selects text instead of moving the window.
- **Recovered drafts** lists unsaved files on each editor side after reopening.
  Closing during a save keeps the pending write and latest text. If the write
  reached disk, only later edits remain dirty. Other disk changes still trigger
  the conflict prompt. Recovery is scoped to the same editor props.
- **Send to agent** (menu, `a`, preview `@`) hands `filetree.send {owner, abs, n}`
  from the popup to its pane. Keep the 120 ms delay after `pane.focus` in
  `sendToAgent`; an immediate paste can land in filetree.

### Refresh and Copilot activity

- The 1.5 s tick checks for stale folders, with periodic reads every 15 s
  locally or 8 s remotely. Reads pause when inactive and back off after slow
  scans (cost × 4). Git and Files share the WSL watcher described below.
- File changes and **agent attribution** are different. Recent uses a hook
  outside this repo: `~/.copilot/hooks/herdr-filetree.json` runs
  `~/.copilot/hooks/herdr-filetree-bridge.ts` with Bun. This adaptation of
  `bridge.ts` extracts paths from Copilot tool inputs, Grep/Bash output and
  `apply_patch` lines. Focused filtering needs the same session ID as `filetree.sessions`.
- In WSL mode leave `HERDR_FILETREE_DIR` unset. The bridge writes to
  `~/.local/state/herdr-filetree/activity.jsonl` **in the distro**.
  `tools/wsl-watch.py --activity` returns complete lines. The cursor includes
  inode, offset and boundary bytes to detect replacement or compaction.
  `bashWrites` falls back to `find -newermt` without a live distro root watch.

## git-panel tweaks

### Repository reads and controls

Batched read (local): `refresh()` runs one `sh` script, `git.readScript(limit)`, and parses it with `git.parseRead`. Upstream's merged-branch read is a `merged` part of that script, run with the log; upstream's separate `Promise.all` of execs is not used. Updated to powertools 31438bf with `vendor/update.sh` (adds Refs filter, two-commit compare, bare sheet mode; `bare` keeps the local background).

In WSL mode keep `mods/git-panel/distro-watch.js` and `mods/filetree/distro-watch.js`
identical. Both start `tools/wsl-watch.py`; a Linux lock elects one inotify owner
per root. Subscribers read its latest batch in `cache/watches` every 600 ms,
refreshing fully on skipped batches or owner changes. Removing a subscriber's
`.live` file cancels it. Helpers renew after 9 min; over 8000 folders they exit
3 and panels fall back to their timers.

Auto-select (`read()`, `this.top`): when uncommitted changes appear the "work" row is selected; when HEAD moves to a new commit with a clean tree, that commit is selected. Only on a change within the same repo, not on first read.

The root (`render()`, id `git-panel`) has no `rounded(10)` or border: it sits in a pane/panel that already has one.

`head()`: no folder-name row; the repo row (`git-head`, the repo picker) shows only when the folder has several repositories. The branch row (`git-branch-row`) is: branch picker, fetch/pull/push, spacer, Graph/Refs. Right-click on either row opens the repo menu.

### Floating diff

Click a changed file to select it. Double-click (`o.twice`) calls `floatDiff()`
to open or replace the `git-diff-float` window, not a split pane.

`mods/git-diff/main.js` float mode (`props.float`, `props.request` = the `take()` request): no "last" restore/remember, no shared `git-diff.open` listening, × button and Esc close it, and only the header drags the window (body, review bar and buttons stop left `mouse_down`).

Resizing the float: the overlay API can't resize a window, so `floatDiff()` opens it without width/height (sized to content) and git-diff sizes its root (`this.float.w/h`). `grips()` adds right, bottom and corner handles (`on_window_mouse_move`/`on_window_mouse_up` follow the drag; minimum `FLOAT_MIN` 480×280). The size is saved in localStorage `floatSize`. The default is `FLOAT_DIFF` in git-panel (1150×900, passed as `props.size`); a double-click on the corner goes back to it. Left and top edges can't resize (a mod can't move its window).

Performance (`LOCAL` in `git-panel` and `git-diff`): `floatDiff()` seeds the list from
`git-panel` so only the clicked file needs `git diff -U3` on open. Refreshes and
unseeded opens batch `git diff --raw --numstat -z` and the selected patch in one
`sh` call. Staged and unstaged patches are read fresh on selection, never reused
from an earlier selection. Commit ranges still prefetch up to 80 files / 12k
lines / 2 MiB and cache 40 parsed documents. Staging independently checks the patch.

### PR inbox (`pr-review`)

- This is a separate `git-panel` with `props.prsOnly: true` under Sprint.
  Resize it with the layout divider. The header remembers Review/Mine in `prTab`.
- **Refresh all PR information** (palette, via `my-status`) or the inbox
  refresh button invalidates the caches together. Hidden panels catch up when
  shown. The inbox clock and PR chip tooltips show the last successful read;
  hover cards separate inbox and detail times. **Stale** means a failed refresh
  or data older than two minutes. Both queries read the first 100 threads:
  `?` means incomplete with no known open threads, `3+` means at least three.
- **Mine** lists open PRs by `@me`. **Review** combines direct requests with
  optional `reviewTeams` from [machine settings](#machine-settings), excludes Dependabot,
  deduplicates by repository and number, and sorts by most recently updated.
  Team queries exclude your own PRs. Each search returns up to 50 results.
- `prs.js` batches the searches in one GraphQL query per machine using a cached
  `gh` token, with `gh api graphql` as fallback. Automated reads require a shown
  inbox and an active, visible window. Intervals: 60 s normally, 20 s during CI
  or Copilot review, 3 min after failure. Slow local Git scans don't delay them.
- Call `prs.start` before spawning and run `prs.fetch` inside `cx.spawn`; host
  `exec` from a bare timer callback stalled. A cancelled read stops blocking
  retries after 45 s. `publishAll()` batches `ci.prs` changes.
- Rows use `titleHTML` through `plain()` for gitmoji, pulse the Copilot icon
  during review and count unresolved threads. CI uses `ansi2`/`ansi3`/`ansi1`
  for pass/running/fail, not `t.blocked` (red in some themes). Click to open
  the PR in a browser.

## PR hover card (pr-card)

- Git publishes `git-panel.prs` for Sprint and the status bar; Sprint publishes
  `jira.summary`. Match whole ticket keys in branches and PRs, not prefixes.
  Linked tickets, PRs and spaces let you jump between panels; click a ticket
  key in the status bar's branch to open Jira.
- Hover a PR row for 450 ms for details, checks, merge readiness and changes
  since your last review when available. Rewritten history is flagged rather
  than counted as new work. `gh pr view` details are cached by machine and URL,
  invalidated by row changes, for 60 s (15 s during checks or review).
- `git-panel` opens the popup from `on_mouse_move` and passes row `bounds`;
  the card closes via `on_window_mouse_move` when the pointer leaves that box.
  `pr-card.open {url,id}` / `pr-card.closed` let the next row open immediately.

## Jump to the agent that needs you

`ctrl-shift-j` (global) runs `my-agents.attention`: first visible blocked row,
else first done row, in either sort. Both shortcuts follow the displayed rows,
including expanded helpers, counting a pinned helper only once. A kept helper
gets `pane.focus`; one without a pane gets `terminal.peek`. A folded tree or
compact rail still represents helper urgency on the parent.

`ctrl-shift-s` (global) runs `my-agents.cycle`. It goes to the next agent that isn't idle (its row's section is Needs you, Working or Done, sub-agents included) in list order, and wraps. Each draw sets `this.cycleRows`. A done agent turns idle once looked at and moves down to Idle. The next press then takes the active row now at the index that agent left (`this.cycled`). With no active agents it shows a "No active agents" toast. Ctrl+Shift+S isn't bound by Copilot CLI (its Ctrl+S stashes the prompt).

## Status bar PR info (my-status)

### Folder and branch selection

- `where()` prefers the focused terminal, then the last terminal focused in
  that tab, any terminal in the tab, any in the space, and finally the space folder.
- Copilot can change worktrees without changing the terminal cwd. At most once
  every 10 s per terminal, `agent-dirs.js` matches the foreground PID from
  `hc get <terminal> --json` or its child to `~/.copilot/session-state/<id>/inuse.<pid>.lock`.
  The `execution_directory` in `execution-directory.json` overrides the terminal cwd.
- While visible, the status bar checks every 6 s. `current()` can reuse a
  matching `git-panel.branch` snapshot under 20 s old unless a newer Git action
  invalidated it. Otherwise the bar reads `git status --branch` itself.
  Herdr's `space.branch` is only a fallback: it can be empty with a mod focused.
- Switching spaces shows cached values immediately when available. `main.js`
  serializes Git reads (`busy`/`again`); `pr.js` tracks in-flight PR reads
  separately by key, so different branches can load concurrently.

### PR polling and chips

- `mods/my-status/pr.js` (`PullRequest`) resolves `owner/repo` from `git remote get-url origin` and caches `gh auth token` per machine to post one GraphQL query directly to `https://api.github.com/graphql` via `fetch()` (falling back to `gh api graphql` with `-F` for `{owner}`/`{repo}` and `-f` for the branch). It polls every 60 s, every 20 s while CI is running or Copilot is reviewing, every 3 min when a branch has no PR (`NONE`), pauses while the window is hidden, and fetches right away when the folder or branch changes.
- Chips after the branch name:
  - PR icon: draft (dim), ready (ansi2), merged (ansi5), closed (ansi1). Merged and closed PRs show only the icon.
  - CI dot: ansi2 when checks pass or are skipped, ansi3 (pulsing) while running, ansi1 when failed.
  - Pulsing Copilot icon while the `copilot-pull-request-reviewer` review request is pending.
  - Comment icon with the count of unresolved review threads.
  - Clicking a chip opens the PR in the browser.
  - A map icon (`icons/tour.svg`, open PRs only) opens Tourist beside the focused pane (`tour()`) with props `{folder, pr, depth: "quick"}`. It replaces a Tourist pane already in the tab and zooms when `tourist.full` is set.
    - Tourist (LOCAL in `openPropPR`) shows a spinner instead of the PR list, then starts the quick summary of the whole PR. The saved-tour y/n prompt still applies.
- Icons are in `mods/my-status/icons/` (`svg()` paths are relative to the config root, e.g. `mods/my-status/icons/copilot.svg`). The "N changed" and agent counts were removed on purpose.
- If `gh` fails (PATH or auth), the chips silently show nothing.
- `render()` calls pure `pr.syncKey(...)` and queues git/PR fetches via `scheduleSync(cx)` (`cx.timer.after(0, ...)`): `cx.notify()` throws during render ("This view could not be re-rendered"), so side effects and notifications stay outside `render()`.
### Chip animation

- Motion (`motion(cx)` in render, `effect`, `hop`, `later` in `main.js`), all native (`.spring`/`.transition`/`.loop`; only opacity, width, height, left, top can move, not color):
  - `this.chip` holds what the chips show, kept while they slide out. A new PR URL gets a new `chip.id` (element id `pr-<id>`): drawn at `top 9, opacity 0`, then 34 ms later at `0, 1` so the spring/transition runs. When the PR goes away it sinks out and is dropped after 320 ms.
  - CI state change: the new-color dot under an old-color dot that fades out (cross-fade), plus a ring (`rounded_full`, 1.5 px border) that grows 8 → 26 px and fades.
  - Draft/ready/merged change, more unresolved threads, Copilot starting a review: that part hops 5 px up and springs back.
  - Effects are one-shot: `stage` 0 (at rest, gives the transition a start), 1 at 34 ms, 2 at 190 ms, dropped at 1 s. Each has its own element ids (`…-<n>`), so a repeat starts fresh.

- CI stays in step with git-panel's PR list through shared `ci.prs` (`{"owner/repo#n": {s: "pass"|"fail"|"running", at}}`). After a read, each mod writes a PR's state when it differs from what's there. The other mod, holding an older read that disagrees, reads again at once (at most every 10 s). Both colour by GitHub's `statusCheckRollup.state`, so they can't disagree for good and re-read each other in a loop. The bar's tooltip counts come from the check contexts.

## Pane keys (IJKL, like arrows)

- `alt-j/i/k/l` move focus left/up/down/right (`pane.go`), and `alt-shift-j/i/k/l` swap panes the same way (`pane.swap`). `alt-h` and `alt-shift-h` are free. Backup: `keys.json.before-ijkl-<time>`.

## Icosahedron mod

`mods/icosahedron` (own mod): an icosahedron drawn with `PathBuilder.fill().add_polygon()` + `window.paint_path` (one layer per visible face, back to front, plus a 1 px translucent background-colored outline). Each of the 20 faces has its own solid color from the theme: `paints(t)` takes vivid, de-duplicated `ansi9..14`, `ansi1..6`, blends of neighboring bright ones, accent/working/done/blocked, padded with lighter tints, then assigns them so touching faces differ most (greedy over `ATTEMPTS` fixed shuffles; keep it cheap, `check` interrupts a slow render). Recomputed only when the palette changes. `SHADE` = how much faces turned from `LIGHT` darken. (Pearlescent gradients were tried and rejected.) Centering: paths are drawn in a `min(w,h)` square box that flex centers in the pane, with the shape's center at the box center (centering the projected outline instead made it wobble while spinning). No hint text. Orientation is a quaternion. It turns continuously (`IDLE` rad/s about a tilted upright axis, a frame every `IDLE_FRAME` = 33 ms); a click adds extra spin (`FLICK` rad/s about a slightly random near-upright axis, frames every `FRAME` = 16 ms) that decays (`DRAG`) back to idle. The timer is a deliberate exception to "animate natively" (no native 3D): `step` stops when `window()?.visible === false` (imported as `shown`, since the global `window` is GPUI's for `paint_path`) or when no render happened since the last frame (pane in a hidden tab/space); `render` restarts it via `go(cx)`. Opened from the palette entry "Mod: Icosahedron" (`pane.split` right).

## GPUI showcase mod

- `mods/showcase` (`main.js` view, `data.js` readers), opened as a tab from the palette ("Mod: GPUI showcase", `tab.new {name: "Showcase", mod: "showcase"}`).
- Live data from the active space (focused terminal's folder, else the space's first terminal's, on `space.machine`): `/proc/stat` + `/proc/meminfo` every second, `git log --all --since=26 weeks ago` every 60 s, `gh run list` every 2 min. Git/CI fall back to seeded sample data (striped "sample data" pill) when there is too little real data.
- Shows: gradient hero with drifting blobs and a shimmer (`loop`), KPI tiles that lift on hover (`spring("top")`) with sparklines, a CPU area chart that slides each new sample in natively (new id, `left` step → 0 with a linear transition) with an 8 s average and least-squares trend and a spring-following crosshair, a memory gauge (`arc_to`, oklab gradient), per-core bars (height transitions), a commit heatmap and weekly bars with staggered entrances and a trendline, a CI duration scatter (IQR band, median, trend; dots rain in, hovered dot springs bigger, click opens the run), an agents donut, and a native motion gallery.
- Ticks only while drawn and the window is shown (same pattern as the icosahedron).
- `on_size_change` sizes and mouse positions are window px: divide by `settings().zoom` before using them as path coordinates.
- Gotcha: create `mod.json` (with `"place": "none"`) before `main.js`. A new mod hot-loaded without it was added as a block to the active layout (`layouts/work.json`), which had to be removed by hand.

## GPUI vector showcase (gpui-vectors)

- `mods/gpui-vectors`: four pages of `PathBuilder` + `window.paint_path` cards. Charts are in `charts.js`, Interface in `ui.js`, Fun in `fun.js`, Anatomy (one primitive per card) in `anatomy.js`. Shared helpers are in `draw.js`. The canvas is 360×200.
- Opened from the palette ("GPUI Vectors"). The `page` prop (0–3) picks the start page. Pass props as JSON: `herdr-app do tab.new '{"name":"GPUI Vectors","mod":"gpui-vectors","props":{"page":2}}'`. The `--props` flag doesn't make an object. `init` can miss props, so it falls back to `props()`.
- A render that runs over ~40 ms is interrupted, and so is `check`. Build static paths once at module load (a built Path is immutable and can be repainted), batch shapes per color, and keep command counts low. Each PathBuilder command costs ~10 µs.
- Avoid `arc_to` arcs of about 180° or more. GPUI works out the centre from the endpoints, so any rounding turns them into pointy lenses. Use `draw.js` `arcTo`/`circle` (cubic Béziers in ≤90° pieces). Dots under ~2 px radius look like polygons.
- `curve_to(x, y, cx, cy)` takes the end point first. `.bg()` takes colors only. There's no clip or rotate: use an `overflow_hidden` div as a clip mask. `dash_array` works on strokes only. Mouse positions are window px: divide by `settings().zoom`.

## WSL mode (Settings › Machines › This computer → distro)

`settings().wsl` means Herdr is using a distro as **This computer**. This is
different from a named SSH machine. Local `exec` and `home()` use the distro;
`appHome()` and the desktop app stay on Windows. Use `on` for remote commands.

### Paths and programs

- Native Windows branches check `!on && platform === "windows" && !settings()?.wsl`.
  Use `wslpath -w` to pass guest paths to Windows programs. In WSL mode, don't
  assume the Windows PATH is inherited. Use full `.exe` paths as in filetree's
  `winExe()` and `my-status/notify.js`. Interactive shells here add System32,
  Windows, PowerShell and VS Code's bin in `~/.bashrc`.
- Mod `exec` doesn't read `~/.bashrc`, so it has no `SSH_AUTH_SOCK`. `~/.bashrc` links keychain's agent to `~/.ssh/agent.sock`, and `~/.ssh/config` gives `github.com` `IdentityAgent ~/.ssh/agent.sock`, so mods' git over SSH (Tourist PR fetch, git-panel fetch/pull/push) can use the key.
- `my-status/space-layouts.js` derives the Windows CLI path from `appHome()`
  and converts it with `wslpath -u` to launch it from the distro.
- `my-spaces` and `my-status` label the local machine "WSL". The Git panel
  commit-message tool omits `cwd` in WSL mode.

### Files and previews

- Filetree uses `winPath()` for open/reveal and `vscode-remote://wsl+${settings().wsl}`
  for local VS Code folders. For hook paths see [Copilot activity](#refresh-and-copilot-activity).
- file-editor/preview.js: `guest()` maps appHome's `C:\` to `/mnt/c` for exec; `host()` maps it back for fs/promises.
  Wrap any new fs/promises call on a staged path in `host()` (e.g. `unlink(host(source))` in `readMarkdownImage`); `stamp()` skips PowerShell when `settings().wsl`.
- Image/PDF previews need `sudo apt install imagemagick poppler-utils` in the distro; HTML snapshots need Chromium.

## Pane header (my-pane)

`mods/my-pane` is a clone of the shipped `pane` mod. `work` gives it
24 px of height; it uses 11 px text and the same working-agent orbit spinner
as `my-tabs` and `my-agents` (`orbit.svg`, `spin(1100)`). An explicit pane
name wins over the mod's `mod.json` title, then the program/terminal fallback.
Use `title` instead of drawing a second header in a mod such as Notes.

## Sidebar header (my-chrome)

- No sidebar footer: the `sidebar-footer` block (Settings row) was removed from `work`. Settings is a
  cog button between search and the sidebar toggle in the `brand` block, with the accent dot when an
  app update is ready. On the rail, the cog and search are hidden; open Settings from the palette.

## Dev servers (mods/ports)

- Ports lists worktrees of the shown space's repo (shown space first, same machine).
  Both Ports and Spaces use the first live pane `cwd`, falling back to the space's
  `folder`. Ports batches Git discovery, refreshes it after a minute and retries
  failures after 10 s. `/mnt/...` folders are skipped. Worktrees without a script
  are hidden unless they have a server terminal.
- If fetch or the upstream check fails, both surfaces ask **Can't check · run?**.
  Yes starts without pulling; no cancels. Only a verified count of zero starts automatically.
- A "main" row (the repo's primary checkout, named by its branch) goes last; a space already there becomes that row. Its ▶ runs `git fetch` + count behind `@{u}`; 0 starts at once, else inline "N behind · pull? y/n". y: `git pull --ff-only`, then `bun install` if `bun.lock(b)` changed; failures show red and don't start.
- Status dot layers (`dot`, `halo`, `ring`, `spinner`) are same-size 15 px SVGs stacked absolutely, so they stay concentric at zoom 1.1 (flex-centering smaller divs drifted by half pixels).
- ▶ starts the worktree's `package.json` `start` script (else `dev`) with `bun run` via `bash -ic`, in a hidden core terminal: `hc run --bg --no-parent --outlive-parent --label devserver=<worktree>`. ■ runs `hc kill` + `hc rm`. the output button opens an 800×350 window (`openOverlay` layout: this mod as title bar via `props.bar`, then the terminal). Exited servers show "exited (code)" and are removed on the next ▶.
- While starting, one `WATCH` bash loop per server reads `hc read` every 0.3 s until it sees a URL (Vite's `Local:` line), then labels the terminal `devserver.url=<url>`. The row then shows `:port ↗`, which opens it in the Windows browser. Copies and restarts read the label, so it's found only once.
- acquire's `bun start` may ask a swagger y/n question. A last line ending in `(y/n)` or `?` shows "asks" with y/n buttons (`hc send`), or "needs answer" for other questions.
- Look: Lucide-style icons in the mod folder (`play`/`stop` always green/red, `output` terminal glyph, `open` arrow, `spinner`); status dot per row (running: green dot with breathing halo; starting: spinning ring; asking: pulsing yellow; exited: red; stopped: hollow ring); port (no colon) as a green pill; repo name in small caps with "N running".
- Pane title "Dev servers" comes from `mod.json` `title`: my-pane uses a mod pane's `mod.json` title when it has one (so git-panel reads "Git Panel").
- `mods/my-spaces/dev.js` owns the shared server logic. **Refresh dev scripts**
  (palette via `my-spaces`, or the button in Ports) rechecks both views.
  Visible rows recheck `package.json` after 30 s, on detected branch changes
  and before launch. Only `scripts.start` and `scripts.dev` count, in that order.
  Lookups are per machine and worktree; failed reads retry after 10 s.
- Sidebar: linked worktrees show a green port pill (`5173 ↗`, opens the URL)
  or blue starting orbit. Hover for output, stop or start. The primary checkout
  shows status on the repo group header; its row has only hover controls.
  `devLine` replaces the branch or folder during startup, prompts and errors.
  `askLabel` shortens the remote-swagger prompt to "Generate API files?".
  Buttons stop left press and click to avoid selecting, folding or dragging.
  `groupHeader` shows a leading fold chevron on hover, otherwise the folded
  space count or folder icon. Its menu anchor uses `ml(-6)` for row alignment.
- The work machine's `dev` profile currently starts only Copilot. Open
  **Mod: Dev servers** separately or add a `{"mod":"ports"}` leaf to a profile.

## AI usage (mods/ai-usage)

- During reload the sidebar can show cached totals without storing session IDs,
  names or working directories in that snapshot. Closing a view releases pending
  read markers so another copy can retry.
- Sidebar and daily pane: rolling 60-minute AIC, same-time yesterday comparison, model calls and live sessions. Hover the total for focused-session cost, tokens, cache share and model costs. Click an hour for details, or Week for the workweek. These reuse the AI usage dashboard tab in the current space. The full pane groups by space and `space.colors`; exact Copilot session IDs from `filetree.sessions` enable focus. Folder matches are local, unambiguous and for grouping only.
- Dashboard (`props.weekly`): `period.js` supplies local date boundaries and comparable prior periods for today, yesterday, workweek, full week, calendar month, rolling 30 days and custom ranges up to 92 days. `report.js` aggregates by day, model and repository. Session detail estimates active time by summing event gaps up to five minutes. Model filters retain tools/time for matching session days; tool counts are not charges.
- `source.js` shares reads. The visible daily view polls every 15 s during Copilot work, otherwise every minute; current reports refresh every minute. `collector.js` runs local Python 3 against `~/.copilot/session-state/*/events.jsonl`, indexing usage and tool categories incrementally in `~/.cache/herdr-ai-usage-v2.sqlite`. Only reported nano-AIU counts as AIC. No prompt or tool content is indexed. Completed workweeks use `~/.cache/herdr-ai-weeks/v2-<Monday epoch>.json`, with read-only fallback to v1. Refresh rescans logs but keeps more complete archived workdays. Run `node --test tools/ai-usage.test.mjs` for isolated reader and report tests.

## Mod palette entries

Every mod you can open on its own has a command palette entry titled `Mod: <name>` (group `Mod`), as the first item of its `mod.json` `palette`. Both palettes read these: mine (Ctrl+Shift+P, `mods/palette`) and Herdr's own. They open with `pane.split {direction: "right", mod}` beside the focused pane, with these exceptions:
- The four GPUI showcases (showcase, gpui-ui, gpui-vectors, gpui-editor) open in a new tab (`tab.new`).
- **Mod: AI usage dashboard** opens a tab with `{"weekly":true}`; the regular
  **Mod: AI usage** entry opens a pane.
- **Mod: Mission TUI (toggle)** runs `layout.toggle` on `mission-tui`. It
  doesn't install a missing controller or create a layout.
- Tourist opens its full-screen popup (`mod.open`).
- "Mod: Prompt editor" lives in `mods/my-status/mod.json` and runs `my-status.prompt` (the Ctrl+G opener), since the editor needs the focused agent's terminal.
- "Mod: Notes" lives there too. Ctrl+Shift+G (`my-status.notes`) opens or focuses a scratchpad pane in this tab. Split without props so all tabs use the original per-space `notes:<space-id>` storage. With `file-editor` focused, its more specific binding runs `file-editor.find-prev`.

No entry: layout parts (my-spaces, my-agents, my-tabs, my-pane, my-chrome, my-status, my-menu, my-worktree), helpers (editor-links, file-icons, pr-card), the palette itself, and Herdr's shipped mods. The palette mod's own hardcoded openers were removed in favor of these entries. Add an entry like this when adding a mod.

## Prompt editor (Ctrl+G on Copilot)

- `keys.json` `terminal`: `ctrl-g` -> `my-status.prompt`. For an agent in `APPS`
  (`my-status/prompt.js`), open a right split or focus its existing editor in this tab.
  Other programs receive Ctrl+G. The footer shows the full address, e.g. `host/t1`.
  `panes()` omits mod props, so `prompt.targets` maps pane IDs to terminal and app;
  older splits are matched via `docs.json`. Never match `host/t1` to local `t1`.
  Sending requires the target still to be that agent app in this tab.
- prompt-editor: Markdown editor with soft wrap and list continuation (`lists.js`, a copy of file-editor/edit.js `continued`, run on the editor's `submit` without Ctrl/Shift), draft kept per terminal in localStorage. Ctrl+Enter sends (`hc send <t> <text>`: pastes, so newlines stay in one prompt, then presses Enter) and closes. The editor eats Ctrl+Enter before keys.json, so it's caught as the editor's `submit` event with `secondary` (and the line break it inserted is removed). `mod:prompt-editor` `escape` closes and keeps the draft. `herdr-app ls` doesn't list mod panes.
- prompt-editor text matches the terminal: `settings()` font_family/font_size, weight 500, and colour `theme().terminal_foreground` (`theme().foreground` is the UI's near-white, not the terminal's). A reopened draft puts the cursor at the end; Ctrl+G with the editor open focuses the pane then runs `prompt-editor.focus`. The Editor has no cursor shape/blink option.

## Tourist (mods/tourist)

Guided code tours and PR reviews, from CodeyPacker/herdr-mods `tourist/` at `c171a78`. Local patch: `loadPR` in `pr.js` runs the PR fetch with `exec` directly (120 s timeout) and puts git's last error lines in the "Could not fetch PR" message.
Opened from the command palette ("Mod: Tourist", from its `mod.json` `palette`; my
Ctrl+Shift+P `mods/palette` reads every mod's `palette` entries, like Herdr's own); no key (upstream's
`ctrl-shift-g` is reserved globally for Notes). Preserve the `LOCAL` changes when merging updates:
- Copilot CLI support (`agent.js` `askCopilot`, `constants.js` `COPILOT_TOOLS`,
  copilot first in `AGENTS`, `COPILOT_MODEL`: Claude Haiku 5.5, high effort). Detection falls back to `bash -lic "type -P"` because copilot lives under nvm.
- WSL mode (`wsl.js`): `exec` runs in the distro, so Windows paths go through `guest()`,
  URLs open with `explorer.exe`.
- Review only: all agent asks, including follow-ups, carry no-edit instructions.
  Copilot denies writes, Claude restricts tools and Codex uses its read-only sandbox.
  The Fix, push and discard workflow is removed. Existing worktrees are left alone.
- GitHub goes through `gh`. Manual reviews and merges ask first; thread replies post on Enter.
  Posting rechecks the PR head. If it moved, compare commits or explicitly post
  against the toured commit. Another head change requires another confirmation.
  Fetching missing PR commits leaves a `refs/tourist/pr-<n>` ref. The PR picker filters out Dependabot after a single `gh api graphql` query,
  including gitmoji `titleHTML` and +/− counts in one call. Step 1 offers only Pull request
  (first) and Branch changes (`SCOPES`); the PR list starts loading when Tourist opens.
- A saved tour is offered, not taken (`askSaved`: y opens it, n plans anew). q closes Tourist's pane
  (`closePane`) on every screen, checked once at the top of `key()` unless q is given to a shortcut. Setup steps sit in a centred column, at most 740 px wide (`MAX_W` in `views/setup.js`), styled with a workspace/branch header bar, agent switcher chip, interactive horizontal stepper (completed steps click back), structured selection summary card, and bordered choice cards. Opening Tourist always starts on step 1 (no resume of the last tour).
- Diff viewer (`views/diff.js` `diffMetrics`, `views/tour.js`): uses Herdr's terminal font settings (`font_family`, `font_size`, `font_weight`, `terminal_line_height`, `terminal_cell_width`) instead of hardcoded 11.5 px / 20 px rows, scaling row height, gutter width, comment indent, and `codeFits` accordingly.
- "Open in full screen" defaults on (turned on once via `tourist.full-default` in localStorage).
- Quick summary (the default depth, key 0; branch, commit and PR only, `depthsFor`): `quick.js`
  inlines the diff (lockfiles and generated files only named, 40 KB a file, 80 KB in all so the prompt stays under ARG_MAX; over it, copilot reads a file with tools and takes minutes), and
  `quickPrompt` asks once with no tools (`COPILOT_QUICK`: medium effort, `--available-tools=`, no MCP
  or repo instructions). The result has one stop per file that needs explaining (not generated or trivial), whole diff, summary on every file, and no Deeper or More technical buttons.
- With Jira enabled (`jira.js`), the key in the PR title (after the gitmoji), else the branch, is read with
  `acli jira workitem view` while the PR loads. `withJira` adds it to every PR and branch prompt.
  The tour shows it as a clickable card. A failed lookup offers Retry or Continue without Jira.
- Ticket fit (all depths with a ticket): `FIT_INSTRUCTIONS` requires `fit: {status, additions}`, status
  `full-additions | full | partly | poor | wrong-ticket`, with definitions. `views/tour.js` `fitLine` draws
  "Ticket fit: X" above the summary with a drawn circle (ansi2 Full, ansi3 Partly, ansi1 Poor; 🤔 Wrong
  ticket). The summary itself: fit paragraph, "Outside the ticket:" / "Not done:" list, bullets, Watch out.
- `askCopilot` uses `--output-format=json` (not `-s`) piped through `grep` for `assistant.message` and
  `session.usage_checkpoint` lines only (raw deltas pass `readTextFile`'s 1 MiB cap). `plan.made` holds
  seconds, AI credits and step times (PR, Jira, diff, agent), shown under the summary. A Quick plan with no
  notes gets a "No note needed" stop per file. Direct Quick opens skip the picker and branch scan.
  `loadPR` uses the base and head from `gh pr view`, fetches only if needed, and caches the gh login per machine.

## Mission-control radio & mod polling conventions

### Mission TUI

- Mission TUI: `M` selects KNOT (trefoil). It shares LISSA's `drawStrand` in
  `tools/mission-tui/app.ts`; the glow is depth-sorted with the path so nearer
  strands cover it. The controller resolves `tools/mission-tui/app.ts` from
  `appHome()` (via `wslpath` in WSL). Set `node` in `machine.local.json` if
  the core can't find a Node runtime with TypeScript support. The TUI reads
  `data/mission-tui.json` relative to its script unless `HERDR_MISSION_STATE`
  overrides it. A running widget keeps its executable until relaunched.
- `ensureTerminal()` runs at startup and every 1.5 s. It finds a live local core
  terminal labelled `herdr.widget=mission-tui` or starts one, then `bindBlock()`
  points `mission-tui-term` at it. If that block is missing, the controller
  can recreate it under `mission-tui`. Don't copy a terminal address between machines.

### Radio feed

- **Toggle topbar radio** enables the producer in `mods/my-tabs/radio.js`.
  With the window visible it polls every 3 s if `my-tabs` **or** `mission-tui`
  is visible. This lets Mission TUI receive updates when the tab bar auto-hides.
- `radio.owner` is `{active}`; `radio.feed` is `{current, items, seq}`.
  Mission TUI reads the current item and sequence. `agent-radio` and
  `synth-scope` check for an active owner and visible `my-tabs` before relying
  on the feed; otherwise they can poll locally. In radio mode `synth-scope`
  uses a 1 s loop instead of 30 fps.

### Polling and lifecycle

- `mods/ci-strip/ci.js` caches `owner/repo` and `gh auth token` per machine and polls GitHub Actions REST (`?per_page=35`) directly via `fetch()` with `If-None-Match` (`ETag`); `304 Not Modified` responses trigger zero `cx.notify()` redraws and cost no REST rate-limit quota (falls back to `gh run list`).
- Polling/lifecycle conventions across custom mods: guard `init()` timers/spawns with `if (checking()) return;`, release watches/editor state in `close()`, keep `setShared`/`run`/network spawns out of `render()` (defer via `cx.timer.after(0, ...)`), and gate background timers on `window()?.visible` plus visibility in the active layout/tab (`ci-strip`, `jira-sprint`, `filetree`, `tourist`, `my-status`, `my-spaces`).

## Shared helpers and regression tests

Herdr only imports JS from the same mod. `tools/sync-mods.mjs` lists each
shared file with its owner first. Edit the owner, run
`node tools/sync-mods.mjs --write`, and check each affected mod. Without
`--write` it only reports drift.
This covers machine settings, server controls, Radio classification (not polling), Markdown
lists, agent labels, WSL watches, Git helpers, file icons and GitHub state.

## Troubleshooting

Start with `herdr-app status` (active layout and errors) and any `*.error`
files in the config root. `herdr-app check <mod-folder>` checks initial rendering,
not later async reads or interactions. From WSL, use the Windows CLI with a
Windows path, for example from this config directory on the work machine:

```sh
app=/mnt/c/Users/fannar.kristinsson/AppData/Local/Programs/herdr-app/herdr-app.exe
"$app" status | tr -d '\r'
"$app" check "$(wslpath -w "$PWD/mods/filetree")" | tr -d '\r'
HERDR_APP="$app" node --test tools/*.test.mjs  # Node 24, Python 3 and Git
```

| Symptom | Check first |
|---|---|
| AI usage stuck reading or showing cached totals | Show the sidebar, check the refresh warning, then verify local `python3` with `sqlite3` and readable Copilot `events.jsonl` files. Don't delete archives to force a refresh. Pi sessions won't populate this reader. |
| PR inbox stale or empty | Bring Herdr to the foreground, show the `prsOnly` block and refresh. Check `gh auth status` on the panel's machine and `reviewTeams` for missing team requests. |
| Sprint missing tickets or board name | Check `acli jira auth status` locally. The ticket search and active sprint name are separate requests; `boardUrl` supplies the board for the name. |
| Files update but Recent is empty | Turn off the focused-session filter. Check whether the hook is writing new activity lines in the distro. If unfiltered events appear, check `filetree.sessions` and the event's `session` instead of changing the filesystem watcher. |
| Mission TUI blank after restart | Show `mission-tui`, verify the controller and runtime paths, then look for `herdr.widget=mission-tui` in `hc ls --json`. A running terminal with stale data points to the state path, not necessarily a launch failure. |
| A command works in the shell but fails in a mod | Check `on`, working directory, executable path and SSH agent setup. Interactive shell startup files don't establish the environment for `exec`. |
| Settings says “interrupted” or a preview won't revert | Check `layout.error` and `settings.error`. Keep the catalog in `themes-library/`. Don't remove a selected theme; reopen Browse themes to sweep unused, unedited previews. See [Themes](#themes). |

## Updating third-party mods (vendor/)

Third-party mods (listed in `vendor/mods.tsv`: git-panel, git-diff, file-editor, editor-links,
filetree, file-icons, tourist) each have a branch `upstream-<mod>` (pushed to origin) holding
only untouched upstream copies of `mods/<mod>/`. To update one:

    vendor/update.sh <mod> [ref]     # default: upstream's default branch

It commits the new upstream copy to `upstream-<mod>` and merges that into the current branch,
so local changes carry forward; it stops on conflicts (resolve, commit, or `git merge --abort`),
and refuses to start mid-merge. Then run `herdr-app check` on the mod and try it.
Upstream `*.test.*` files and Herdr's type files are left out. A new third-party mod: add a line
to `mods.tsv`, then `vendor/update.sh <mod> <commit it was copied from> --adopt`.
Bases adopted: powertools `8e61753`, cybertron288 `34e7c33`, CodeyPacker `c171a78`.
Use the per-mod notes above to check that local behavior survived the merge.
