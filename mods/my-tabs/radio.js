import { callsign, spaceColorKey, pick, classify } from "./classify.js";
import { agents, hc, setShared, window as app } from "herdr";

export const POLL_MS = 3000;
const MAX_LOG = 18;

function nowStamp() {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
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
