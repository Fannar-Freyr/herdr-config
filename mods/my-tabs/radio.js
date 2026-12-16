import { agents, hc, setShared, window as app } from "herdr";

export const POLL_MS = 3000;
const MAX_LOG = 18;

function nowStamp() {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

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
      raw: lastLine,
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
      raw: tail.find((l) => /error|failed/i.test(l)) || lastLine,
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
      raw: [...tail].reverse().find((l) => /passed|PASS/i.test(l)) || lastLine,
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
      raw: buildLine,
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
      raw: gitLine,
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
      raw: editLine,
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
      raw: grepLine,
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
      raw: readLines[readLines.length - 1],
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
      raw: lastLine,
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
      raw: lastLine,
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

export function createRadioState() {
  const initial = {
    id: 1,
    time: nowStamp(),
    callsign: "SYS",
    colorKey: 0,
    role: "DEEP SPACE",
    severity: "idle",
    text: "All channels quiet. Monitoring background radiation.",
    raw: "No active agent transmissions",
    address: null,
  };
  return {
    lastPick: new Map(),
    lastByAgent: new Map(),
    polling: false,
    nextId: 2,
    log: [initial],
    current: initial,
  };
}

function pushRadio(state, entry) {
  if (state.log.length === 1 && state.log[0].role === "DEEP SPACE" && entry.role !== "DEEP SPACE") {
    state.log = [];
  }
  state.log.unshift(entry);
  if (state.log.length > MAX_LOG) state.log.length = MAX_LOG;
  state.current = state.log[0];
  setShared("radio.feed", { current: state.current, items: state.log.slice(0, MAX_LOG), seq: state.nextId });
}

export function pollRadio(state, cx) {
  if (state.polling || app()?.visible === false) return;
  state.polling = true;
  cx.spawn(async (cx) => {
    try {
      const list = agents();
      const active = list
        .filter((a) => a.status === "working" || a.status === "blocked" || a.status === "done")
        .sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0))
        .slice(0, 3);

      if (active.length === 0) {
        if (state.current.role !== "DEEP SPACE") {
          pushRadio(state, {
            id: state.nextId++,
            time: nowStamp(),
            callsign: "SYS",
            colorKey: 0,
            role: "DEEP SPACE",
            severity: "idle",
            text: pick(state.lastPick, "idle", [
              "All channels quiet. Monitoring background radiation.",
              "Carrier silent. Listening to cosmic microwave static.",
              "All bays dark. Sonar sweeping empty water.",
              "Zero active burns. Holding low-power watch mode.",
            ]),
            raw: `${list.length} agent${list.length === 1 ? "" : "s"} idle`,
            address: null,
          });
          cx.notify();
        }
        return;
      }

      let changed = false;
      for (const ag of active) {
        let output = "";
        try {
          const res = await hc(["read", ag.address, "--lines", "18"]);
          output = res?.stdout || "";
        } catch {
          output = "";
        }

        const prev = state.lastByAgent.get(ag.address) || { key: null, repeat: 0 };
        let d = classify(ag, output, state.lastPick);
        if (!d) continue;

        if (prev.key === d.key) {
          prev.repeat++;
          if (prev.repeat === 3 && ag.status === "working") {
            d = {
              key: `loop:${d.key}`,
              role: "FLIGHT",
              severity: "warn",
              raw: d.raw,
              text: pick(state.lastPick, "loop", [
                "Guidance computer is arguing with itself. Standing by...",
                "Autopilot oscillating on same waypoint. Holding breath...",
                "Navigation loop detected — recalculating approach vector...",
                "Crew running third pass over the same circuit breaker...",
              ]),
            };
          } else {
            state.lastByAgent.set(ag.address, prev);
            continue;
          }
        } else {
          state.lastByAgent.set(ag.address, { key: d.key, repeat: 1 });
        }

        pushRadio(state, {
          id: state.nextId++,
          time: nowStamp(),
          callsign: callsign(ag.space_name),
          colorKey: spaceColorKey(ag.space),
          role: d.role,
          severity: d.severity,
          text: d.text,
          raw: d.raw,
          address: ag.address,
        });
        changed = true;
      }
      if (changed) cx.notify();
    } finally {
      state.polling = false;
    }
  });
}
