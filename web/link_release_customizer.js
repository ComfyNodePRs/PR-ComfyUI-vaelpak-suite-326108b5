import { app } from "../../scripts/app.js";

const LOG = "[LinkReleaseCustomizer]";
const CONFIG_URL = new URL("./link-release-config.json", import.meta.url);
const FALLBACK_CONFIG_URL = "/extensions/comfyui-link-release-customizer/link-release-config.json";
const OUT = "slot_types_default_out";
const IN = "slot_types_default_in";
const warned = new Set();

let config = null;
let canvasClass = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = predicate();
    if (value) return value;
    await sleep(100);
  }
  return null;
}

async function loadConfig() {
  for (const url of [CONFIG_URL, FALLBACK_CONFIG_URL]) {
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (response.ok) return await response.json();
    } catch (error) {
      // try the next location
    }
  }
  console.warn(`${LOG} could not load link-release-config.json; keeping core menus`);
  return null;
}

function nodeRegistry() {
  return window.LiteGraph?.registered_node_types ?? app.nodeTypes ?? null;
}

function warnUnknown(name) {
  if (warned.has(name)) return;
  warned.add(name);
  console.warn(`${LOG} unknown node class in config, skipping: ${name}`);
}

function buildList(current, spec, exclude, registry, limit) {
  const custom = spec.filter((name) => name !== "...");
  const remainder = spec.includes("...")
    ? current.filter((name) => !custom.includes(name))
    : [];
  const result = [];
  for (const name of custom) {
    if (typeof name !== "string" || !name) continue;
    if (exclude.includes(name) || result.includes(name)) continue;
    if (registry && name !== "Reroute" && registry[name] === undefined) {
      warnUnknown(name);
      continue;
    }
    result.push(name);
  }
  if (remainder.length) {
    const room = limit > 0 ? Math.max(0, limit - result.length) : remainder.length;
    for (const name of remainder.slice(0, room)) {
      if (exclude.includes(name) || result.includes(name)) continue;
      if (registry && name !== "Reroute" && registry[name] === undefined) {
        warnUnknown(name);
        continue;
      }
      result.push(name);
    }
  }
  return result;
}

function applyAll() {
  if (!config?.enabled || !canvasClass) return 0;
  const ext = window.comfyAPI?.slotDefaults?.slotDefaultsExtension;
  if (!ext) return 0;

  const registry = nodeRegistry();
  let applied = 0;

  for (const [type, entry] of Object.entries(config.types ?? {})) {
    const directions = Array.isArray(entry)
      ? { out: entry, in: entry }
      : entry;
    const exclude = (!Array.isArray(entry) && entry.exclude) || [];

    for (const [direction, extKey, canvasKey] of [
      ["out", OUT, OUT],
      ["in", IN, IN],
    ]) {
      const spec = directions[direction];
      if (!Array.isArray(spec)) continue;

      const extTable = (ext[extKey] ??= {});
      const canvasTable = (canvasClass[canvasKey] ??= {});
      const liteTable = window.LiteGraph
        ? (window.LiteGraph[canvasKey] ??= {})
        : null;
      const current = Array.isArray(extTable[type])
        ? extTable[type]
        : (canvasTable[type] ?? liteTable?.[type] ?? []);
      const limit = (Array.isArray(entry) ? undefined : entry.limit) ?? config.limit ?? 5;
      const next = buildList(current, spec, exclude, registry, limit);

      extTable[type] = next;
      canvasTable[type] = next.slice();
      if (liteTable) liteTable[type] = next.slice();
      applied += 1;
    }
  }

  return applied;
}

function wrapSetDefaults() {
  const ext = window.comfyAPI?.slotDefaults?.slotDefaultsExtension;
  if (!ext || ext.__linkReleaseCustomizerWrapped) return;
  const original = ext.setDefaults.bind(ext);
  ext.setDefaults = (limit) => {
    original(limit);
    applyAll();
  };
  ext.__linkReleaseCustomizerWrapped = true;
}

app.registerExtension({
  name: "LinkReleaseCustomizer",
  async setup() {
    config = await loadConfig();
    if (!config?.enabled) {
      console.info(`${LOG} disabled by config`);
      return;
    }

    canvasClass = await waitFor(() => app.canvas?.constructor ?? window.LGraphCanvas ?? null);
    const ext = await waitFor(() => window.comfyAPI?.slotDefaults?.slotDefaultsExtension ?? null);
    if (!canvasClass || !ext) {
      console.warn(`${LOG} core slot-defaults API not available; keeping core menus`);
      return;
    }

    wrapSetDefaults();
    const applied = applyAll();
    console.info(
      `${LOG} applied ${applied} type list(s) from ${Object.keys(config.types ?? {}).join(", ")}`,
    );

    // Debug handle for console checks.
    window.__linkReleaseCustomizer = { applyAll, config };
  },
});
