import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { sync } from "./sync-mods.mjs";

const root = new URL("../", import.meta.url);
const read = path => readFileSync(new URL(path, root), "utf8");
const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z", "mods", "layouts"],
  { cwd: root, encoding: "utf8" }).split("\0").filter(path => path && existsSync(new URL(path, root)));
const manifests = files.filter(path => path.endsWith("/mod.json"));
const shipped = new Set([...read(".gitignore").matchAll(/^\/mods\/([^/]+)\/$/gm)].map(m => m[1]));
function requireFile(path) {
  const mod = /^mods\/([^/]+)\//.exec(path)?.[1];
  if (shipped.has(mod) && !existsSync(new URL(`mods/${mod}/`, root))) return;
  assert.ok(existsSync(new URL(path, root)), `Missing ${path}`);
}

test("isolated helper copies match their owners", async () => {
  assert.deepEqual(await sync(), [], "Run node tools/sync-mods.mjs --write after editing the owner");
});

test("personal layouts, mod imports and literal assets resolve", () => {
  function visit(node) {
    if (!node || typeof node !== "object") return;
    for (const mod of [node.mod, node.toast, node.terminal_menu]) if (typeof mod === "string") requireFile(`mods/${mod}/main.js`);
    for (const handler of node.link_handlers ?? []) requireFile(`mods/${handler}/link.js`);
    for (const asset of [node.image, node.preview]) if (typeof asset === "string") requireFile(asset);
    for (const child of Object.values(node)) visit(child);
  }
  for (const file of files) {
    if (/^layouts\/[^/]+\.json$/.test(file)) visit(JSON.parse(read(file)));
    if (!file.endsWith(".js")) continue;
    const source = read(file);
    for (const [, path] of source.matchAll(/from\s+["'](\.[^"']+\.js)["']/g)) {
      assert.ok(existsSync(new URL(path, new URL(file, root))), `${file} imports missing ${path}`);
    }
    for (const [, path] of source.matchAll(/["'`](mods\/[\w./-]+\.(?:svg|png|webp|jpg))["'`]/g)) requireFile(path);
  }
});

test("keybindings are unique within each scope, including before JSON parsing overwrites duplicates", () => {
  execFileSync("python3", ["-c", `
import json
def unique(pairs):
    seen = set()
    for key, _ in pairs:
        if key.lower() in seen:
            raise ValueError("Duplicate key: " + key)
        seen.add(key.lower())
    return dict(pairs)
with open("keys.json", encoding="utf8") as f:
    json.load(f, object_pairs_hook=unique)
`], { cwd: root });
});

test("key and palette actions target real mod handlers and Herdr commands", t => {
  const result = spawnSync(process.env.HERDR_APP || "herdr-app", ["commands"], { encoding: "utf8" });
  const native = new Map();
  if (!process.env.HERDR_APP && result.error?.code === "ENOENT") {
    t.diagnostic("Set HERDR_APP to validate built-in commands against the installed CLI");
  } else {
    assert.equal(result.status, 0, result.stderr || String(result.error));
    for (const cmd of JSON.parse(result.stdout.replaceAll("\r", ""))) native.set(cmd.name, cmd.args);
  }
  const handlers = new Map();
  function check(action, source) {
    const [name, value] = typeof action === "string" ? action.split(":") : [action.command];
    if (name === "send" || name === "terminal") return;
    const args = action.args ?? {};
    if (args.mod) requireFile(`mods/${args.mod}/main.js`);
    if (name === "mod.open") requireFile(`mods/${args.name ?? value}/main.js`);
    const [mod, verb] = name.split(".");
    if (["space", "tab", "pane", "terminal", "agent", "app", "mod", "overlay", "layout", "window"].includes(mod)) {
      if (!native.size) return;
      assert.ok(native.has(name), `${source}: unknown command ${name}`);
      for (const key of Object.keys(args)) assert.ok(native.get(name).some(a => a.name === key), `${source}: ${name} has no ${key}`);
      return;
    }
    if (!handlers.has(mod)) handlers.set(mod, read(`mods/${mod}/main.js`));
    const js = handlers.get(mod);
    assert.ok(js.includes("nextCommand(") && js.includes(JSON.stringify(verb)), `${source}: no handler for ${name}`);
  }
  for (const scope of Object.values(JSON.parse(read("keys.json")))) {
    for (const action of Object.values(scope)) check(action, "keys.json");
  }
  for (const file of manifests) {
    for (const entry of JSON.parse(read(file)).palette ?? []) check(entry, file);
  }
});
