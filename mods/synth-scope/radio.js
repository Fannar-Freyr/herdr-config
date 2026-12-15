import { agents, hc } from "herdr";

const MAX_LOG = 18;
const POLL_MS = 2500;

// Short uppercase mission callsign derived from space name
export function callsign(spaceName) {
  const raw = String(spaceName || "SYS").trim();
  if (!raw) return "SYS";
  const words = raw.replace(/[^a-zA-Z0-9\s_-]/g, "").split(/[\s_-]+/).filter(Boolean);
  if (words.length >= 2) {
    const joined = `${words[0].slice(0, 4)}-${words[1].slice(0, 4)}`.toUpperCase();
    return joined.slice(0, 10);
  }
  return (words[0] || "SYS").slice(0, 10).toUpperCase();
}

// Stable color index per space so each space keeps its own badge color
export function spaceColorKey(spaceId) {
  let h = 0;
  const s = String(spaceId || "");
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h) % 3;
}

function nowStamp() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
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

// Non-repeating phrase picker per category
const lastPick = new Map();
function pick(cat, variants) {
  const prev = lastPick.get(cat) ?? -1;
  let idx = Math.floor(Math.random() * variants.length);
  if (variants.length > 1 && idx === prev) idx = (idx + 1) % variants.length;
  lastPick.set(cat, idx);
  return variants[idx];
}

