import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, hc, settings, theme, checking, shared, layout, focused, window as app } from "herdr";

const POLL_MS = 3000;

function hasSharedRadio() {
  if (shared("radio.owner")?.active !== true) return false;
  const walk = (n) => {
    if (!n || typeof n !== "object" || n.hidden) return false;
    if (n.content?.mod === "my-tabs") return true;
    return (n.children ?? []).some(walk);
  };
  return walk(layout());
}

const alpha = (hex, a) =>
  `${String(hex).slice(0, 7)}${Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0")}`;

function callsign(spaceName) {
  const raw = String(spaceName || "SYS").trim();
  if (!raw) return "SYS";
  const words = raw.replace(/[^a-zA-Z0-9\s_-]/g, "").split(/[\s_-]+/).filter(Boolean);
  if (words.length >= 2) return `${words[0].slice(0, 4)}-${words[1].slice(0, 4)}`.toUpperCase().slice(0, 10);
  return (words[0] || "SYS").slice(0, 10).toUpperCase();
}

function spaceColorKey(spaceId) {
  let h = 0;
  const s = String(spaceId || "");
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h) % 3;
}

function cleanLine(s) {
  return String(s || "")
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/[\r\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function pickFile(text) {
  const m = text.match(/([A-Za-z0-9_.-]+\.(?:tsx|ts|jsx|js|css|scss|json|rs|py|go|md|html))/);
  return m ? m[1] : null;
}

function pick(lastPick, cat, variants) {
  const prev = lastPick.get(cat) ?? -1;
  let idx = Math.floor(Math.random() * variants.length);
  if (variants.length > 1 && idx === prev) idx = (idx + 1) % variants.length;
  lastPick.set(cat, idx);
  return variants[idx];
}

function classify(agent, text, lastPick) {
  const lines = String(text || "").split("\n").map(cleanLine).filter(Boolean);
  const tail = lines.slice(-14);
  const joined = tail.join("\n");
  const lastLine = [...tail].reverse().find((l) => l.length > 4 && !/^[❯>$#─━═\-\s]+$/.test(l)) || agent.title || agent.status;

  if (agent.status === "blocked") {
    return {
      key: "blocked",
      role: "OVERLORD",
      severity: "warn",
      text: pick(lastPick, "blocked", [
        "Crew awaiting executive clearance on sector terminal.",
        "Airlock interlock engaged. Standing by for commander sign-off.",
        "Launch keys turned. Requesting final authorization from Flight Director.",
        "Orbital burn paused at T-minus hold. Human override required.",
        "Deck crew holding at yellow alert pending command approval.",
      ]),
    };
  }

  const errMatch = joined.match(/(error TS\d+|SyntaxError|TypeError|Build failed|Failed to compile|check failed)/i);
  if (errMatch) {
    const n = (joined.match(/error\s+TS\d+|Error:/gi) || []).length || 1;
    const unit = n === 1 ? "anomaly" : "anomalies";
    const file = pickFile(joined);
    return {
      key: `err:${file || errMatch[1]}`,
      role: "WARNING",
      severity: "err",
      text: file
        ? pick(lastPick, "err-file", [
            `Hull breach detected in ${file} (${n} ${unit}).`,
            `Telemetry fault on ${file} — ${n} structural ${unit} flagged.`,
            `Master alarm! Type-integrity drop in ${file} (${n} ${unit}).`,
            `Thermal spike in ${file}. Isolating ${n} compiler ${unit}.`,
            `Guidance lock lost on ${file} (${n} ${unit} on scope).`,
          ])
        : pick(lastPick, "err-gen", [
            `Hull breach detected in build telemetry (${n} ${unit}).`,
            `Main bus voltage drop — ${n} compiler ${unit} reported.`,
            `Master caution lit. ${n} ${unit} tripping pre-flight checks.`,
            `Abort sequence triggered: ${n} unresolved ${unit} in bay.`,
          ]),
    };
  }

  if (/\b(\d+\s+passed|all tests passed|check passed|PASS\s+\S+)\b/i.test(joined)) {
    return {
      key: "pass",
      role: "GUIDANCE",
      severity: "ok",
      text: pick(lastPick, "pass", [
        "All green across the board. Trajectory nominal.",
        "Telemetry clean. Every subsystem reporting five-by-five.",
        "Pre-flight diagnostics passed. Cleared for orbital insertion.",
        "Zero drift on guidance gyros. Checksum verified nominal.",
        "All range stations report go. Holding steady on flight path.",
      ]),
    };
  }

  const buildLine = [...tail].reverse().find((l) => /\b(npm run build|pnpm build|yarn build|tsc|vite build|cargo (build|check)|herdr-app check)\b/i.test(l));
  if (buildLine) {
    return {
      key: "build",
      role: "ENG",
      severity: "info",
      text: pick(lastPick, "build", [
        "Igniting main thrusters. Holding breath for type-check telemetry...",
        "Spinning up compiler turbines. Monitoring chamber pressure...",
        "Running full static-fire test on the bundle assembly...",
        "Pressurizing fuel manifolds for cold-start compilation...",
        "Engaging verification rig. Watching for redline harmonics...",
      ]),
    };
  }

  const gitLine = [...tail].reverse().find((l) => /\bgit\s+(diff|status|log|show)\b/i.test(l));
  if (gitLine) {
    const stat = joined.match(/(\d+)\s+insertions?|\+(\d+)\s+-\d+/);
    const count = stat ? (stat[1] || stat[2]) : null;
    return {
      key: "git",
      role: "AUDITOR",
      severity: "info",
      text: count
        ? pick(lastPick, "git-n", [
            `Inspecting structural welds across ${count} modified lines.`,
            `Running ultrasonic scan over ${count} fresh hull seams.`,
            `Cross-checking manifest deltas across ${count} patched lines.`,
            `Verifying bulkhead tolerances on ${count} incoming changes.`,
          ])
        : pick(lastPick, "git-gen", [
            "Inspecting structural welds across sector diff.",
            "Auditing flight recorder against local working tree.",
            "Comparing current hull geometry to upstream baseline.",
            "Scanning staged cargo manifest for stray rivets.",
          ]),
    };
  }

  const editLine = [...tail].reverse().find((l) => /\b(Edit|Edited|Write|Create|Updated)\b.*\.(tsx|ts|jsx|js|css|scss|json|rs|py|go|md)/i.test(l));
  if (editLine) {
    const file = pickFile(editLine) || "target module";
    return {
      key: `edit:${file}`,
      role: "FLIGHT",
      severity: "info",
      text: pick(lastPick, "edit", [
        `Performing delicate hull surgery on ${file}.`,
        `Re-wiring avionics harness inside ${file}.`,
        `Splicing fresh logic conduits into ${file}.`,
        `Patching micro-fractures along ${file} bulkhead.`,
        `Calibrating thruster trim tables in ${file}.`,
        `Hot-swapping guidance module ${file} under live load.`,
      ]),
    };
  }

  const grepLine = [...tail].reverse().find((l) => /\b(grep|rg|Search|Glob|Find)\b/i.test(l));
  if (grepLine) {
    const qm = grepLine.match(/["'`]([^"'`]{2,28})["'`]/);
    return {
      key: `grep:${qm ? qm[1] : "sector"}`,
      role: "CAPCOM",
      severity: "info",
      text: qm
        ? pick(lastPick, "grep-q", [
            `Sweeping sectors for all traces of "${qm[1]}"...`,
            `Active sonar ping locked on signature "${qm[1]}"...`,
            `Running wide-band radar sweep for "${qm[1]}" across decks...`,
            `Triangulating transponder echoes matching "${qm[1]}"...`,
            `Deep-scanning bulkheads for "${qm[1]}" references...`,
          ])
        : pick(lastPick, "grep-gen", [
            "Sweeping sectors for matching telemetry signatures...",
            "Active sonar ping out. Listening for symbol echoes...",
            "Scanning upper and lower decks for target coordinates...",
            "Running spectral sweep across repository sectors...",
          ]),
    };
  }

  const readLines = tail.filter((l) => /\b(Read|View|Viewed|cat|Inspecting)\b/i.test(l));
  if (readLines.length > 0) {
    const n = Math.max(1, readLines.length);
    const file = pickFile(readLines[readLines.length - 1]);
    return {
      key: `read:${file || n}`,
      role: "INTEL",
      severity: "info",
      text: n > 1
        ? pick(lastPick, "read-n", [
            `Absorbing ${n} schematics. Situational awareness rising.`,
            `Ingesting ${n} deck blueprints. Mapping dependency corridors.`,
            `Cross-referencing ${n} flight manuals for entry vector.`,
            `Downloading ${n} sector dossiers into navigation core.`,
          ])
        : pick(lastPick, "read-1", [
            `Absorbing ${file || "sector schematic"}. Situational awareness rising.`,
            `Studying ${file || "hull blueprint"} under high-gain scope.`,
            `Decoding wiring diagrams in ${file || "local module"}.`,
            `Pulling structural telemetry from ${file || "target sector"}.`,
          ]),
    };
  }

  if (agent.status === "done") {
    return {
      key: "done",
      role: "GUIDANCE",
      severity: "ok",
      text: pick(lastPick, "done", [
        "Mission objective secured. Holding station in orbit.",
        "Burn complete. Thrusters cut, drifting in parking orbit.",
        "Payload deployed cleanly. Returning control to flight deck.",
        "Task cycle concluded. Standing by for next vector.",
        "Touchdown confirmed. Telemetry logs sealed.",
      ]),
    };
  }

  if (agent.status === "working") {
    return {
      key: `work:${lastLine.slice(0, 24)}`,
      role: "CAPCOM",
      severity: "info",
      text: pick(lastPick, "work", [
        "Active burn in progress. Monitoring guidance telemetry...",
        "Computing orbital solution across local subsystems...",
        "Mid-course correction underway. Holding attitude lock...",
        "Crunching flight dynamics on auxiliary co-processor...",
        "Telemetry stream hot. Crew executing checklist sequence...",
        "Vectoring through sector tasks. Signal-to-noise nominal...",
      ]),
    };
  }

  return null;
}

export default class AgentRadio extends View {
  init(_props, cx) {
    this.lastPick = new Map();
    this.lastByAgent = new Map();
    this.polling = false;
    this.current = {
      callsign: "SYS",
      colorKey: 0,
      role: "DEEP SPACE",
      severity: "idle",
      text: "All channels quiet. Monitoring background radiation.",
    };
    if (checking()) return;
    cx.timer.every(POLL_MS, (cx) => this.poll(cx));
    this.poll(cx);
  }

  poll(cx) {
    if (this.polling || app()?.visible === false || (this.drawnIn && this.drawnIn !== focused()?.tab) || hasSharedRadio()) return;
    this.polling = true;
    cx.spawn(async (cx) => {
      try {
        const list = agents();
        const active = list
          .filter((a) => a.status === "working" || a.status === "blocked" || a.status === "done")
          .sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0))
          .slice(0, 3);

        if (active.length === 0) {
          if (this.current.role !== "DEEP SPACE") {
            this.current = {
              callsign: "SYS",
              colorKey: 0,
              role: "DEEP SPACE",
              severity: "idle",
              text: pick(this.lastPick, "idle", [
                "All channels quiet. Monitoring background radiation.",
                "Carrier silent. Listening to cosmic microwave static.",
                "All bays dark. Sonar sweeping empty water.",
                "Zero active burns. Holding low-power watch mode.",
              ]),
            };
            cx.notify();
          }
          return;
        }

        for (const ag of active) {
          let output = "";
          try {
            const res = await hc(["read", ag.address, "--lines", "18"]);
            output = res?.stdout || "";
          } catch {
            output = "";
          }

          const prev = this.lastByAgent.get(ag.address) || { key: null, repeat: 0 };
          let d = classify(ag, output, this.lastPick);
          if (!d) continue;

          if (prev.key === d.key) {
            prev.repeat++;
            if (prev.repeat === 3 && ag.status === "working") {
              d = {
                key: `loop:${d.key}`,
                role: "FLIGHT",
                severity: "warn",
                text: pick(this.lastPick, "loop", [
                  "Guidance computer is arguing with itself. Standing by...",
                  "Autopilot oscillating on same waypoint. Holding breath...",
                  "Navigation loop detected — recalculating approach vector...",
                  "Crew running third pass over the same circuit breaker...",
                ]),
              };
            } else {
              this.lastByAgent.set(ag.address, prev);
              continue;
            }
          } else {
            this.lastByAgent.set(ag.address, { key: d.key, repeat: 1 });
          }

          this.current = {
            callsign: callsign(ag.space_name),
            colorKey: spaceColorKey(ag.space),
            role: d.role,
            severity: d.severity,
            text: d.text,
          };
          cx.notify();
          break;
        }
      } finally {
        this.polling = false;
      }
    });
  }

  render() {
    this.drawnIn = focused()?.tab ?? this.drawnIn;
    const t = theme();
    const mono = settings().font_family ?? "JetBrains Mono";
    const item = (hasSharedRadio() && shared("radio.feed")?.current) || this.current;
    const active = item.severity !== "idle";

    const spaceColors = [t.ansi14 ?? t.ansi6 ?? t.accent, t.ansi13 ?? t.ansi5 ?? t.accent, t.ansi11 ?? t.ansi3 ?? t.accent];
    const sc = active ? spaceColors[item.colorKey % 3] : t.dim;
    const rc =
      item.severity === "err" ? (t.blocked ?? t.ansi9 ?? t.accent)
      : item.severity === "warn" ? (t.ansi11 ?? t.ansi3 ?? t.accent)
      : item.severity === "ok" ? (t.done ?? t.ansi10 ?? t.accent)
      : item.severity === "idle" ? t.dim
      : t.accent;

    return h_flex().size_full().min_w(0).px(10).gap(6).items_center().justify_center()
      .bg(t.background).border_b(1).border_color(t.border)
      .child(h_flex().max_w_full().min_w(0).gap(6).items_center()
        .child(div().size(5).flex_none().rounded_full().bg(active ? rc : t.dim)
          .loop("opacity", { from: 0.3, to: 1, period: active ? 1000 : 2600 }))
        .child(div().flex_none().font_family(mono).text_size(10).font_semibold().text_color(sc)
          .child(`[${item.callsign}]`))
        .child(div().flex_none().font_family(mono).text_size(10).font_semibold().text_color(rc)
          .child(`${item.role}:`))
        .child(div().min_w(0).truncate().font_family(mono).text_size(10)
          .text_color(active ? t.muted : t.dim)
          .child(item.text)));
  }
}
