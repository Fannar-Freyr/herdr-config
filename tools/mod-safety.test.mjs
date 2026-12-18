import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";

// Run the actual mod handlers with an in-memory Herdr document, never a live shell or PR.
const native = {
  "fs/promises": `export async function mkdir() {} export async function writeFile() {}
    export const { exists, unlink, readdir, readFile } = globalThis.host;`,
  herdr: `export const { spaces, panes, focused, agents, terminals, shared, setShared, run, exec, hc, openOverlay,
    readTextFile, writeTextFile, settings, home, appHome, checking, notify, theme, props, layout, keys,
    commands, layouts, themes, window, closeOverlay, nextCommand, setAgentOrder, watchFolder } = globalThis.host;`,
  "gpui-kit": `export class View {} export class PathBuilder {}
    export const div = () => new Proxy({}, { get: (target, key, el) => () => el }), svg = div, image = div;`,
  "gpui-base": `export { div as v_flex, div as h_flex } from "gpui-kit";
    export const EditorState = { new: ({value}) => ({ value: () => value, on() {} }) }, InputState = EditorState;
    export let Editor, Input, TextareaState, Textarea, TextView, v_virtual_list, VirtualListScrollHandle, Scrollbar,
      ScrollHandle, h_resizable, v_resizable, resizable_panel, Slider, SliderState, SliderTrack, SliderIndicator, SliderThumb;`,
};
let model, calls, storage, pending;
const cx = {
  notify() {}, sleep: async () => {}, focus_handle: () => ({}),
  spawn(fn) { pending.push(fn(cx)); },
};
async function drain() {
  while (pending.length) await Promise.all(pending.splice(0));
}
globalThis.host = {
  spaces: () => model.spaces, panes: () => model.panes, focused: () => model.focus,
  agents: () => model.agents, terminals: () => model.terminals,
  shared: k => model.shared[k], setShared: (k, v) => { model.shared[k] = v; },
  run: (...args) => calls.push(args), openOverlay: o => calls.push(["overlay", o.props]), closeOverlay() {},
  exec: (...args) => model.exec(...args), readTextFile: (...args) => model.read(...args),
  writeTextFile: (...args) => model.write(...args), notify: o => calls.push(["notify", o]),
  checking: () => !model.live, settings: () => ({ wsl: true }), home: () => "/home/test", appHome: () => "/config",
  exists: async path => model.files.has(path), unlink: async path => model.files.delete(path),
  readFile: async path => model.files.get(path),
  readdir: async path => [...model.files.keys()].filter(k => k.slice(0, k.lastIndexOf("/")) === path).map(k => k.split("/").pop()),
  themes: () => [...model.files.keys()].filter(k => k.startsWith("/config/themes/")).map(k => ({ name: k.split("/").pop().slice(0, -5) })),
  theme: () => ({}), layout: () => ({}), window: () => null, props: () => model.props ?? {}, keys: () => [], setAgentOrder: a => { model.order = a; },
  commands: () => [], layouts: () => model.layouts ?? [], hc: async args => { calls.push(args); return ok('{"address":"t2"}'); },
};
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k),
} });
registerHooks({
  resolve(name, context, next) {
    return Object.hasOwn(native, name) ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(native[name])}` } : next(name, context);
  },
});
const { SpaceLayouts, create } = await import("../mods/my-status/space-layouts.js");
const { machine } = await import("../mods/my-status/machine.js");
const { default: Sprint } = await import("../mods/jira-sprint/main.js");
const { default: Usage } = await import("../mods/ai-usage/main.js");
const { default: CiStrip } = await import("../mods/ci-strip/main.js");
const { openPrompt } = await import("../mods/my-status/prompt.js");
const { default: Prompt } = await import("../mods/prompt-editor/main.js");
const { default: Palette } = await import("../mods/palette/main.js");
const { default: Editor } = await import("../mods/file-editor/main.js");
const { default: Agents } = await import("../mods/my-agents/main.js");
const { default: Tourist } = await import("../mods/tourist/main.js");
const { AgentSession } = await import("../mods/tourist/agent.js");
const { default: Mission } = await import("../mods/mission-tui/main.js");
const { fetchRuns, runState } = await import("../mods/ci-strip/ci.js");
const { guard } = await import("../mods/git-panel/git-guard.js");
const { checkState } = await import("../mods/git-panel/checks.js");
const { freshness, threadCount, threads } = await import("../mods/git-panel/freshness.js");
const inbox = await import("../mods/git-panel/prs.js");
const { PullRequest } = await import("../mods/my-status/pr.js");
const { default: Card } = await import("../mods/pr-card/main.js");
const { default: Ports } = await import("../mods/ports/main.js");
const dev = await import("../mods/my-spaces/dev.js");
const { default: Diff } = await import("../mods/git-diff/main.js");

const ok = stdout => ({ code: 0, stdout, stderr: "" });
const document = root => JSON.stringify({ "herdr-app": { value: { spaces: [{ tabs: [{ id: "a", root }] }] } } });
beforeEach(() => {
  calls = []; pending = []; storage = new Map();
  model = {
    spaces: [{ id: "s", tabs: [{ id: "a", panes: 1 }] }],
    focus: { space: "s", tab: "a", pane: "p", terminal: "t1" },
    panes: [{ tab: "a", pane: "p", terminal: "t1", program: { shell: true } }],
    agents: [], terminals: [], shared: {},
    read: async () => null,
  };
});

const example = name => readFileSync(new URL(`machine.${name}.example.json`, import.meta.url), "utf8");

test("missing config preserves existing integrations; home and invalid settings cannot inherit work lookups", async () => {
  const legacy = await machine();
  assert.ok(legacy.jira && legacy.aiUsage && legacy.agent === "copilot");
  assert.equal(legacy.reviewTeams, undefined);
  model.read = async () => '{"profile":"home","ciRepo":"/personal/repo"}';
  const home = await machine();
  assert.equal(home.agent, "pi");
  assert.deepEqual(home.reviewTeams, []);
  assert.equal(home.jira, false);
  assert.equal(home.aiUsage, false);
  for (const raw of ["{", "null", '{"profile":"hom"}', '{"jira":"false"}', '{"agent":"pi; other"}', '{"ciRepo":"relative"}']) {
    model.read = async () => raw;
    const cfg = await machine();
    assert.match(cfg.error, /machine.local.json/);
    assert.ok(!cfg.jira && !cfg.aiUsage && !cfg.agent && !cfg.ciRepo);
  }
});

test("the preferred layout and agent are explicit palette actions; only @agent follows the machine", async () => {
  const profiles = { dev: { type: "row", children: [{ run: "@agent" }, { run: "copilot" }, { run: "npm start" }] } };
  for (const [name, agent, layout] of [["home", "pi", "local-home"], ["work", "copilot", "work"]]) {
    model.read = async path => path === "/config/machine.local.json" ? example(name) : JSON.stringify({ profiles });
    model.layouts = [layout];
    const palette = new Palette();
    palette.config = await machine();
    const entries = palette.commandEntries();
    assert.deepEqual(entries.find(e => e.args?.argv)?.args.argv, [agent]);
    const preferred = entries.filter(e => e.command === "layout.switch");
    assert.equal(preferred.length, 1);
    assert.equal(preferred[0].args.name, layout);
    assert.match(preferred[0].about, /Preferred/);
    const layouts = new SpaceLayouts();
    const { profile: launch } = await layouts.launchProfile("dev");
    assert.deepEqual(launch.children.map(p => p.run), [agent, "copilot", "npm start"]);
    assert.deepEqual((await layouts.load()).data.profiles, profiles);
  }
  assert.deepEqual(calls, []);
});

test("home starts no Sprint, CI or usage polling even with work panels in the layout", async () => {
  model.live = true;
  model.read = async () => example("home");
  model.exec = async cmd => calls.push(cmd);
  const context = { ...cx, timer: { every: () => calls.push("poll") } };
  for (const panel of [new Sprint(), new CiStrip(), new Usage(), new Usage()]) {
    panel.init({}, context);
    await drain();
    panel.render(context);
    if (panel instanceof Usage) model.props = { weekly: true };
  }
  assert.deepEqual(calls, []);
});

test("Mission uses the configured runtime and derives its script from appHome", async () => {
  const widget = new Mission();
  widget.config = { node: "/custom runtime/node" };
  widget.spawnFresh(cx);
  await drain();
  assert.deepEqual(calls[0].slice(-3), ["--", "/custom runtime/node", "/config/tools/mission-tui/app.ts"]);
});

test("a concurrent tab and a mismatched returned terminal cannot become the layout target", async () => {
  model.spaces.unshift({ id: "other", tabs: [{ id: "b" }] });
  model.panes.unshift({ tab: "b", pane: "q", terminal: "t2" });
  let made = { tab: "b", terminal: "t2" };
  model.exec = async cmd => ok(cmd === "wslpath" ? "/app.exe" : JSON.stringify(made));
  const make = () => create("tab.new", { space: "s" }, cx);
  await assert.rejects(make(), /verify/);
  made = { tab: "a", terminal: "t2" };
  await assert.rejects(make(), /verify/);
  made = { tab: "a", terminal: "t1" };
  assert.deepEqual(await make(), made);
});

test("replacement requires selection and confirmation, and capture ignores remote ID collisions", async () => {
  const palette = new Palette();
  model.shared["spaceLayouts.profiles"] = { names: ["dev"] };
  palette.mode = "save";
  for (const value of ["", "dev"]) {
    palette.input = { value: () => value };
    palette.saveChoices();
    palette.choose(palette.list[palette.at], cx);
    assert.equal(model.shared["spaceLayouts.request"], undefined);
  }
  palette.move(1, cx);
  palette.choose(palette.list[palette.at], cx);
  assert.equal(model.shared["spaceLayouts.request"].name, "dev");
  model.panes[0].name = "local";
  model.panes.push({ tab: "remote/a", pane: "remote/p", name: "wrong" });
  model.read = async path => path.endsWith("docs.json") ? document({ type: "block", id: "p" }) : '{"profiles":{"dev":{}}}';
  let saved;
  model.write = async (_, text) => { saved = JSON.parse(text); };
  const layouts = new SpaceLayouts();
  await layouts.capture("dev");
  assert.equal(saved, undefined);
  layouts.command(calls.at(-1)[1].command.name.slice("my-status.".length), cx);
  await drain();
  assert.equal(saved.profiles.dev.name, "local");
});

test("Apply here warns before closing mod panes", async () => {
  model.panes.push({ pane: "e", tab: "a", mod: "file-editor" });
  model.read = async () => '{"default":"dev","profiles":{"dev":{}}}';
  await new SpaceLayouts().here({}, cx);
  assert.match(calls[0][1].detail, /file-editor/);
});

test("a failed hc send leaves the resume queued until successful delivery", async () => {
  const layouts = new SpaceLayouts();
  layouts.park("s", ["session"]);
  model.read = async () => '{"default":"dev","profiles":{"dev":{"run":"copilot"}}}';
  let code = 1;
  model.exec = async (cmd, args) => {
    if (cmd === "python3") return ok('{"session":"free"}');
    assert.equal(args.at(-1), "copilot --resume=session");
    return { code, stderr: "not delivered" };
  };
  await assert.rejects(layouts.handle({ op: "apply" }, cx), /not delivered/);
  assert.deepEqual(layouts.parked().s, ["session"]);
  code = 0;
  await layouts.handle({ op: "apply" }, cx);
  assert.equal(layouts.parked().s, undefined);
});

test("Ctrl+G distinguishes local t1, remote t1 and two prompts in one tab", async () => {
  model.agents = [{ address: "remote/t1", app: "copilot", pane: "remote/p" }];
  openPrompt(cx);
  assert.equal(calls[0][0], "terminal.send_key");
  model.agents.push({ address: "t1", tab: "a", app: "copilot", pane: "p" });
  model.panes.push(...["first", "second"].map(pane => ({ tab: "a", pane, mod: "prompt-editor" })));
  model.read = async () => document({ children: ["first", "second"].map((id, i) =>
    ({ id, content: { mod: "prompt-editor", props: { terminal: i ? "t1" : "t2" } } })) });
  openPrompt(cx);
  await drain();
  assert.deepEqual(calls[1], ["pane.focus", { pane: "second" }]);
  const editor = new Prompt();
  editor.target = "t1";
  model.focus.pane = "first";
  editor.leave();
  assert.deepEqual(calls.at(-1), ["pane.close", { pane: "second" }]);
});

test("a remote prompt sends only to its own live agent and never to the shell left behind", async () => {
  model.focus = { tab: "host/a", pane: "host/e" };
  model.panes.push({ tab: "host/a", pane: "host/e", mod: "prompt-editor" }, { tab: "host/a", pane: "host/p", terminal: "host/t1" });
  model.shared["prompt.targets"] = { "host/e": { terminal: "host/t1", app: "copilot" } };
  model.exec = async (_, args, opts) => { calls.push([opts.on, ...args.slice(-2)]); return ok(""); };
  const editor = new Prompt();
  editor.target = "host/t1";
  editor.state = { value: () => "details" };
  editor.send(cx);
  assert.equal(calls.pop()[0], "notify");
  model.agents.push({ address: "host/t1", tab: "host/a", app: "copilot" });
  editor.send(cx);
  await drain();
  assert.deepEqual(calls[0], ["host", "t1", "details"]);
  assert.deepEqual(calls.at(-1), ["pane.close", { pane: "host/e" }]);
});

test("navigation focuses kept helpers and peeks at blocked helpers without panes", () => {
  model.agents = [{ address: "t1", pane: "p", status: "working" }, { address: "t2", pane: "q", status: "working" }];
  model.terminals = [{ address: "t2", parent: "t1", state: "live" }, { address: "t3", parent: "t2", state: "live", status: "blocked" }];
  const sidebar = new Agents();
  sidebar.init({}, cx);
  sidebar.render(cx);
  assert.deepEqual(model.order, ["t1", "t2"]);
  sidebar.cycle();
  assert.deepEqual(calls.pop(), ["pane.focus", { pane: "q" }]);
  model.focus.terminal = "t2";
  sidebar.cycle();
  assert.deepEqual(calls.pop(), ["terminal.peek", { terminal: "t3" }]);
  assert.equal(sidebar.attention.address, "t3");
});

test("Mission ignores exited widgets and starts recovery when none are live", () => {
  const widget = new Mission();
  model.terminals = ["exited", "live"].map((state, i) => ({ state, address: `t${i}`, labels: { "herdr.widget": "mission-tui" } }));
  assert.equal(widget.findRunning(), "t1");
  model.terminals.pop();
  widget.spawnFresh = () => calls.push("start");
  widget.ensureTerminal(cx);
  assert.deepEqual(calls, ["start"]);
});

test("CI links use the Actions page for both REST and CLI results", async t => {
  const url = "https://github.com/example/demo/actions/runs/1";
  model.exec = async cmd => ok(cmd === "git" ? "https://github.com/example/demo.git" : "fixture");
  t.mock.method(globalThis, "fetch", async () => Response.json({ workflow_runs: [{ url: "api", html_url: url }] }));
  assert.equal((await fetchRuns("/demo")).runs[0].url, url);
  model.exec = async cmd => cmd === "git" ? { code: 1 } : ok(JSON.stringify([{ url }]));
  assert.equal((await fetchRuns("/other")).runs[0].url, url);
});

test("dev controls prefer live folders and ask before starting after failed fetch", async () => {
  model.panes[0].cwd = "/live";
  assert.equal(dev.place({ ...model.spaces[0], folder: "/old" }, model.panes), "/live");
  model.exec = async () => ({ code: 1, stdout: "0" });
  dev.startMain("/live", null, cx);
  await drain();
  assert.equal(dev.look("/live", null, cx).behind, "unknown");
});

test("Ports retries failed discovery and refreshes real scripts after branch and manifest changes", async t => {
  let now = Date.now(), branch = "main", script = "dev", offline = true;
  t.mock.method(Date, "now", () => now);
  const ports = new Ports();
  ports.init();
  model.live = true;
  Object.assign(model.spaces[0], { active: true, folder: "/app" });
  model.exec = async () => offline ? { code: 1, stdout: "" } : ok(`/app\t/app/.git\t${branch}\n`);
  model.read = async () => script ? JSON.stringify({ config: { start: true }, scripts: { [script]: "bun index.ts" } }) : "{";
  const refresh = async () => {
    ports.rows(cx); await drain();
    ports.rows(cx); await drain();
    return ports.rows(cx);
  };
  assert.ok((await refresh()).own.failed);
  offline = false; now += 11000;
  assert.equal((await refresh()).list[0].script, "dev");
  script = "test"; now += 31000;
  assert.deepEqual((await refresh()).list, []);
  branch = "topic"; script = "start"; now += 30000;
  assert.equal((await refresh()).list[0].main, "topic");
  script = "dev"; dev.refresh();
  assert.equal((await refresh()).list[0].script, "dev");
  script = null; now += 31000;
  assert.deepEqual((await refresh()).list, []);
});

test("dev detection isolates machines and ignores a late read after manual refresh", async () => {
  model.live = true;
  const old = Promise.withResolvers();
  model.read = () => old.promise;
  dev.script("/repo", null, cx);
  await Promise.resolve();
  dev.refresh();
  model.read = async (_, { on }) => on ? null : '{"scripts":{"start":"run","dev":"serve"}}';
  dev.script("/repo", null, cx);
  dev.script("/repo", "remote", cx);
  old.resolve('{"scripts":{"dev":"old"}}');
  await drain();
  assert.equal(dev.script("/repo", null, cx), "start");
  assert.equal(dev.script("/repo", "remote", cx), null);
});

test("Git writes reject a changed checkout, operation or branch", async () => {
  const git = async () => ok("refs/heads/other");
  for (const [probe, reason] of [["/elsewhere", /same Git checkout/], ["/repo\n/git\n/common\nMERGE_HEAD", /Merge in progress/], ["/repo\n/git\n/common", /branch changed/]]) {
    model.exec = async () => ok(probe);
    assert.match(await guard("/repo", null, git, { branch: "main" }), reason);
  }
});

test("workflow and PR checks normalize both APIs without losing strip cancellation", () => {
  assert.equal(runState("completed", "cancelled"), "cancelled");
  assert.equal(checkState({ status: "COMPLETED", conclusion: "CANCELLED" }), "fail");
  assert.equal(checkState({ state: "ERROR" }), "fail");
  assert.equal(checkState({ status: "COMPLETED", conclusion: "NEUTRAL" }), "pass");
  assert.equal(checkState({ state: "EXPECTED" }), "running");
});

test("a truncated or unavailable thread list is never a confirmed zero", () => {
  const nodes = Array.from({ length: 100 }, () => ({ isResolved: true }));
  assert.equal(threadCount(threads({ nodes, totalCount: 100 })), "0");
  assert.equal(threadCount(threads({ nodes, totalCount: 101 })), "?");
  assert.equal(threadCount(threads(null)), "?");
  nodes[2].isResolved = false;
  assert.equal(threadCount(threads({ nodes, totalCount: 101 })), "1+");
});

test("refresh all supersedes an inbox request and preserves the last successful snapshot on failure", async () => {
  const on = "review", old = Promise.withResolvers();
  model.read = async () => null;
  const result = title => ok(JSON.stringify({ data: { mine: { nodes: [{ number: 3, title, repository: { nameWithOwner: "a/b" },
    reviewThreads: { totalCount: 110, nodes: [] } }] }, review: { nodes: [] } } }));
  const queue = [old.promise, result("new"), { code: 1, stderr: "offline" }];
  model.exec = async (_, args) => args[0] === "auth" ? { code: 1 } : queue.shift();
  const first = inbox.fetch(on, inbox.start(on));
  await new Promise(resolve => setImmediate(resolve));
  model.shared["prs.refresh"] = 1;
  assert.ok(inbox.due(on, Date.now()));
  const next = inbox.start(on);
  assert.equal(inbox.start(on), null);
  await inbox.fetch(on, next);
  old.resolve(result("old"));
  await first;
  assert.equal(inbox.get(on).data.mine[0].title, "new");
  assert.equal(model.shared["git-panel.prs"].items["a/b#3"].incomplete, true);
  await inbox.fetch(on, inbox.start(on));
  const last = inbox.get(on);
  assert.equal(last.success, next.success);
  assert.equal(freshness(last.success, last.error).stale, true);
  assert.equal(model.shared["git-panel.prs"].stale, true);
});

test("refresh all bypasses the status and open hover card caches; failed reads keep successful times", async () => {
  const bar = new PullRequest(), card = new Card(), where = { cwd: "/repo", on: null };
  const pr = { url: "https://github.com/a/b/pull/1", state: "OPEN", headRefOid: "abc", oid: "abc",
    reviewThreads: { nodes: [], totalCount: 102 } };
  model.exec = async (_, args) => {
    if (model.offline) return { code: 1, stderr: "offline" };
    if (args[0] === "pr") return ok(JSON.stringify(pr));
    if (args[0] !== "api") return { code: 1 };
    return ok(JSON.stringify({ data: { repository: { pullRequests: { nodes: [pr] } } } }));
  };
  const refresh = async () => { bar.tick(where, "work", cx); card.sync(pr, null, cx); await drain(); };
  await refresh();
  assert.equal(bar.data.incomplete, true);
  const at = bar.data.success, details = card.at;
  model.offline = true;
  await refresh();
  assert.ok(!bar.data.stale && !card.error);
  model.shared["prs.refresh"] = 2;
  await refresh();
  assert.ok(bar.data.stale && card.error);
  assert.equal(bar.data.success, at);
  assert.equal(card.at, details);
});

test("theme cleanup only removes owned, unchanged, unreferenced previews and keeps real installs", async () => {
  const p = new Palette(), path = name => `/config/themes/${name}.json`;
  model.files = new Map([["/config/settings.json", "{}"], [path("existing"), "{}"], [path("herdr-preview-foreign"), "{}"]]);
  model.write = async (file, text, expected) => {
    assert.equal(expected, null);
    assert.equal(model.files.has(file), false);
    model.files.set(file, text);
  };
  p.originalPicks = {}; p.installing = new Map();
  p.library = new Map(["existing", "new", "used", "edited", "foreign"].map(name => [name, { name, text: "{}" }]));
  for (const name of ["new", "used", "edited"]) assert.equal(await p.install(name, false, cx), `herdr-preview-${name}`);
  assert.equal(await p.install("new", true, cx), "new");
  model.files.set(path("herdr-preview-edited"), '{"edited":true}');
  model.files.set("/config/layouts/.state/home.json", "{");
  await p.sweep();
  assert.ok(model.files.has(path("herdr-preview-new")));
  model.files.set("/config/layouts/.state/home.json", '{"theme":{"light":"herdr-preview-used"}}');
  await p.sweep();
  assert.ok(!model.files.has(path("herdr-preview-new")));
  for (const name of ["new", "existing", "herdr-preview-used", "herdr-preview-edited", "herdr-preview-foreign"]) {
    assert.ok(model.files.has(path(name)), name);
  }
});

test("a PR changing again during confirmation requires another warning", async () => {
  const v = new Tourist();
  v.git = { root: "/repo" };
  v.pr = { repo: "test/demo", number: 1, headOid: "a".repeat(40) };
  v.review = { phase: "editing", cursor: 1, confirm: true };
  v.comments = []; v.summaryInput = { value: () => "" }; v.leaveBox = () => {};
  for (const head of ["b".repeat(40), "c".repeat(40)]) {
    model.exec = async () => ok(head);
    v.postReview(cx);
    await drain();
    assert.equal(v.review.changedHead, head);
    assert.equal(v.review.confirm, true);
  }
});

test("resumed Tourist questions remain review-only even with legacy write options", async () => {
  for (const [agent, restriction] of [["copilot", /--deny-tool=write/], ["claude", /dontAsk/], ["codex", /sandbox_mode="read-only"/]]) {
    const session = new AgentSession(agent, "/repo", { write: true });
    session.id = "existing";
    let prompt, command;
    model.write = async (_, text) => { prompt = text; };
    session.runJob = async (_, script) => { command = script; throw new Error("intercepted"); };
    await assert.rejects(session.ask("Explain this change"), /intercepted/);
    assert.match(prompt, /Never edit files/);
    assert.match(command, restriction);
    assert.doesNotMatch(command, /workspace-write|--allow-tool=write/);
  }
});

test("closing mid-save reconciles the completed write and preserves later native edits", async () => {
  let release, text = "saving";
  model.write = () => new Promise(resolve => { release = resolve; });
  const editor = new Editor();
  editor.init({}, cx);
  const doc = { path: "/a.txt", side: editor.cur, base: "old", text, state: { value: () => text }, dirty: true };
  editor.docs.push(doc);
  editor.save(doc, cx);
  text = "later";
  await editor.close();
  release();
  await drain();
  model.read = async () => "saving";
  const restored = new Editor();
  restored.measure = restored.head = () => {};
  restored.init({}, cx);
  await drain();
  const d = restored.docs[0];
  assert.equal(d.state.value(), "later");
  assert.equal(d.base, "saving");
  assert.ok(d.dirty && d.recovered && !d.notice);
});

test("switching working files never paints an old parsed diff", async () => {
  const viewer = new Diff();
  viewer.req = { source: { kind: "work" } };
  viewer.remember = () => {};
  viewer.docCache = new Map([["old", {}]]);
  viewer.docCacheKey = () => "old";
  viewer.scroll = { scroll_to_item() {} };
  viewer.open = async () => { viewer.doc = "fresh"; };
  viewer.select({ group: "unstaged", path: "a" }, cx);
  await drain();
  assert.equal(viewer.doc, "fresh");
});