// Classify recent terminal lines + agent status into a mission-control dispatch
export function classifyAgent(agent, text) {
  const lines = String(text || "").split("\n").map(cleanLine).filter(Boolean);
  const tail = lines.slice(-14);
  const joined = tail.join("\n");
  const lastMeaningful = [...tail].reverse().find((l) => l.length > 4 && !/^[❯>$#─━═\-─\s]+$/.test(l)) || agent.title || agent.status;

  if (agent.status === "blocked") {
    return {
      key: "blocked",
      role: "OVERLORD",
      severity: "warn",
      text: pick("blocked", [
        "Crew awaiting executive clearance on sector terminal.",
        "Airlock interlock engaged. Standing by for commander sign-off.",
        "Launch keys turned. Requesting final authorization from Flight Director.",
        "Orbital burn paused at T-minus hold. Human override required.",
        "Deck crew holding at yellow alert pending command approval.",
      ]),
      raw: lastMeaningful,
    };
  }

  // Build / TypeScript / runtime errors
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
        ? pick("err-file", [
            `Hull breach detected in ${file} (${n} ${unit}).`,
            `Telemetry fault on ${file} — ${n} structural ${unit} flagged.`,
            `Master alarm! Type-integrity drop in ${file} (${n} ${unit}).`,
            `Thermal spike in ${file}. Isolating ${n} compiler ${unit}.`,
            `Guidance lock lost on ${file} (${n} ${unit} on scope).`,
          ])
        : pick("err-gen", [
            `Hull breach detected in build telemetry (${n} ${unit}).`,
            `Main bus voltage drop — ${n} compiler ${unit} reported.`,
            `Master caution lit. ${n} ${unit} tripping pre-flight checks.`,
            `Abort sequence triggered: ${n} unresolved ${unit} in bay.`,
          ]),
      raw: [...tail].reverse().find((l) => /error|fail/i.test(l)) || lastMeaningful,
    };
  }

  // Tests / CI passing
  if (/\b(\d+\s+passed|all tests passed|check passed|PASS\s+\S+)\b/i.test(joined)) {
    return {
      key: "pass",
      role: "GUIDANCE",
      severity: "ok",
      text: pick("pass", [
        "All green across the board. Trajectory nominal.",
        "Telemetry clean. Every subsystem reporting five-by-five.",
        "Pre-flight diagnostics passed. Cleared for orbital insertion.",
        "Zero drift on guidance gyros. Checksum verified nominal.",
        "All range stations report go. Holding steady on flight path.",
      ]),
      raw: [...tail].reverse().find((l) => /pass/i.test(l)) || lastMeaningful,
    };
  }

  // Build / typecheck / compile commands
  const buildLine = [...tail].reverse().find((l) => /\b(npm run build|pnpm build|yarn build|tsc|vite build|cargo (build|check)|herdr-app check)\b/i.test(l));
  if (buildLine) {
    return {
      key: "build",
      role: "ENG",
      severity: "info",
      text: pick("build", [
        "Igniting main thrusters. Holding breath for type-check telemetry...",
        "Spinning up compiler turbines. Monitoring chamber pressure...",
        "Running full static-fire test on the bundle assembly...",
        "Pressurizing fuel manifolds for cold-start compilation...",
        "Engaging verification rig. Watching for redline harmonics...",
      ]),
      raw: buildLine,
    };
  }

  // git diff / review
  const gitLine = [...tail].reverse().find((l) => /\bgit\s+(diff|status|log|show)\b/i.test(l));
  if (gitLine) {
    const stat = joined.match(/(\d+)\s+insertions?|\+(\d+)\s+-\d+/);
    const count = stat ? (stat[1] || stat[2]) : null;
    return {
      key: "git",
      role: "AUDITOR",
      severity: "info",
      text: count
        ? pick("git-n", [
            `Inspecting structural welds across ${count} modified lines.`,
            `Running ultrasonic scan over ${count} fresh hull seams.`,
            `Cross-checking manifest deltas across ${count} patched lines.`,
            `Verifying bulkhead tolerances on ${count} incoming changes.`,
          ])
        : pick("git-gen", [
            "Inspecting structural welds across sector diff.",
            "Auditing flight recorder against local working tree.",
            "Comparing current hull geometry to upstream baseline.",
            "Scanning staged cargo manifest for stray rivets.",
          ]),
      raw: gitLine,
    };
  }

  // Editing files
  const editLine = [...tail].reverse().find((l) => /\b(Edit|Edited|Write|Create|Updated)\b.*\.(tsx|ts|jsx|js|css|scss|json|rs|py|go|md)/i.test(l));
  if (editLine) {
    const file = pickFile(editLine) || "target module";
    return {
      key: `edit:${file}`,
      role: "FLIGHT",
      severity: "info",
      text: pick("edit", [
        `Performing delicate hull surgery on ${file}.`,
        `Re-wiring avionics harness inside ${file}.`,
        `Splicing fresh logic conduits into ${file}.`,
        `Patching micro-fractures along ${file} bulkhead.`,
        `Calibrating thruster trim tables in ${file}.`,
        `Hot-swapping guidance module ${file} under live load.`,
      ]),
      raw: editLine,
    };
  }

  // Grep / search
  const grepLine = [...tail].reverse().find((l) => /\b(grep|rg|Search|Glob|Find)\b/i.test(l));
  if (grepLine) {
    const qm = grepLine.match(/["'`]([^"'`]{2,28})["'`]/);
    return {
      key: `grep:${qm ? qm[1] : "sector"}`,
      role: "CAPCOM",
      severity: "info",
      text: qm
        ? pick("grep-q", [
            `Sweeping sectors for all traces of "${qm[1]}"...`,
            `Active sonar ping locked on signature "${qm[1]}"...`,
            `Running wide-band radar sweep for "${qm[1]}" across decks...`,
            `Triangulating transponder echoes matching "${qm[1]}"...`,
            `Deep-scanning bulkheads for "${qm[1]}" references...`,
          ])
        : pick("grep-gen", [
            "Sweeping sectors for matching telemetry signatures...",
            "Active sonar ping out. Listening for symbol echoes...",
            "Scanning upper and lower decks for target coordinates...",
            "Running spectral sweep across repository sectors...",
          ]),
      raw: grepLine,
    };
  }

  // Reading multiple files
  const readLines = tail.filter((l) => /\b(Read|View|Viewed|cat|Inspecting)\b/i.test(l));
  if (readLines.length > 0) {
    const n = Math.max(1, readLines.length);
    const file = pickFile(readLines[readLines.length - 1]);
    return {
      key: `read:${file || n}`,
      role: "INTEL",
      severity: "info",
      text: n > 1
        ? pick("read-n", [
            `Absorbing ${n} schematics. Situational awareness rising.`,
            `Ingesting ${n} deck blueprints. Mapping dependency corridors.`,
            `Cross-referencing ${n} flight manuals for entry vector.`,
            `Downloading ${n} sector dossiers into navigation core.`,
          ])
        : pick("read-1", [
            `Absorbing ${file || "sector schematic"}. Situational awareness rising.`,
            `Studying ${file || "hull blueprint"} under high-gain scope.`,
            `Decoding wiring diagrams in ${file || "local module"}.`,
            `Pulling structural telemetry from ${file || "target sector"}.`,
          ]),
      raw: readLines[readLines.length - 1],
    };
  }

  if (agent.status === "done") {
    return {
      key: "done",
      role: "GUIDANCE",
      severity: "ok",
      text: pick("done", [
        "Mission objective secured. Holding station in orbit.",
        "Burn complete. Thrusters cut, drifting in parking orbit.",
        "Payload deployed cleanly. Returning control to flight deck.",
        "Task cycle concluded. Standing by for next vector.",
        "Touchdown confirmed. Telemetry logs sealed.",
      ]),
      raw: lastMeaningful,
    };
  }

  if (agent.status === "working") {
    return {
      key: `work:${lastMeaningful.slice(0, 24)}`,
      role: "CAPCOM",
      severity: "info",
      text: pick("work", [
        "Active burn in progress. Monitoring guidance telemetry...",
        "Computing orbital solution across local subsystems...",
        "Mid-course correction underway. Holding attitude lock...",
        "Crunching flight dynamics on auxiliary co-processor...",
        "Telemetry stream hot. Crew executing checklist sequence...",
        "Vectoring through sector tasks. Signal-to-noise nominal...",
      ]),
      raw: lastMeaningful,
    };
  }

  return null;
}

export function createRadio() {
  return {
    log: [
      {
        id: 1,
        time: nowStamp(),
        callsign: "SYS",
        colorKey: 0,
        role: "DEEP SPACE",
        severity: "idle",
        text: "All channels quiet. Monitoring background radiation.",
        raw: "No active agent transmissions",
        address: null,
      },
    ],
    nextId: 2,
    lastByAgent: new Map(), // address -> { key, repeat }
    hoveredId: null,
    lastPoll: 0,
    polling: false,
  };
}

export function shouldPollRadio(radio, now) {
  return !radio.polling && now - radio.lastPoll >= POLL_MS;
}

export async function pollRadio(radio) {
  radio.polling = true;
  radio.lastPoll = Date.now();
  try {
    const list = agents();
    const active = list.filter((a) => a.status === "working" || a.status === "blocked" || a.status === "done").slice(0, 4);

    if (active.length === 0) {
      const top = radio.log[0];
      if (!top || top.role !== "DEEP SPACE") {
        radio.log.unshift({
          id: radio.nextId++,
          time: nowStamp(),
          callsign: "SYS",
          colorKey: 0,
          role: "DEEP SPACE",
          severity: "idle",
          text: pick("idle", [
            "All channels quiet. Monitoring background radiation.",
            "Carrier silent. Listening to cosmic microwave static.",
            "All bays dark. Sonar sweeping empty water.",
            "Zero active burns. Holding low-power watch mode.",
          ]),
          raw: `${list.length} agent${list.length === 1 ? "" : "s"} idle`,
          address: null,
        });
        if (radio.log.length > MAX_LOG) radio.log.length = MAX_LOG;
        return true;
      }
      return false;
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

      const prev = radio.lastByAgent.get(ag.address) || { key: null, repeat: 0 };
      let d = classifyAgent(ag, output);
      if (!d) continue;

      if (prev.key === d.key) {
        prev.repeat++;
        // Escalate to looping/retrying dispatch after 3+ consecutive polls on the same working event
        if (prev.repeat === 3 && ag.status === "working") {
          d = {
            key: `loop:${d.key}`,
            role: "FLIGHT",
            severity: "warn",
            text: pick("loop", [
              "Guidance computer is arguing with itself. Standing by...",
              "Autopilot oscillating on same waypoint. Holding breath...",
              "Navigation loop detected — recalculating approach vector...",
              "Crew running third pass over the same circuit breaker...",
            ]),
            raw: d.raw,
          };
        } else {
          radio.lastByAgent.set(ag.address, prev);
          continue;
        }
      } else {
        radio.lastByAgent.set(ag.address, { key: d.key, repeat: 1 });
      }

      // Drop the placeholder idle line once real traffic arrives
      if (radio.log.length === 1 && radio.log[0].role === "DEEP SPACE") {
        radio.log = [];
      }

      radio.log.unshift({
        id: radio.nextId++,
        time: nowStamp(),
        callsign: callsign(ag.space_name),
        colorKey: spaceColorKey(ag.space),
        role: d.role,
        severity: d.severity,
        text: d.text,
        raw: d.raw,
        address: ag.address,
      });
      if (radio.log.length > MAX_LOG) radio.log.length = MAX_LOG;
      changed = true;
    }
    return changed;
  } finally {
    radio.polling = false;
  }
}
