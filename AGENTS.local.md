# Local setup notes

## Themes

- Add new themes to `themes-library/`, not `themes/`. Herdr's Settings draws every
  theme in `themes/` and fails ("interrupted") with too many (85 broke it, 22 was fine).
- `themes/` holds only Herdr's own (`atom-one-dark`, `win98`) and the themes layouts use.
- The `palette` mod (Ctrl+Shift+P → Browse themes…) lists both folders. Previewing or
  picking a library theme copies it into `themes/`. Each time the palette opens, it
  removes unedited copies that no layout or setting names. Search prefixes filter the
  list: `f:`/`favorites:`/`favourites:`, `l:`/`light:`, `d:`/`dark:` (e.g. `d: cat`).
- Theme browser rollback (Esc / click outside): `app.theme` only writes the active
  layout's theme pick in `layouts/.state/` (the half matching the theme's lightness);
  previews also set `appearance` in settings.json. The undo re-runs `app.theme` with the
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
  folds; the fold chevron sits at the header's right end. Spaces under a group are indented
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

- `mods/my-status/snail.js` replaces the bar's middle spacer with a track (overflow hidden), where a snail crawls end to end.
  - It moves at 13 px/s, eases out over the last 22 px, rests 1.6 s, turns, then waits 0.5 s.
  - Each leg is a native `left` transition with one timer per leg. `gen` drops stale timers, and `here()` estimates the position mid-leg.
- The snail and its 9-drop trail are separate absolute elements. The trail's id is keyed by direction so it doesn't slide across on a turn.
- SVGs:
  - The body (`muted`) and the shell (`ansi3`) are tinted separately; `-right` files mirror the `-left` ones.
  - `speech-tail-*.svg` is the bubble notch.
- Interaction:
  - Hover pauses it and stops the bob. After 1.2 s it shows a random line from `SAYS` in a bubble: `ansi15` background, `ansi0` text.
  - Click turns it; dragging moves it (window mouse move and up on the track).
- Mood (`sync`, fed `agents()` from main.js each render):
  - Every agent `idle` (or none): `sleep` eases out from crawl speed over `DOZE` 3 s and stops; the trail fades (opacity transition), the bob stops and blue (`ansi4`) z / Z alternate via `.frames` every 1 s by its face (`zs`). Hover doesn't mutter while asleep.
  - An agent newly `blocked` or `done`: bubble "Back to work, <loser|nerd|dork>." for 4 s (`say`). No speed-up.
  - Dragging it while asleep wakes it with a `SAYS` line; let go while still sleepy and it stays put and sleeps again after `RENAP` 3 s (`naps` counter).
