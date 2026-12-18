import { callsign, spaceColorKey, pick, classify } from "./classify.js";
import { agents, hc } from "herdr";

const MAX_LOG = 18;
const POLL_MS = 2500;

function nowStamp() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const lastPick = new Map();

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
          text: pick(lastPick, "idle", [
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
      let d = classify(ag, output, lastPick);
      if (!d) continue;

      if (prev.key === d.key) {
        prev.repeat++;
        // Escalate to looping/retrying dispatch after 3+ consecutive polls on the same working event
        if (prev.repeat === 3 && ag.status === "working") {
          d = {
            key: `loop:${d.key}`,
            role: "FLIGHT",
            severity: "warn",
            text: pick(lastPick, "loop", [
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
