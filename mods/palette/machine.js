// Edit in my-status, then run node tools/sync-mods.mjs --write.
import { appHome, readTextFile } from "herdr";

const text = v => typeof v === "string" && v.trim() && !/[\x00-\x1f]/.test(v);

export async function machine() {
  try {
    const raw = await readTextFile(`${appHome()}/machine.local.json`);
    const cfg = raw === null ? {} : JSON.parse(raw);
    if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) throw Error("Expected a JSON object");
    const profile = cfg.profile === undefined ? "work" : cfg.profile;
    if (profile !== "work" && profile !== "home") throw Error("Use profile work or home");
    const work = profile === "work";
    const agent = cfg.agent === undefined ? (work ? "copilot" : "pi") : cfg.agent;
    if (!["copilot", "pi"].includes(agent)) throw Error("Use agent copilot or pi");
    for (const key of ["jira", "aiUsage"]) {
      if (key in cfg && typeof cfg[key] !== "boolean") throw Error(`${key} must be true or false`);
    }
    for (const key of ["layout", "node", "herdrApp", "ciRepo", "worktreeRepo"]) {
      if (cfg[key] != null && !text(cfg[key])) throw Error(`Invalid ${key}`);
    }
    for (const key of ["ciRepo", "worktreeRepo"]) {
      if (cfg[key] && !/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(cfg[key])) throw Error(`${key} must be an absolute path`);
    }
    if ("reviewTeams" in cfg && (!Array.isArray(cfg.reviewTeams) ||
        !cfg.reviewTeams.every(t => typeof t === "string" && /^[\w.-]+\/[\w.-]+$/.test(t)))) {
      throw Error("Use an array of org/team names for reviewTeams");
    }
    return {
      profile, agent, layout: cfg.layout, jira: cfg.jira ?? work, aiUsage: cfg.aiUsage ?? work,
      ciRepo: cfg.ciRepo, worktreeRepo: cfg.worktreeRepo, reviewTeams: cfg.reviewTeams ?? (work ? undefined : []),
      node: cfg.node ?? "node", herdrApp: cfg.herdrApp,
    };
  } catch (e) {
    return { error: `Check machine.local.json: ${e.message}`, jira: false, aiUsage: false, reviewTeams: [] };
  }
}