- Speech bubble is not in the (clipping) track: `speechLayer` is a zero-width absolute layer, the bar's last child, at `origin` = 14 px padding + measured `status-left` width + 16 px gap, so it paints over the branch and the palette hint. The layer has the snail's `left` (origin + target) and the same `left` transition, so the bubble moves with him (the target alone is where he's heading, not where he is). The bubble id is keyed by direction so a turn redraws it on his new front.
  - `stay()` (held or sleepy) gates every restart; `wake` sets off 0.4 s after an agent leaves idle.

## Space layout profiles

- `space-layouts.json` (here): `{ default, profiles: { name: tree } }`. Containers
  `{type: row|column, weight, children}`; leaves `{weight, run?, name?}` (a shell,
  `run` typed into it) or `{weight, mod, props?}`. Weights are shares of their container.
- Engine: `mods/my-status/space-layouts.js` (the status bar is always shown).
  Requests: `setShared("spaceLayouts.request", {id, at, op, ...})` +
  `run("my-status.space-layouts")`; ops `apply`, `new-space {args}`, `capture`, `default`.
  Also `my-status.layout-apply[:name]`, `layout-capture:name`, `layout-default:name`
  (keys.json or `herdr-app do`). It publishes `spaceLayouts.profiles` ({default, names}).
- Builds with `quick()`: `run()` for space.new/tab.new/pane.split, then polls the live
  `panes()`/`spaces()` for what appeared (the `herdr-app do` CLI costs ~0.5 s per exec in
  WSL mode; `app()` is only the fallback). Types `run` with `hc send`, then drags borders
  with `pane.resize` (shown tabs only), reading weights back from WSL
  `~/.local/state/herdr-core/default/docs.json` via `readTextFile` (waits until it shows every
  split, then polls until each drag lands). Borders moving the same way are dragged
  farthest-first so no pane gets squeezed to its minimum. Px per share differs by border and
  direction (Herdr moves a border dragged through a nested pane by a different amount), so it is
  cached per `container.border+/-` in my-status localStorage `scale4:<profile>`; once learned
  a layout sizes in ~0.3 s. Capture reads the same file.
- Op `here {name?, tab?, confirmed?}` (also `my-status.layout-here[:name]`) rebuilds the
  shown tab in place: new tab, close the old one, `tab.move` to its index, keep its name.
  Copilot sessions in the old tab are found via WSL `~/.copilot/session-state/<id>/inuse.<pid>.lock`
  (pid under the terminal's foreground pid) and resumed with `--resume=<id>` in the layout's
  `run: "copilot"` leaves, in order. Leftovers are parked per space in my-status localStorage
  `parkedCopilot` and used by the next `apply`/`here` there (only if still free).
  It asks first (confirm mod → `my-status.layout-confirm:<token>`) if a Copilot is mid-turn,
  has no session found, or another agent / non-shell program would be closed.
- Palette: "Space layout: <name>", "Space layout: Apply <name> here", "Save this tab as…",
  "Make <name> the default". Sidebar group menu "New space"/"New worktree" use the default; other ways stay one shell.

## Third-party mods: filetree, file-icons

Copied from https://github.com/cybertron288/herdr-mods (commit 34e7c33, `filetree/mods/*`). Local patch in `filetree` (re-apply after updating): an "Open in VS Code" header button (`openInCode` in main.js, `vscode.svg`, config key `vscode`: `code` or `code-insiders`). Also: no folder-name header. Recent's empty text says "the agent", not Claude. Indent is 8 px per level (`depth * 8` in the row builder; upstream 14). The header shows only while previewing a file (back, file name, actions); the VS Code button and Tree/Recent tabs are `controls` passed to `summary(t, controls)` and sit at the end of the branch line (or the "no git repo" line). No footer bar (removed; green commit flashes stay). Refresh timing matches git-panel: a 1.5 s tick reads when the watcher marked the tree stale, else every 15 s (8 s remote), pauses while Herdr isn't the active app, and skips when the last read was slow (cost×4); folders inside the WSL distro use `distro-watch.js` (a copy of git-panel's inotify watcher; keep the two in sync). "Send to agent" (menu, `a`, preview `@`): the menu hands it to its pane via shared `filetree.send {owner, abs, n}` (the popup is gone by then), and `sendToAgent` pastes 120 ms after `pane.focus`, because pasting at once left the text in the filetree. The button opens the git top (or the shown folder) in VS Code on Windows, using `--folder-uri vscode-remote://wsl+<distro>/<path>` for WSL machines, with the distro taken from `wslpath -w /`. Open with `pane.split {"mod":"filetree"}` (place is `none`). Double-click/Enter on a file: `config.json` `open` is `"window"` (a LOCAL value, `openWindow`): one Herdr window (key `filetree-editor`, 70%×80%) with filetree as its 30 px title bar (`props.bar`, `renderBar`) over a `file-editor` with props `{tab: "filetree-editor", window: true}` (LOCAL in file-editor: `window` stops left presses at its root, so only the title bar drags the window); each file is sent as `file-editor.open` with that tab, so files stack as editor tabs. The open window's id is module-level (`editorWindow`), cleared by the bar's `close()`, so it doesn't go stale across restarts. Agent activity works with Copilot via WSL hooks (not part of the mod): `~/.copilot/hooks/herdr-filetree.json` runs `~/.copilot/hooks/herdr-filetree-bridge.ts` (bun), an adapted copy of the mod's Claude `bridge.ts`. It maps Copilot's `tool_input.path` / `tool_result.text_result_for_llm`, parses Grep/Bash hits from text, picks up apply_patch file lines, and writes to `HERDR_FILETREE_DIR=/mnt/c/Users/fannar.kristinsson/.local/state/herdr-filetree` because the mod watches the Windows `home()`. That folder must exist before the pane opens, or the mod's watch loop quits until the pane is reopened. Files changed by shell commands aren't flashed in WSL spaces, because the mod skips folder watching for remote roots.

Opening it: the palette entry "Mod: File tree" (its `mod.json` `palette`, splits right of the focused pane), and the top-right "Files" button, because the `main-git` layout's `panel-body` block `files` now holds `filetree` instead of the shipped `files` mod (the block id stays `files` so my-tabs' button and per-space panel memory still work).

## git-panel tweaks

- PR check dots: pass `ansi2`, running `ansi3`, fail `ansi1`, the same as my-status. Not `t.blocked` for running: it is red in some themes.
- PR list reads (`tick()`, before the `active === false` return): they run while Herdr is in the background, but not while its window is hidden. The slow-git-read wait (`cost * 4`) doesn't apply to them. Earlier they stopped while Herdr wasn't the active app and after slow git reads, so a finished Copilot review stayed shown.
- PR rows also show a pulsing Copilot icon while Copilot reviews and a comment icon with the count of unresolved review threads, like my-status. `prs.js` reads them with the same logic as `mods/my-status/pr.js` (review requests, timeline, threads) and reads every 20 s while any PR is being reviewed. The icons `copilot.svg` and `comment.svg` are copies of my-status's.
Batched read (local): `refresh()` runs one `sh` script, `git.readScript(limit)`, and parses it with `git.parseRead`. Upstream's merged-branch read is a `merged` part of that script, run with the log; upstream's separate `Promise.all` of execs is not used. Updated to powertools 31438bf with `vendor/update.sh` (adds Refs filter, two-commit compare, bare sheet mode; `bare` keeps the local background).

`mods/git-panel/main.js` `head()`: no "Git Panel" title (the repo name leads), and the Graph/Refs tabs use the filetree's Tree/Recent style (icon, label only on the selected one, `t.selected` when on, no container background).

WSL mode: Herdr's `watchFolder` never fires inside the distro, so `watch()` uses `distroWatch()` (`mods/git-panel/distro-watch.js`) for distro folders (`inDistro`). It's a `python3 -c` inotify watcher that exits on the first change (or after 9 min) and prints the paths. It skips git-ignored folders and `.git` except HEAD, index, refs and worktrees, and ignores `*.lock`. `cancel()` touches a stop file in `/tmp`. Over 8000 folders it exits 3 and the panel falls back to its 15 s timer.

Auto-select (`read()`, `this.top`): when uncommitted changes appear the "work" row is selected; when HEAD moves to a new commit with a clean tree, that commit is selected. Only on a change within the same repo, not on first read.

The root (`render()`, id `git-panel`) has no `rounded(10)` or border: it sits in a pane/panel that already has one.

`head()`: no folder-name row; the repo row (`git-head`, the repo picker) shows only when the folder has several repositories. The branch row (`git-branch-row`) is: branch picker, fetch/pull/push, spacer, Graph/Refs. Right-click on either row opens the repo menu.

Changed-file rows (`file()`): a click only marks the row (`this.picked`, `t.selected`); a double-click (`o.twice`) runs `floatDiff()`, which opens `git-diff` as an overlay window (key `git-diff-float`, 980×640, replaced on the next double-click). `source()` holds what `show()` used to build. `show()` (the diff pane) is no longer called from rows.

`mods/git-diff/main.js` float mode (`props.float`, `props.request` = the `take()` request): no "last" restore/remember, no shared `git-diff.open` listening, × button and Esc close it, and only the header drags the window (body, review bar and buttons stop left `mouse_down`).

Resizing the float: the overlay API can't resize a window, so `floatDiff()` opens it without width/height (sized to content) and git-diff sizes its root (`this.float.w/h`). `grips()` adds right, bottom and corner handles (`on_window_mouse_move`/`on_window_mouse_up` follow the drag; minimum `FLOAT_MIN` 480×280). The size is saved in localStorage `floatSize`. The default is `FLOAT_DIFF` in git-panel (1150×900, passed as `props.size`); a double-click on the corner goes back to it. Left and top edges can't resize (a mod can't move its window).

Performance (`LOCAL` in `mods/git-panel/main.js` & `mods/git-diff/main.js`): `floatDiff()` seeds `request.seed` (`groups`, `head`/`from`) from `git-panel`'s in-memory status/stats so `git-diff` renders the sidebar on frame 0 and runs only the single clicked file's `git diff -U3` on open (skipping full-repo scans). On refreshes/unseeded opens, `read()` batches all git reads into one `sh` call using `git diff --raw --numstat -z` (`WORK_READ` / `FILES_READ`, 1 working-tree scan instead of 2). After the first file renders, `prefetchPatches()` fetches remaining tracked diffs in one background command (`WORK_PREFETCH` / range `git diff`, capped at 80 files / 12k lines / 2 MiB) into `this.patchCache`, and `this.docCache` (LRU 40) caches parsed docs so `select()` switches cached files synchronously and calls `cx.notify()` immediately on cache miss.

PR section (local addition, under Changes): `mods/git-panel/prs.js` reads open PRs `author:@me` ("Mine") and `user-review-requested:@me` ("Review": only requests to the user, not their teams; Dependabot left out with `-author:app/dependabot`), across GitHub, on the panel's machine (`this.on`), using two `search` aliases in one GraphQL query posted directly to `https://api.github.com/graphql` via `fetch()` with a cached `gh auth token` (cleared on 401/403; falls back to `gh api graphql`). After a fetch, `publishAll()` writes all updated `shared("ci.prs")` entries in one call. One read per machine is shared by every panel copy (module map); every 60 s, 20 s while a check runs, 3 min after a failed read, never while folded or while Herdr isn't the active app (the panel's `tick()` rule). Start reads inside `cx.spawn` (`prs.start` marks it, `prs.fetch` runs in the task): a host `exec` begun from a timer callback outside a task never went on. A read still marked loading after 45 s (`STALE`: its copy closed and the task was cancelled) no longer blocks a new one. Rows: `pr-draft`/`pr-open` icon (copied from my-status), title (from GitHub's `titleHTML`, so gitmoji shortcodes like `:sparkles:` show as emoji; `plain()` drops tags and decodes entities), CI dot (rollup state), `repo #n · author (Review only) · age`, review decision (Review hides "Review required"); a click opens it in the browser. Header: fold chevron (`folded.prs`), Review/Mine tabs with counts (`prTab` in localStorage), refresh. Its own drag line above it (`prSplitter`, `prSplit` share of the panel, double-click resets); dragging it takes from Changes first, then the graph. `lower()` gets the panel's height minus the PR section.

## PR hover card (pr-card)

PR hover card (`mods/pr-card`, place `none`): resting 450 ms on a row in git-panel's PR section opens it as a popup beside the row (side with room), with status, labels, branches, +/−, files, comments, a description excerpt, reviewers and a checks bar from `gh pr view` (cached 1 min per URL). git-panel opens it from `on_mouse_move` (an open popup blocks hover underneath) and passes the row's `bounds`; the card closes itself via `on_window_mouse_move` once the pointer leaves that box. Shared `pr-card.open {url,id}` / `pr-card.closed` coordinate them (the next row opens at once). Details slide in with a height transition, except when cached.

## Jump to the agent that needs you

`ctrl-shift-j` (global) runs `my-agents.attention`. `mods/my-agents/main.js` sets `this.attention` at each draw: the pane of the first row in list order whose rank (with its sub-agents) is "Needs you" (blocked), else "Done". The command runs `pane.focus` on it, as a row click does; with none it shows a "No agent needs you" toast. It works in both sorts (priority and grouped), since both draw in `list` order.

`ctrl-shift-s` (global) runs `my-agents.cycle`. It goes to the next agent that isn't idle (its row's section is Needs you, Working or Done, sub-agents included) in list order, and wraps. Each draw sets `this.cycleRows`. A done agent turns idle once looked at and moves down to Idle. The next press then takes the active row now at the index that agent left (`this.cycled`). With no active agents it shows a "No active agents" toast. Ctrl+Shift+S isn't bound by Copilot CLI (its Ctrl+S stashes the prompt).

## Status bar PR info (my-status)

- Folder and branch: `where()` uses the focused terminal's folder; with a mod pane focused (files, changes) the
  terminal last focused in that tab, then any terminal in the tab or space, then the space's folder. The branch
  comes from the bar's own `git status --branch` (`branch()`), since Herdr's `space.branch` is empty while a mod
  pane has focus.
- Copilot agents: Copilot CLI can move to another folder (worktree) inside its session while its process and terminal cwd stay put. `mods/my-status/agent-dirs.js` finds the session whose `~/.copilot/session-state/<id>/inuse.<pid>.lock` belongs to the terminal's foreground pid (`hc get <t> --json`) or its child, and reads `execution_directory` from `execution-directory.json`. `where()` uses that folder for a Copilot terminal (`agents()` app `copilot`). It checks at most every 3 s per terminal.
- Space switches are instant: `main.js` keeps each folder's last git read (`reads`, `current()`), and `pr.js` keeps each folder and branch's last PR read. The kept values show at once while a fresh read goes out. Each key is read on its own (`busy` is a Set), so a read still running for another space doesn't hold the new one back.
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
- Gotcha: create `mod.json` (with `"place": "none"`) before `main.js`. A new mod hot-loaded without it was added as a block to the active layout (`layouts/main-git.json`), which had to be removed by hand.

## GPUI vector showcase (gpui-vectors)

- `mods/gpui-vectors`: four pages of `PathBuilder` + `window.paint_path` cards. Charts are in `charts.js`, Interface in `ui.js`, Fun in `fun.js`, Anatomy (one primitive per card) in `anatomy.js`. Shared helpers are in `draw.js`. The canvas is 360×200.
- Opened from the palette ("GPUI Vectors"). The `page` prop (0–3) picks the start page. Pass props as JSON: `herdr-app do tab.new '{"name":"GPUI Vectors","mod":"gpui-vectors","props":{"page":2}}'`. The `--props` flag doesn't make an object. `init` can miss props, so it falls back to `props()`.
- A render that runs over ~40 ms is interrupted, and so is `check`. Build static paths once at module load (a built Path is immutable and can be repainted), batch shapes per color, and keep command counts low. Each PathBuilder command costs ~10 µs.
- Avoid `arc_to` arcs of about 180° or more. GPUI works out the centre from the endpoints, so any rounding turns them into pointy lenses. Use `draw.js` `arcTo`/`circle` (cubic Béziers in ≤90° pieces). Dots under ~2 px radius look like polygons.
- `curve_to(x, y, cx, cy)` takes the end point first. `.bg()` takes colors only. There's no clip or rotate: use an `overflow_hidden` div as a clip mask. `dash_array` works on strokes only. Mouse positions are window px: divide by `settings().zoom`.

## WSL mode (Settings › Machines › This computer → distro)
- Mod `exec` doesn't read `~/.bashrc`, so it has no `SSH_AUTH_SOCK`. `~/.bashrc` links keychain's agent to `~/.ssh/agent.sock`, and `~/.ssh/config` gives `github.com` `IdentityAgent ~/.ssh/agent.sock`, so mods' git over SSH (Tourist PR fetch, git-panel fetch/pull/push) can use the key.
The user's mods work both before and after switching to WSL mode. In WSL mode exec without `on` runs in the distro; `appHome()` stays on Windows.
- Windows-only branches check `!on && platform === "windows" && !settings()?.wsl`. Call Windows programs by `.exe` name; paths go through `wslpath -w`.
- filetree: `winPath()` for open/reveal. VS Code for local folders uses `vscode-remote://wsl+${settings().wsl}`. Activity is read from the distro's `$HOME/.local/state/herdr-filetree`. `watchFolder` never fires for folders inside the distro (only `/mnt/...` ones), so in WSL mode `watchActivity` reads `activity.jsonl` incrementally from a saved byte offset (skipping parsing when unchanged, resetting on truncation) with adaptive backoff (600 ms shown / 1500 ms hidden / 3000 ms missing). For roots in the distro (`unwatched()`), Bash writes are found with `find -newermt` (`bashWrites`), and writes refresh the tree. After switching, drop `HERDR_FILETREE_DIR=...` from `~/.copilot/hooks/herdr-filetree.json`.
- file-editor/preview.js: `guest()` maps appHome's `C:\` to `/mnt/c` for exec; `host()` maps it back for fs/promises.
  Wrap any new fs/promises call on a staged path in `host()` (e.g. `unlink(host(source))` in `readMarkdownImage`); `stamp()` skips PowerShell when `settings().wsl`.
- my-status/space-layouts.js `exe()`: `wslpath -u` on the herdr-app.exe path, derived from appHome().
- my-worktree: keychain fetch locally too; 0.1.20 fixes from the shipped worktree mod ported (parallel git, real errors).
- my-spaces, my-status: local machine labelled "WSL". git-panel commit-message tool: no `cwd` in WSL mode.
- Switched 2026-12-04. Verified: `home()` is `/home/fannar`, `appHome()` is `C:\\Users\\fannar.kristinsson\\.config\\herdr-app`. The old `localhost` spaces moved to this computer by themselves, with the same ids minus `localhost/` and their colours.
- The Copilot hook no longer sets `HERDR_FILETREE_DIR`; the bridge writes to `~/.local/state/herdr-filetree` in the distro.
- WSL mode starts terminals and mod `exec` without Windows' folders on PATH (interop works). Mods call Windows programs by full path in WSL mode (`winExe()` in filetree, notify.js). `~/.bashrc` adds System32, Windows, PowerShell and VS Code's bin back for terminals.
- Copying from Copilot CLI (mouse select + Ctrl+C) put UTF-8 bytes on the clipboard as UTF-16 (mojibake) before that PATH fix; unconfirmed whether the fix solves it.
- Image/PDF previews need `sudo apt install imagemagick poppler-utils` in the distro; HTML snapshots need Chromium.

## Pane header (my-pane)

`mods/my-pane` is a clone of the shipped `pane` mod (`mod.clone`), used as the pane header in `layouts/main-git.json`. Its only change: a working agent shows the orbit spinner (`orbit.svg`, `spin(1100)`), as in my-tabs and my-agents, instead of the shipped `workspace-chrome/spinner.svg`. Header text is 11 px (shipped 12), and the layout sets the header height to 24 px.

## Sidebar header (my-chrome)

- No sidebar footer: the `sidebar-footer` block (Settings row) was removed from `main-git`. Settings is a
  cog button between search and the sidebar toggle in the `brand` block, with the accent dot when an
  app update is ready. On the rail, the cog and search are hidden; open Settings from the palette.

## Dev servers (mods/ports)

- Pane mod (still named `ports`) listing one row per space working in a worktree of the shown space's repo (shown space first, same machine). Repo facts come from one `git rev-parse --git-common-dir` exec per new folder, cached at module level; `/mnt/...` folders count as no repo. No polling. The same exec reads which `package.json` script ▶ would run (`start`, else `dev`); worktrees without one are hidden unless our server runs there, and an empty list says so. A space with an empty `folder` uses its first terminal pane's `cwd`.
- A "main" row (the repo's primary checkout, named by its branch) goes last; a space already there becomes that row. Its ▶ runs `git fetch` + count behind `@{u}`; 0 starts at once, else inline "N behind · pull? y/n". y: `git pull --ff-only`, then `bun install` if `bun.lock(b)` changed; failures show red and don't start.
- Status dot layers (`dot`, `halo`, `ring`, `spinner`) are same-size 15 px SVGs stacked absolutely, so they stay concentric at zoom 1.1 (flex-centering smaller divs drifted by half pixels).
- ▶ starts the worktree's `package.json` `start` script (else `dev`) with `bun run` via `bash -ic`, in a hidden core terminal: `hc run --bg --no-parent --outlive-parent --label devserver=<worktree>`. ■ runs `hc kill` + `hc rm`. the output button opens an 800×350 window (`openOverlay` layout: this mod as title bar via `props.bar`, then the terminal). Exited servers show "exited (code)" and are removed on the next ▶.
- While starting, one `WATCH` bash loop per server reads `hc read` every 0.3 s until it sees a URL (Vite's `Local:` line), then labels the terminal `devserver.url=<url>`. The row then shows `:port ↗`, which opens it in the Windows browser. Copies and restarts read the label, so it's found only once.
- acquire's `bun start` may ask a swagger y/n question. A last line ending in `(y/n)` or `?` shows "asks" with y/n buttons (`hc send`), or "needs answer" for other questions.
- Look: Lucide-style icons in the mod folder (`play`/`stop` always green/red, `output` terminal glyph, `open` arrow, `spinner`); status dot per row (running: green dot with breathing halo; starting: spinning ring; asking: pulsing yellow; exited: red; stopped: hollow ring); port (no colon) as a green pill; repo name in small caps with "N running".
- Pane title "Dev servers" comes from `mod.json` `title`: my-pane uses a mod pane's `mod.json` title when it has one (so git-panel reads "Git Panel").
- Sidebar: my-spaces starts and stops the same servers (`mods/my-spaces/dev.js`, a copy of ports' start/seek/stop/pull logic and scripts; keep the two in step). Worktree rows (`g.linked`): at the right end, a green port pill (`5173 ↗`, opens the URL) while running and a blue orbit (`dev/orbit.svg`, copied from my-agents, `t.ansi4`) while starting; on hover, output (opens the ports title-bar window) and red ■ stop, or green ▶ start when package.json has `start`/`dev`. The primary checkout's status belongs to the repo group header (`groupHeader`); its row shows only the hover buttons (output, ▶ via `startMain`, ■), with no pill, orbit or status line (`devControls` `quiet`). At the header's right end, like rows: pill/orbit always, output and ▶/■ on hover (▶ fetches first and asks to pull, `dev.startMain`). The header's leading slot shows the fold chevron on hover, else the space count when folded, else the folder icon (no trailing count or chevron). The menu anchor after it has `ml(-6)` to cancel the header's gap, so the right end lines up with rows. Transient states replace the branch line on rows and the folder name on the header (`devLine`): starting…/fetching…/pulling…, "N behind · pull? yes no", a question with yes/no chips (still sends y/n; `askLabel` shows "Generate API files?" for the remote-swagger prompt, else "asks"), red "exited N". Buttons stop left `mouse_down`/click so they don't select, fold or drag. `render(cx)` passes `cx` down to `row()` and `groupHeader()` for `dev.look`.
- `dev.js` `script()` caches only a clean answer (exit 0). A failed or timed-out check (e.g. WSL busy at startup) retries after 10 s, so ▶ no longer stays hidden until reload.
- The `dev` space layout profile (`space-layouts.json`) puts it right of the shell under Copilot (0.68 / 0.32).
- Polling is tuned down because every mod `exec` starts a WSL session: my-status git status every 6 s, `agent-dirs.js` every 10 s per Copilot terminal.

## AI usage (mods/ai-usage)

- Completed workweeks are stored separately in `~/.cache/herdr-ai-weeks/v1-<Monday epoch>.json`. Refresh rebuilds a past snapshot from logs; browsing history leaves the live incremental cache intact. Daily bars, donut slices, cost segments and rankings use native transitions.
- `Week` in the compact pane or `Mod: AI usage dashboard` opens a dedicated `tab.new` with `props.weekly`. `dashboard.js` shows local Monday-Friday credits, token cost mix, request/tool counts and sessions. Click a day to narrow the report; model and repository selections filter sessions. `week.js` reads usage records and tool starts using a separate incremental cache (`~/.cache/herdr-ai-week.json`); only reported nano-AIU totals count as credits. Tool counts are not charges. Current week refreshes every minute; earlier weeks refresh on demand.
- The daily pane beside bash adapts to its size. Today's AIC total and Week button sit above hourly spend, model calls and live sessions. Hover the total for tokens, cache share and model costs; hover a space for its share. Taller panes show token stats inline and wider panes show percentages. Below 165 logical px high the hourly chart hides to leave space for the expandable spaces and sessions. Space bars show share of daily credits (`space.colors`); click a matched live session to focus its agent.
- Data: `usage.js` holds a Python script run with `exec("python3", ["-c", SCRIPT, midnight])` every 30 s (paused while the window is hidden). It reads `~/.copilot/session-state/*/events.jsonl` `session.usage_record` lines from a saved byte offset and keeps hourly sums in `~/.cache/herdr-ai-usage.json` (7 days), so polls cost ~50 ms even with 100+ MB logs. Logs untouched since midnight are skipped. Session name/cwd from `workspace.yaml`; live = an `inuse.<pid>.lock` whose pid is alive.
- A session's space: the space with a pane in the same folder, else the deepest one containing it or inside it; otherwise grouped by folder name. Only Copilot CLI (no Claude/Codex logs on this machine).

## Mod palette entries

Every mod you can open on its own has a command palette entry titled `Mod: <name>` (group `Mod`), as the first item of its `mod.json` `palette`. Both palettes read these: mine (Ctrl+Shift+P, `mods/palette`) and Herdr's own. They open with `pane.split {direction: "right", mod}` beside the focused pane, with these exceptions:
- The four GPUI showcases (showcase, gpui-ui, gpui-vectors, gpui-editor) open in a new tab (`tab.new`).
- Tourist opens its full-screen popup (`mod.open`).
- "Mod: Prompt editor" lives in `mods/my-status/mod.json` and runs `my-status.prompt` (the Ctrl+G opener), since the editor needs the focused agent's terminal.

No entry: layout parts (my-spaces, my-agents, my-tabs, my-pane, my-chrome, my-status, my-menu, my-worktree), helpers (editor-links, file-icons, pr-card), the palette itself, and Herdr's shipped mods. The palette mod's own hardcoded openers were removed in favor of these entries. Add an entry like this when adding a mod.

## Prompt editor (Ctrl+G on Copilot)

- `keys.json` `terminal`: `ctrl-g` -> `my-status.prompt` (my-status is always shown, so it receives it). `my-status/prompt.js` opens `mods/prompt-editor` to the right of the focused Copilot agent's pane (half its width, pane named "Prompt"), or focuses the one already open in that tab. On any other terminal it forwards Ctrl+G with `terminal.send_key`. Agent apps that get it: `APPS` in prompt.js.
- prompt-editor: Markdown editor with soft wrap and list continuation (`lists.js`, a copy of file-editor/edit.js `continued`, run on the editor's `submit` without Ctrl/Shift), draft kept per terminal in localStorage. Ctrl+Enter sends (`hc send <t> <text>`: pastes, so newlines stay in one prompt, then presses Enter) and closes. The editor eats Ctrl+Enter before keys.json, so it's caught as the editor's `submit` event with `secondary` (and the line break it inserted is removed). `mod:prompt-editor` `escape` closes and keeps the draft. `herdr-app ls` doesn't list mod panes.
- prompt-editor text matches the terminal: `settings()` font_family/font_size, weight 500, and colour `theme().terminal_foreground` (`theme().foreground` is the UI's near-white, not the terminal's). A reopened draft puts the cursor at the end; Ctrl+G with the editor open focuses the pane then runs `prompt-editor.focus`. The Editor has no cursor shape/blink option.

## Tourist (mods/tourist)

Guided code tours and PR reviews, from CodeyPacker/herdr-mods `tourist/` at `c171a78`. Local patch: `loadPR` in `pr.js` runs the PR fetch with `exec` directly (120 s timeout) and puts git's last error lines in the "Could not fetch PR" message.
Opened from the command palette ("Mod: Tourist", from its `mod.json` `palette`; my
Ctrl+Shift+P `mods/palette` reads every mod's `palette` entries, like Herdr's own); no key (upstream's
`ctrl-shift-g` clashes with git-panel). Local patches, marked `LOCAL`; re-apply them when updating:
- Copilot CLI support (`agent.js` `askCopilot`, `constants.js` `COPILOT_TOOLS`/`COPILOT_FIX_TOOLS`,
  copilot first in `AGENTS`, `COPILOT_MODEL`: Claude Haiku 5.5, high effort). Detection falls back to `bash -lic "type -P"` because copilot lives under nvm.
- WSL mode (`wsl.js`): `exec` runs in the distro, so Windows paths go through `guest()`,
  worktrees live in `~/.local/share/tourist/worktrees`, URLs open with `explorer.exe`.
- GitHub goes through `gh`. Reviews, merges and fix pushes ask first; thread replies post on Enter.
  A PR tour leaves a `refs/tourist/pr-<n>` ref. The PR picker leaves out dependabot (`listPRs` uses a single `gh api graphql` search query with `-author:app/dependabot`),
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
- Jira (`jira.js`): the key in the PR title (after the gitmoji), else the branch, is read with
  `acli jira workitem view` while the PR loads. `withJira` adds it to every PR and branch prompt.
  The tour shows it as a clickable card; no key or acli means no ticket.
- Ticket fit (Quick summary with a ticket): `quickPrompt` asks for `fit: {status, additions}`, status
  `full-additions | full | partly | poor | wrong-ticket`, with definitions. `views/tour.js` `fitLine` draws
  "Ticket fit: X" above the summary with a drawn circle (ansi2 Full, ansi3 Partly, ansi1 Poor; 🤔 Wrong
  ticket). The summary itself: fit paragraph, "Outside the ticket:" / "Not done:" list, bullets, Watch out.
- `askCopilot` uses `--output-format=json` (not `-s`) piped through `grep` for `assistant.message` and
  `session.usage_checkpoint` lines only (raw deltas pass `readTextFile`'s 1 MiB cap). `plan.made` holds
  seconds, AI credits and step times (PR, Jira, diff, agent), shown under the summary. A Quick plan with no
  notes gets a "No note needed" stop per file. `loadPR` fetches alongside `gh pr view` when the list gave
  the base branch, and caches the gh login per machine.

## Mission-control radio & mod polling conventions

- Shared radio feed: `mods/my-tabs/radio.js` is the single producer when the topbar radio is enabled (`my-tabs` visible in `layout()` and toggled on via palette "Toggle topbar radio"). It publishes `shared("radio.owner")` (`{ active, at }`) and `shared("radio.feed")` (`{ entries, at }`). `mods/synth-scope` and `mods/agent-radio` consume `shared("radio.feed")` instead of running their own `hc read` loops, falling back to local polling only when `my-tabs` is absent or topbar radio is off. In `radio` mode, `synth-scope` uses a 1 s slow loop instead of 30 fps ticks.
- `mods/ci-strip/ci.js` caches `owner/repo` and `gh auth token` per machine and polls GitHub Actions REST (`?per_page=35`) directly via `fetch()` with `If-None-Match` (`ETag`); `304 Not Modified` responses trigger zero `cx.notify()` redraws and cost no REST rate-limit quota (falls back to `gh run list`).
- Polling/lifecycle conventions across custom mods: guard `init()` timers/spawns with `if (checking()) return;`, release watches/editor state in `close()`, keep `setShared`/`run`/network spawns out of `render()` (defer via `cx.timer.after(0, ...)`), and gate background timers on `window()?.visible` plus visibility in the active layout/tab (`ci-strip`, `jira-sprint`, `filetree`, `tourist`, `my-status`, `my-spaces`).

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
The per-mod "re-apply after updating" notes above still describe what each local change is for.
