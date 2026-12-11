import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const LOG = "[VaelpakLinkCustomizer]";
const CONFIG_URL = new URL("./link-release-config.json", import.meta.url);
const USER_FILE = "link-release-customizer.json";
const OUT = "slot_types_default_out";
const IN = "slot_types_default_in";
const SETTING_ENABLED = "LinkReleaseCustomizer.Enabled";
const SETTING_LIMIT = "LinkReleaseCustomizer.Limit";
const SETTING_SORT = "LinkReleaseCustomizer.SortAZ";
const DEFAULT_LIMIT = 8;

let defaults = null;
let userTypes = null;
let canvasClass = null;
let originalSetDefaults = null;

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

async function loadJson(url) {
  try {
    const response = await fetch(url, { cache: "no-store" });
    if (response.ok) return await response.json();
  } catch (error) {
    // try the next location
  }
  return null;
}

async function loadDefaults() {
  return await loadJson(CONFIG_URL);
}

async function loadUserTypes() {
  try {
    const response = await api.getUserData(USER_FILE);
    if (response.status === 200) {
      const data = await response.json();
      if (data && typeof data.types === "object") return data.types;
    }
  } catch (error) {
    console.warn(`${LOG} could not read ${USER_FILE}`, error);
  }
  return null;
}

async function saveUserTypes(types) {
  await api.storeUserData(USER_FILE, JSON.stringify({ types }), {
    stringify: false,
    overwrite: true,
  });
}

async function clearUserTypes() {
  try {
    await api.deleteUserData(USER_FILE);
  } catch (error) {
    console.warn(`${LOG} could not delete ${USER_FILE}`, error);
  }
}

function getSetting(id, fallback) {
  try {
    const value = app.extensionManager?.setting?.get?.(id);
    if (value !== undefined) return value;
  } catch (error) {
    // fall through
  }
  const legacy = app.ui?.settings?.getSettingValue?.(id);
  return legacy === undefined ? fallback : legacy;
}

async function setSetting(id, value) {
  try {
    if (app.extensionManager?.setting?.set) {
      await app.extensionManager.setting.set(id, value);
      return;
    }
  } catch (error) {
    console.warn(`${LOG} could not set ${id}`, error);
  }
  app.ui?.settings?.setSettingValue?.(id, value);
}

function nodeRegistry() {
  return window.LiteGraph?.registered_node_types ?? null;
}

function pinSentinel(list) {
  if (!Array.isArray(list)) return list;
  const index = list.indexOf("...");
  if (index >= 0 && index !== list.length - 1) {
    list.splice(index, 1);
    list.push("...");
  }
  return list;
}

function isKnownNode(name, registry = nodeRegistry()) {
  if (name === "...") return true;
  if (!registry) return true;
  return name === "Reroute" || registry[name] !== undefined;
}

function normalizeTypes(types) {
  if (!types || typeof types !== "object" || Array.isArray(types)) return null;
  const out = {};
  for (const [type, entry] of Object.entries(types)) {
    if (typeof type !== "string" || !type) continue;
    if (type === "__proto__" || type === "constructor" || type === "prototype") continue;
    const directions = Array.isArray(entry) ? { out: entry, in: entry } : entry;
    if (!directions || typeof directions !== "object") continue;
    const clean = {};
    for (const direction of ["out", "in"]) {
      const list = directions[direction];
      if (!Array.isArray(list)) continue;
      const kept = list.filter((name) => typeof name === "string" && name);
      pinSentinel(kept);
      clean[direction] = kept.length ? kept : ["..."];
    }
    if (Object.keys(clean).length) out[type] = clean;
  }
  return Object.keys(out).length ? out : null;
}

function effectiveTypes() {
  return userTypes ?? defaults?.types ?? {};
}

function clampLimit(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(50, Math.max(1, Math.round(parsed)));
}

function buildList(current, spec, registry, limit) {
  const effective = spec.length ? spec : ["..."];
  const custom = effective.filter((name) => name !== "...");
  const remainder = effective.includes("...")
    ? current.filter((name) => !custom.includes(name))
    : [];
  const result = [];
  for (const name of custom) {
    if (typeof name !== "string" || !name) continue;
    if (result.includes(name)) continue;
    if (registry && name !== "Reroute" && registry[name] === undefined) continue;
    result.push(name);
  }
  const room = limit > 0 ? Math.max(0, limit - result.length) : remainder.length;
  for (const name of remainder.slice(0, room)) {
    if (typeof name !== "string" || !name) continue;
    if (result.includes(name)) continue;
    if (registry && name !== "Reroute" && registry[name] === undefined) continue;
    result.push(name);
  }
  return result;
}

function resetTables(limit) {
  if (!canvasClass) return;
  const ext = window.comfyAPI?.slotDefaults?.slotDefaultsExtension;
  if (!ext) return;
  for (const [extKey, canvasKey] of [
    [OUT, OUT],
    [IN, IN],
  ]) {
    const source = ext[extKey] ?? {};
    const canvas = (canvasClass[canvasKey] ??= {});
    const lite = window.LiteGraph ? (window.LiteGraph[canvasKey] ??= {}) : null;
    for (const type of Object.keys(canvas)) {
      if (!(type in source)) delete canvas[type];
    }
    for (const type of Object.keys(source)) {
      const list = Array.isArray(source[type]) ? source[type].slice(0, limit) : source[type];
      canvas[type] = list;
      if (lite) lite[type] = Array.isArray(list) ? list.slice() : list;
    }
  }
}

function applyAll() {
  const ext = window.comfyAPI?.slotDefaults?.slotDefaultsExtension;
  if (!ext || !canvasClass || !defaults) return 0;

  const enabled = getSetting(SETTING_ENABLED, true);
  const limit = clampLimit(getSetting(SETTING_LIMIT, defaults.limit ?? DEFAULT_LIMIT));

  resetTables(limit);
  if (!enabled) return 0;

  const registry = nodeRegistry();
  let applied = 0;

  for (const [type, entry] of Object.entries(effectiveTypes())) {
    const directions = Array.isArray(entry) ? { out: entry, in: entry } : entry;

    for (const [direction, extKey, canvasKey] of [
      ["out", OUT, OUT],
      ["in", IN, IN],
    ]) {
      const spec = directions[direction];
      if (!Array.isArray(spec)) continue;

      const current = ext[extKey]?.[type] ?? canvasClass[canvasKey]?.[type] ?? [];
      const next = buildList(current, spec, registry, limit);

      (canvasClass[canvasKey] ??= {})[type] = next.slice();
      if (window.LiteGraph) (window.LiteGraph[canvasKey] ??= {})[type] = next.slice();
      applied += 1;
    }
  }

  return applied;
}

function wrapSetDefaults() {
  const ext = window.comfyAPI?.slotDefaults?.slotDefaultsExtension;
  if (!ext || ext.__linkReleaseCustomizerWrapped) return;
  originalSetDefaults = ext.setDefaults.bind(ext);
  ext.setDefaults = (limit) => {
    originalSetDefaults(limit);
    applyAll();
  };
  ext.__linkReleaseCustomizerWrapped = true;
}

// ── Editor dialog ──────────────────────────────────────────────

let dialogStyleInjected = false;

function injectDialogStyle() {
  if (dialogStyleInjected) return;
  dialogStyleInjected = true;
  const style = document.createElement("style");
  style.textContent = `
.lrc-dialog {
  position: fixed; inset: 0; margin: auto;
  width: min(960px, 92vw); height: min(700px, 88vh);
  max-width: 92vw; max-height: 88vh; box-sizing: border-box; padding: 0;
  border: 1px solid var(--border-color, #444);
  border-radius: 10px; background: var(--comfy-menu-bg, #202020);
  color: var(--fg-color, #ddd); overflow: hidden;
}
.lrc-dialog::backdrop { background: rgba(0,0,0,.55); }
.lrc-wrap { display: flex; flex-direction: column; height: 100%; font: 13px system-ui, sans-serif; }
.lrc-header { display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-bottom: 1px solid var(--border-color, #333); }
.lrc-header h2 { margin: 0; font-size: 16px; font-weight: 600; }
.lrc-header .lrc-close { margin-left: auto; }
.lrc-globals { display: flex; gap: 24px; align-items: center; padding: 10px 16px; border-bottom: 1px solid var(--border-color, #333); }
.lrc-globals label { display: flex; align-items: center; gap: 8px; }
.lrc-body { flex: 1; display: flex; min-height: 0; }
.lrc-types { width: 220px; border-right: 1px solid var(--border-color, #333); display: flex; flex-direction: column; min-height: 0; }
.lrc-types-head { padding: 10px 12px; font-weight: 600; opacity: .8; }
.lrc-type-list { flex: 1; overflow: auto; padding: 0 8px 8px; }
.lrc-type { display: flex; align-items: center; gap: 6px; width: 100%; padding: 6px 8px; margin: 2px 0; border-radius: 6px; border: 1px solid transparent; background: transparent; color: inherit; text-align: left; cursor: pointer; }
.lrc-type:focus-visible { outline: 2px solid #5b8def; outline-offset: 1px; }
.lrc-type > span:first-child { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.lrc-type.active { background: var(--comfy-input-bg, #2c2c2c); border-color: var(--border-color, #555); }
.lrc-type .lrc-remove-type { margin-left: auto; }
.lrc-type .lrc-reset-type, .lrc-type .lrc-remove-type { padding: 0; border: 0; background: transparent; color: inherit; font: inherit; cursor: pointer; opacity: .5; }
.lrc-type .lrc-reset-type:hover, .lrc-type .lrc-remove-type:hover { opacity: 1; }
.lrc-add-type { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px; border-top: 1px solid var(--border-color, #333); }
.lrc-add-type-label { flex: 1 1 100%; font-size: 12px; opacity: .75; }
.lrc-add-type select { flex: 1 1 100%; min-width: 0; padding: 4px 6px; border: 1px solid var(--border-color, #444); border-radius: 6px; background: var(--comfy-input-bg, #2c2c2c); color: inherit; }
.lrc-add-type button { flex: 1; }
.lrc-add-type button, .lrc-footer > button, .lrc-warning button, .lrc-confirm button { border: 1px solid var(--border-color, #444); border-radius: 6px; background: var(--comfy-input-bg, #2c2c2c); color: inherit; padding: 4px 10px; cursor: pointer; }
.lrc-add-type button:hover:not(:disabled), .lrc-footer > button:hover, .lrc-warning button:hover, .lrc-confirm button:hover { background: var(--border-color, #3a3a3a); }
.lrc-add-type button:disabled { opacity: .45; cursor: default; }
.lrc-footer > button:disabled { opacity: .45; cursor: default; }
.lrc-editor { flex: 1; display: flex; flex-direction: column; min-width: 0; }
.lrc-tabs { display: flex; gap: 6px; padding: 10px 12px 0; }
.lrc-tab { padding: 6px 10px; border-radius: 6px 6px 0 0; border: 1px solid var(--border-color, #333); border-bottom: none; background: transparent; color: inherit; cursor: pointer; }
.lrc-tab.active { background: var(--comfy-input-bg, #2c2c2c); }
.lrc-rows { flex: 1; overflow: auto; padding: 10px 12px; border-top: 1px solid var(--border-color, #333); }
.lrc-row { display: flex; align-items: center; gap: 6px; padding: 5px 6px; border-radius: 6px; }
.lrc-row[draggable="true"] { cursor: grab; }
.lrc-row.lrc-dragging { opacity: .45; }
.lrc-row.lrc-drop-before { box-shadow: inset 0 2px 0 #5b8def; }
.lrc-row.lrc-drop-after { box-shadow: inset 0 -2px 0 #5b8def; }
.lrc-drag-handle { width: 12px; flex: 0 0 12px; text-align: center; letter-spacing: -3px; opacity: .45; cursor: grab; user-select: none; }
.lrc-row:hover .lrc-drag-handle { opacity: .8; }
.lrc-drag-handle-empty { visibility: hidden; }
.lrc-row:nth-child(odd) { background: rgba(255,255,255,.03); }
.lrc-row .lrc-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lrc-row .lrc-rest { opacity: .6; font-style: italic; }
.lrc-row .lrc-missing { color: color-mix(in srgb, currentColor 45%, #d18b2c 55%); }
.lrc-row button { padding: 1px 6px; }
.lrc-add-node { border-top: 1px solid var(--border-color, #333); padding: 10px 12px; position: relative; }
.lrc-warning { display: none; align-items: center; gap: 8px; margin-bottom: 8px; padding: 8px 10px; border: 1px solid rgba(209, 139, 44, .55); border-radius: 6px; background: rgba(209, 139, 44, .12); font-size: 12px; }
.lrc-warning.open { display: flex; }
.lrc-warning span { flex: 1; }
.lrc-warning button { padding: 2px 8px; }
.lrc-add-row { display: flex; gap: 6px; }
.lrc-add-row input { flex: 1; min-width: 0; box-sizing: border-box; }
.lrc-node-search {
  padding: 6px 10px 6px 12px;
  color: inherit;
  border: 1px solid rgba(91, 141, 239, .65);
  border-left: 3px solid #5b8def;
  border-radius: 6px;
  background: linear-gradient(0deg, rgba(91, 141, 239, .12), rgba(91, 141, 239, .12)), var(--comfy-input-bg, #2c2c2c);
  box-shadow: inset 0 0 0 1px rgba(91, 141, 239, .08);
  transition: border-color .15s ease, box-shadow .15s ease;
}
.lrc-node-search::placeholder { color: color-mix(in srgb, var(--fg-color, #ddd) 55%, #5b8def 45%); opacity: 1; }
.lrc-node-search:hover { border-color: #7aa7ff; }
.lrc-node-search:focus { outline: none; border-color: #8ab4ff; box-shadow: 0 0 0 2px rgba(91, 141, 239, .28); }
.lrc-add-rest { white-space: nowrap; border: 1px solid var(--border-color, #444); border-radius: 6px; background: var(--comfy-input-bg, #2c2c2c); color: inherit; padding: 4px 10px; cursor: pointer; }
.lrc-add-rest:hover { background: var(--border-color, #3a3a3a); }
.lrc-sort { display: flex; border: 1px solid var(--border-color, #444); border-radius: 6px; overflow: hidden; }
.lrc-sort button { padding: 4px 8px; border: 0; border-radius: 0; background: transparent; color: inherit; font-size: 12px; cursor: pointer; }
.lrc-sort button + button { border-left: 1px solid var(--border-color, #444); }
.lrc-sort button:hover { background: rgba(91, 141, 239, .12); }
.lrc-sort button.active { background: rgba(91, 141, 239, .24); color: inherit; font-weight: 600; }
.lrc-results { position: absolute; left: 12px; right: 12px; bottom: 48px; max-height: 220px; overflow: auto; background: var(--comfy-menu-bg, #202020); border: 1px solid var(--border-color, #444); border-radius: 6px; display: none; z-index: 5; }
.lrc-results.open { display: block; }
.lrc-result { padding: 5px 8px; cursor: pointer; }
.lrc-result:hover, .lrc-result.active { background: var(--comfy-input-bg, #333); }
.lrc-footer { display: flex; gap: 8px; align-items: center; padding: 10px 16px; border-top: 1px solid var(--border-color, #333); }
.lrc-footer .lrc-spacer { flex: 1; }
.lrc-remove-missing[hidden] { display: none; }
.lrc-toast { position: absolute; left: 50%; bottom: 62px; transform: translate(-50%, 8px); max-width: 90%; background: var(--comfy-menu-bg, #202020); color: var(--fg-color, #ddd); border: 1px solid var(--border-color, #555); border-radius: 8px; padding: 10px 14px; font-size: 13px; line-height: 1.4; opacity: 0; pointer-events: none; transition: opacity .15s ease, transform .15s ease; z-index: 10; }
.lrc-toast.show { opacity: 1; transform: translate(-50%, 0); }
.lrc-confirm { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); display: none; width: min(560px, 90%); max-width: 90%; background: var(--comfy-menu-bg, #202020); color: var(--fg-color, #ddd); border: 1px solid var(--border-color, #555); border-radius: 8px; padding: 16px 18px; font-size: 14px; line-height: 1.45; box-shadow: 0 8px 24px rgba(0,0,0,.5); z-index: 11; }
.lrc-confirm.open { display: block; }
.lrc-confirm .lrc-confirm-text { display: block; margin-bottom: 12px; }
.lrc-confirm button { margin-right: 8px; }
.lrc-confirm button:last-child { margin-right: 0; }
.lrc-confirm .lrc-confirm-text { flex: 1; }
.lrc-confirm .lrc-confirm-yes { background: #7a2b2b; border-color: #a04040; color: #fff; }
.lrc-error { color: #e07a7a; padding: 0 16px 8px; min-height: 16px; }
.lrc-edit-button { margin-left: 8px; }
`;
  document.head.appendChild(style);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function getPinia() {
  try {
    for (const selector of ["#vue-app", "#app", ".vue-app"]) {
      const root = document.querySelector(selector);
      const pinia = root?.__vue_app__?.config?.globalProperties?.$pinia;
      if (pinia) return pinia;
    }
  } catch (error) {
    // ignore
  }
  return null;
}

function getNodeDefStore() {
  return getPinia()?._s?.get("nodeDef") ?? null;
}

function getNodeFrequencyStore() {
  return getPinia()?._s?.get("nodeFrequency") ?? null;
}

const poolCache = new Map();

function fuzzyScore(query, value) {
  const q = query.toLowerCase();
  const s = String(value ?? "").toLowerCase();
  if (!q || !s) return 0;
  if (s === q) return 1000;
  if (s.startsWith(q)) return 900 - s.length * 0.5;
  if (s.includes(q)) return 800 - s.indexOf(q) * 2 - s.length * 0.1;

  const compactQ = q.replace(/[^a-z0-9]/g, "");
  const compactS = s.replace(/[^a-z0-9]/g, "");
  if (!compactQ) return 0;
  if (compactS === compactQ) return 950;
  if (compactS.includes(compactQ)) return 700 - compactS.indexOf(compactQ) * 2;

  let qi = 0;
  let gaps = 0;
  let last = -1;
  for (let i = 0; i < compactS.length && qi < compactQ.length; i += 1) {
    if (compactS[i] === compactQ[qi]) {
      if (last >= 0) gaps += i - last - 1;
      last = i;
      qi += 1;
    }
  }
  if (qi === compactQ.length) return 500 - gaps * 3 - compactS.length * 0.1;
  return 0;
}

function compatiblePool(type, direction) {
  const key = `${direction}:${type}`;
  if (poolCache.has(key)) return poolCache.get(key);

  const store = getNodeDefStore();
  const service = store?.nodeSearchService;
  let pool = [];
  if (service) {
    try {
      const filter = direction === "out" ? service.inputTypeFilter : service.outputTypeFilter;
      pool = service.searchNode("", [{ filterDef: filter, value: type }], { limit: 5000 });
      const registry = nodeRegistry();
      if (registry) pool = pool.filter((row) => isKnownNode(row.name, registry));
    } catch (error) {
      pool = [];
    }
  }
  poolCache.set(key, pool);
  return pool;
}

function compatibleNodes(type, direction, query, sortAZ = false) {
  const pool = compatiblePool(type, direction);
  const frequency = getNodeFrequencyStore();
  const label = (row) => String(row.display_name ?? row.name ?? "");
  const byLabel = (a, b) =>
    label(a).localeCompare(label(b), undefined, { sensitivity: "base" }) ||
    String(a.name).localeCompare(String(b.name), undefined, { sensitivity: "base" });
  const freq = (row) => {
    try {
      return Number(frequency?.getNodeFrequency?.(row)) || 0;
    } catch (error) {
      return 0;
    }
  };
  const q = query.trim().toLowerCase();

  if (!q) {
    const rows = pool.slice();
    if (sortAZ) rows.sort(byLabel);
    else rows.sort((a, b) => freq(b) - freq(a) || byLabel(a, b));
    return rows.slice(0, 60).map((row) => ({ name: row.name, display: label(row) }));
  }

  return pool
    .map((row) => ({
      name: row.name,
      label: label(row),
      frequency: freq(row),
      score: Math.max(
        fuzzyScore(q, row.name),
        fuzzyScore(q, row.display_name ?? row.name),
      ),
    }))
    .filter((row) => row.score > 0)
    .sort((a, b) =>
      sortAZ
        ? a.label.localeCompare(b.label, undefined, { sensitivity: "base" }) ||
          a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
        : b.score - a.score ||
          b.frequency - a.frequency ||
          a.label.localeCompare(b.label, undefined, { sensitivity: "base" }),
    )
    .slice(0, 60)
    .map((row) => ({ name: row.name, display: row.label }));
}

function displayNameFor(name) {
  if (name === "...") return "… remaining core suggestions";
  return getNodeDefStore()?.nodeDefsByName?.[name]?.display_name ?? name;
}

function openEditor(options = {}) {
  if (!defaults) {
    console.warn(`${LOG} defaults are still loading`);
    return;
  }
  injectDialogStyle();
  poolCache.clear();

  let draft = clone(userTypes ?? defaults.types ?? {});
  let currentType = options.type || Object.keys(draft)[0] || "IMAGE";
  if (!draft[currentType]) draft[currentType] = { out: [], in: [] };
  let currentDir = options.direction === "in" ? "in" : "out";
  let sortAZ = getSetting(SETTING_SORT, false) === true;

  const dialog = document.createElement("dialog");
  dialog.className = "lrc-dialog";
  dialog.setAttribute("aria-label", "Link Customizer");
  dialog.innerHTML = `
    <div class="lrc-wrap">
      <header class="lrc-header">
        <h2>Link Customizer</h2>
        <button type="button" class="lrc-close">Close</button>
      </header>
      <div class="lrc-globals">
        <label><input type="checkbox" class="lrc-enabled"> Enabled</label>
        <label>Max suggestions <input type="number" class="lrc-limit" min="1" max="50" step="1"></label>
      </div>
      <div class="lrc-body">
        <aside class="lrc-types">
          <div class="lrc-types-head">Data types</div>
          <div class="lrc-type-list" aria-label="Data types"></div>
          <div class="lrc-add-type">
            <div class="lrc-add-type-label">Add or copy a type</div>
            <select class="lrc-type-select" aria-label="Data type to add or copy"></select>
            <button type="button" class="lrc-add-type-btn" title="Add the selected data type">Add type</button>
            <button type="button" class="lrc-copy-type-btn" title="Copy the current type's lists to the selected type">Copy lists</button>
          </div>
        </aside>
        <section class="lrc-editor">
          <div class="lrc-tabs">
            <button type="button" class="lrc-tab" data-dir="out">From output</button>
            <button type="button" class="lrc-tab" data-dir="in">From input</button>
          </div>
          <div class="lrc-rows"></div>
          <div class="lrc-add-node">
            <div class="lrc-warning" role="status">
              <span>Couldn't read ComfyUI's node list.</span>
              <button type="button" class="lrc-warning-retry">Retry</button>
              <button type="button" class="lrc-warning-reload">Reload</button>
            </div>
            <div class="lrc-add-row">
              <input type="text" class="lrc-node-search" aria-label="Search compatible nodes" aria-controls="lrc-results" aria-expanded="false" aria-autocomplete="list" placeholder="Search compatible nodes…">
              <div class="lrc-sort" role="group" aria-label="Sort search results">
                <button type="button" data-sort="usage" aria-pressed="true" title="Sort by usage and match score">Usage</button>
                <button type="button" data-sort="az" aria-pressed="false" title="Sort alphabetically">A–Z</button>
              </div>
              <button type="button" class="lrc-add-rest" title="Append the remaining core suggestions">+ Remaining</button>
            </div>
            <div class="lrc-results" id="lrc-results" role="listbox" aria-label="Compatible nodes"></div>
          </div>
        </section>
      </div>
      <div class="lrc-error"></div>
      <footer class="lrc-footer">
        <button type="button" class="lrc-reset">Reset all</button>
        <button type="button" class="lrc-remove-missing" hidden>Remove missing</button>
        <button type="button" class="lrc-export" title="Download the current lists as JSON">Export…</button>
        <button type="button" class="lrc-import" title="Load lists from a JSON file">Import…</button>
        <input type="file" class="lrc-import-file" accept="application/json,.json" hidden>
        <span class="lrc-spacer"></span>
        <button type="button" class="lrc-undo" title="Undo the last list change" disabled>Undo</button>
        <button type="button" class="lrc-redo" title="Redo the last undone list change" disabled>Redo</button>
        <button type="button" class="lrc-cancel">Cancel</button>
        <button type="button" class="lrc-save">Save</button>
      </footer>
      <div class="lrc-confirm">
        <span class="lrc-confirm-text"></span>
        <button type="button" class="lrc-confirm-yes">Reset</button>
        <button type="button" class="lrc-confirm-no">Cancel</button>
      </div>
    </div>`;

  const settingsRow = document.querySelector(`[data-setting-id="${SETTING_ENABLED}"]`);
  const host = settingsRow?.closest('[role="dialog"], .p-dialog') ?? document.body;
  host.appendChild(dialog);

  const $ = (selector) => dialog.querySelector(selector);
  const enabledInput = $(".lrc-enabled");
  const limitInput = $(".lrc-limit");
  const typeList = $(".lrc-type-list");
  const typeSelect = $(".lrc-type-select");
  const addTypeBtn = $(".lrc-add-type-btn");
  const rowsEl = $(".lrc-rows");
  const searchInput = $(".lrc-node-search");
  const resultsEl = $(".lrc-results");
  const addRestBtn = $(".lrc-add-rest");
  const errorEl = $(".lrc-error");
  const confirmBox = $(".lrc-confirm");
  const warningEl = $(".lrc-warning");
  const removeMissingBtn = $(".lrc-remove-missing");
  const copyTypeBtn = $(".lrc-copy-type-btn");
  const exportBtn = $(".lrc-export");
  const importBtn = $(".lrc-import");
  const importFile = $(".lrc-import-file");
  const undoBtn = $(".lrc-undo");
  const redoBtn = $(".lrc-redo");

  let initialSnapshot = null;
  let toastTimer = null;
  let confirmResolve = null;
  let currentResults = [];
  let activeResult = -1;
  const undoStack = [];
  const redoStack = [];
  const HISTORY_LIMIT = 50;
  let dragIndex = null;

  const snapshot = () =>
    JSON.stringify({
      draft,
      enabled: enabledInput.checked,
      limit: limitInput.value,
    });
  const isDirty = () => initialSnapshot !== null && snapshot() !== initialSnapshot;

  function showToast(message) {
    let toast = dialog.querySelector(".lrc-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.className = "lrc-toast";
      dialog.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
  }

  function settleConfirm(value) {
    if (!confirmResolve) return;
    const resolve = confirmResolve;
    confirmResolve = null;
    confirmBox.classList.remove("open");
    resolve(value);
  }

  function confirmAction(message, label = "Reset") {
    settleConfirm(false);
    confirmBox.querySelector(".lrc-confirm-text").textContent = message;
    confirmBox.querySelector(".lrc-confirm-yes").textContent = label;
    confirmBox.classList.add("open");
    dialog.querySelector(".lrc-toast")?.classList.remove("show");
    clearTimeout(toastTimer);
    return new Promise((resolve) => {
      confirmResolve = resolve;
    });
  }

  function requestClose() {
    if (isDirty()) {
      showToast("Unsaved changes — use Save to keep them or Cancel to discard.");
      return;
    }
    dialog.close();
  }

  function updateHistoryButtons() {
    undoBtn.disabled = undoStack.length === 0;
    redoBtn.disabled = redoStack.length === 0;
  }

  function recordUndo() {
    undoStack.push(clone(draft));
    if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    redoStack.length = 0;
    updateHistoryButtons();
  }

  function restoreDraft(next) {
    draft = next;
    if (!draft[currentType]) currentType = Object.keys(draft)[0] ?? "IMAGE";
    if (!draft[currentType]) draft[currentType] = { out: [], in: [] };
    errorEl.textContent = "";
    renderAll();
  }

  function undo() {
    if (!undoStack.length) return;
    redoStack.push(clone(draft));
    restoreDraft(undoStack.pop());
  }

  function redo() {
    if (!redoStack.length) return;
    undoStack.push(clone(draft));
    restoreDraft(redoStack.pop());
  }

  const onDocPointerDown = (event) => {
    if (!dialog.isConnected) return;
    if (!dialog.querySelector(".lrc-add-node")?.contains(event.target)) {
      closeResults();
    }
  };
  document.addEventListener("pointerdown", onDocPointerDown, true);

  enabledInput.checked = getSetting(SETTING_ENABLED, true);
  limitInput.value = String(clampLimit(getSetting(SETTING_LIMIT, defaults.limit ?? DEFAULT_LIMIT)));
  setNodeWarning(!nodeSearchReady());

  function allSlotTypes() {
    const types = new Set(Object.keys(draft));
    for (const key of [OUT, IN]) {
      for (const type of Object.keys(window.LiteGraph?.[key] ?? {})) types.add(type);
    }
    return [...types].filter((type) => type !== "_event_").sort();
  }

  function renderTypeSelect() {
    const current = typeSelect.value;
    typeSelect.innerHTML = "";
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Choose a type…";
    typeSelect.appendChild(placeholder);
    const types = allSlotTypes();
    for (const type of types) {
      const option = document.createElement("option");
      option.value = type;
      option.textContent = type;
      typeSelect.appendChild(option);
    }
    typeSelect.value = current && types.includes(current) ? current : "";
    updateAddControls();
  }

  function updateAddControls() {
    const hasType = !!typeSelect.value;
    addTypeBtn.disabled = !hasType;
    copyTypeBtn.disabled = !hasType;
  }

  function renderTypes() {
    typeList.innerHTML = "";
    for (const type of Object.keys(draft).sort()) {
      const row = document.createElement("div");
      row.className = "lrc-type" + (type === currentType ? " active" : "");
      row.setAttribute("role", "button");
      row.tabIndex = 0;
      row.setAttribute("aria-label", type);
      const label = document.createElement("span");
      label.textContent = type;
      row.appendChild(label);

      const resetTypeBtn = document.createElement("button");
      resetTypeBtn.type = "button";
      resetTypeBtn.className = "lrc-reset-type";
      resetTypeBtn.textContent = "↺";
      resetTypeBtn.title = `Reset ${type} to defaults`;
      resetTypeBtn.setAttribute("aria-label", resetTypeBtn.title);
      resetTypeBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        resetType(type);
      });
      row.appendChild(resetTypeBtn);

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "lrc-remove-type";
      remove.textContent = "×";
      remove.title = `Remove ${type}`;
      remove.setAttribute("aria-label", remove.title);
      remove.addEventListener("click", (event) => {
        event.stopPropagation();
        recordUndo();
        delete draft[type];
        if (currentType === type) {
          currentType = Object.keys(draft)[0] ?? "IMAGE";
          if (!draft[currentType]) draft[currentType] = { out: [], in: [] };
        }
        renderAll();
      });
      row.appendChild(remove);

      row.addEventListener("click", () => {
        currentType = type;
        renderAll();
      });
      row.addEventListener("keydown", (event) => {
        if (event.target !== row) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          currentType = type;
          renderAll();
        }
      });
      typeList.appendChild(row);
    }
  }

  function currentList() {
    let entry = draft[currentType];
    if (Array.isArray(entry)) {
      entry = draft[currentType] = { out: entry.slice(), in: entry.slice() };
    }
    if (!entry) entry = draft[currentType] = { out: [], in: [] };
    if (!Array.isArray(entry[currentDir])) entry[currentDir] = [];
    return pinSentinel(entry[currentDir]);
  }

  function move(index, delta) {
    const list = currentList();
    if (list[index] === "...") return;
    const target = index + delta;
    const lastMovable = list.includes("...") ? list.length - 2 : list.length - 1;
    if (target < 0 || target > lastMovable) return;
    recordUndo();
    [list[index], list[target]] = [list[target], list[index]];
    renderRows();
  }

  function clearDropMarkers(except = null) {
    for (const row of rowsEl.querySelectorAll(".lrc-row")) {
      if (row !== except) row.classList.remove("lrc-drop-before", "lrc-drop-after");
    }
  }

  function reorderRows(from, to) {
    const list = currentList();
    if (from < 0 || from >= list.length || list[from] === "...") return;
    if (to < 0) to = 0;
    if (to > list.length) to = list.length;
    if (from === to || from + 1 === to) return;
    recordUndo();
    const [item] = list.splice(from, 1);
    if (from < to) to -= 1;
    list.splice(to, 0, item);
    pinSentinel(list);
    renderRows();
  }

  function renderRows() {
    rowsEl.innerHTML = "";
    const registry = nodeRegistry();
    const list = currentList();
    const isMissing = (name) => name !== "..." && !isKnownNode(name, registry);
    const missingCount = list.filter(isMissing).length;

    addRestBtn.title = list.includes("...")
      ? "Remaining defaults are already included"
      : "Append the remaining core suggestions";
    removeMissingBtn.hidden = missingCount === 0;
    removeMissingBtn.textContent = missingCount > 1 ? `Remove missing (${missingCount})` : "Remove missing";
    removeMissingBtn.title = missingCount ? `Remove ${missingCount} missing node${missingCount === 1 ? "" : "s"} from this list` : "";

    if (list.length === 0) {
      const empty = document.createElement("div");
      empty.className = "lrc-rest";
      empty.textContent = "No entries. Add nodes with the search below, or restore the remaining defaults.";
      rowsEl.appendChild(empty);
      return;
    }

    list.forEach((name, index) => {
      const isSentinel = name === "...";
      const missing = isMissing(name);
      const labelText = isSentinel ? "… remaining core suggestions" : displayNameFor(name);
      const row = document.createElement("div");
      row.className = "lrc-row" + (isSentinel ? " lrc-row-sentinel" : "");
      row.draggable = !isSentinel;
      const handle = document.createElement("span");
      handle.className = "lrc-drag-handle" + (isSentinel ? " lrc-drag-handle-empty" : "");
      handle.textContent = isSentinel ? "" : "⋮⋮";
      handle.setAttribute("aria-hidden", "true");
      if (!isSentinel) handle.title = "Drag to reorder";
      row.appendChild(handle);

      row.addEventListener("dragover", (event) => {
        if (dragIndex === null) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
        const rect = row.getBoundingClientRect();
        const after = !isSentinel && event.clientY > rect.top + rect.height / 2;
        clearDropMarkers(row);
        row.classList.remove("lrc-drop-before", "lrc-drop-after");
        row.classList.add(after ? "lrc-drop-after" : "lrc-drop-before");
      });
      row.addEventListener("dragleave", (event) => {
        if (!row.contains(event.relatedTarget)) row.classList.remove("lrc-drop-before", "lrc-drop-after");
      });
      row.addEventListener("drop", (event) => {
        if (dragIndex === null) return;
        event.preventDefault();
        const rect = row.getBoundingClientRect();
        const after = !isSentinel && event.clientY > rect.top + rect.height / 2;
        const from = dragIndex;
        const target = index + (after ? 1 : 0);
        dragIndex = null;
        clearDropMarkers();
        reorderRows(from, target);
      });

      if (!isSentinel) {
        row.addEventListener("dragstart", (event) => {
          dragIndex = index;
          row.classList.add("lrc-dragging");
          if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", String(index));
          }
        });
        row.addEventListener("dragend", () => {
          dragIndex = null;
          clearDropMarkers();
          row.classList.remove("lrc-dragging");
        });
      }

      const label = document.createElement("span");
      label.className =
        "lrc-name" +
        (isSentinel ? " lrc-rest" : "") +
        (missing ? " lrc-missing" : "");
      label.textContent = missing ? `⚠ ${labelText}` : labelText;
      label.title = isSentinel ? "" : missing ? `${name} — node class not installed` : name;
      row.appendChild(label);

      if (!isSentinel) {
        const up = document.createElement("button");
        up.type = "button";
        up.textContent = "▲";
        up.disabled = index === 0;
        up.title = `Move ${labelText} up`;
        up.setAttribute("aria-label", up.title);
        up.addEventListener("click", () => move(index, -1));
        row.appendChild(up);

        const down = document.createElement("button");
        down.type = "button";
        down.textContent = "▼";
        down.disabled = index === list.length - 1 || list[index + 1] === "...";
        down.title = `Move ${labelText} down`;
        down.setAttribute("aria-label", down.title);
        down.addEventListener("click", () => move(index, 1));
        row.appendChild(down);
      }

      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.title = isSentinel ? "Hide remaining core suggestions" : `Remove ${labelText}`;
      remove.setAttribute("aria-label", remove.title);
      remove.addEventListener("click", () => {
        recordUndo();
        list.splice(index, 1);
        renderRows();
      });
      row.appendChild(remove);

      rowsEl.appendChild(row);
    });
  }

  function renderTabs() {
    for (const tab of dialog.querySelectorAll(".lrc-tab")) {
      tab.classList.toggle("active", tab.dataset.dir === currentDir);
    }
  }

  function renderSort() {
    for (const button of dialog.querySelectorAll(".lrc-sort button")) {
      const active = (button.dataset.sort === "az") === sortAZ;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    }
  }

  function nodeSearchReady() {
    return !!getNodeDefStore()?.nodeSearchService;
  }

  function setNodeWarning(show) {
    warningEl.classList.toggle("open", show);
  }

  function renderAll() {
    renderTypeSelect();
    renderTypes();
    renderTabs();
    renderSort();
    renderRows();
    closeResults();
    updateHistoryButtons();
  }

  async function resetType(type) {
    const ok = await confirmAction(
      `Reset ${type} to the shipped defaults? Save to keep the change.`,
      "Reset type",
    );
    if (!ok) return;
    recordUndo();
    const shipped = defaults.types?.[type];
    const entry = Array.isArray(shipped) ? { out: shipped, in: shipped } : shipped;
    draft[type] = entry
      ? { out: [...(entry.out ?? [])], in: [...(entry.in ?? [])] }
      : { out: ["..."], in: ["..."] };
    currentType = type;
    errorEl.textContent = "";
    renderAll();
  }

  function addNode(name) {
    if (!name) return;
    const list = currentList();
    if (list.includes(name)) return;
    recordUndo();
    const rest = list.indexOf("...");
    if (rest >= 0) list.splice(rest, 0, name);
    else list.push(name);
    renderRows();
  }

  function collectDraft() {
    return normalizeTypes(draft) ?? {};
  }

  function updateResultsAria() {
    const open = resultsEl.classList.contains("open");
    searchInput.setAttribute("aria-expanded", String(open));
    if (open && activeResult >= 0 && currentResults[activeResult]) {
      searchInput.setAttribute("aria-activedescendant", `lrc-result-${activeResult}`);
    } else {
      searchInput.removeAttribute("aria-activedescendant");
    }
  }

  function closeResults() {
    resultsEl.classList.remove("open");
    activeResult = -1;
    updateResultsAria();
  }

  function setActiveResult(index, scroll = true, wrap = true) {
    if (!currentResults.length) {
      activeResult = -1;
      updateResultsAria();
      return;
    }
    const count = currentResults.length;
    activeResult = wrap
      ? (index + count) % count
      : Math.max(0, Math.min(count - 1, index));
    const items = resultsEl.querySelectorAll(".lrc-result");
    items.forEach((item, i) => {
      const active = i === activeResult;
      item.classList.toggle("active", active);
      item.setAttribute("aria-selected", String(active));
    });
    if (scroll) items[activeResult]?.scrollIntoView({ block: "nearest" });
    updateResultsAria();
  }

  function chooseResult(index) {
    const row = currentResults[index];
    if (!row) return;
    addNode(row.name);
    searchInput.value = "";
    closeResults();
  }

  function renderResults() {
    if (!nodeSearchReady()) {
      setNodeWarning(true);
      closeResults();
      return;
    }
    setNodeWarning(false);
    const query = searchInput.value.trim();
    currentResults = compatibleNodes(currentType, currentDir, query, sortAZ);
    resultsEl.innerHTML = "";
    if (!currentResults.length) {
      closeResults();
      return;
    }
    activeResult = 0;
    currentResults.forEach((row, index) => {
      const item = document.createElement("div");
      item.className = "lrc-result" + (index === activeResult ? " active" : "");
      item.id = `lrc-result-${index}`;
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", String(index === activeResult));
      item.textContent = row.display;
      item.title = row.name;
      item.addEventListener("mouseenter", () => setActiveResult(index, false));
      item.addEventListener("mousedown", (event) => {
        event.preventDefault();
        chooseResult(index);
      });
      resultsEl.appendChild(item);
    });
    resultsEl.classList.add("open");
    updateResultsAria();
  }

  dialog.querySelector(".lrc-close").addEventListener("click", requestClose);
  dialog.querySelector(".lrc-cancel").addEventListener("click", () => dialog.close());
  confirmBox.querySelector(".lrc-confirm-yes").addEventListener("click", () => settleConfirm(true));
  confirmBox.querySelector(".lrc-confirm-no").addEventListener("click", () => settleConfirm(false));
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) requestClose();
  });
  dialog.addEventListener("cancel", (event) => {
    if (isDirty()) {
      event.preventDefault();
      showToast("Unsaved changes — use Save to keep them or Cancel to discard.");
    }
  });
  dialog.addEventListener("close", () => {
    settleConfirm(false);
    document.removeEventListener("pointerdown", onDocPointerDown, true);
    dialog.remove();
  });

  for (const tab of dialog.querySelectorAll(".lrc-tab")) {
    tab.addEventListener("click", () => {
      currentDir = tab.dataset.dir;
      searchInput.value = "";
      closeResults();
      renderTabs();
      renderRows();
    });
  }

  addTypeBtn.addEventListener("click", () => {
    const type = typeSelect.value;
    if (!type) return;
    if (!draft[type]) {
      recordUndo();
      draft[type] = { out: [], in: [] };
    }
    currentType = type;
    renderAll();
  });

  typeSelect.addEventListener("change", updateAddControls);

  copyTypeBtn.addEventListener("click", async () => {
    const target = typeSelect.value;
    if (!target) return;
    if (target === currentType) {
      showToast("Choose a different type to copy to.");
      return;
    }
    if (draft[target]) {
      const ok = await confirmAction(
        `Replace the ${target} lists with the ${currentType} lists?`,
        "Replace",
      );
      if (!ok) return;
    }
    const source = collectDraft()[currentType] ?? { out: ["..."], in: ["..."] };
    recordUndo();
    draft[target] = { out: source.out.slice(), in: source.in.slice() };
    currentType = target;
    errorEl.textContent = "";
    renderAll();
    showToast(`Copied ${target} lists.`);
  });

  searchInput.addEventListener("input", renderResults);
  searchInput.addEventListener("focus", renderResults);
  searchInput.addEventListener("click", renderResults);
  searchInput.addEventListener("keydown", (event) => {
    const open = resultsEl.classList.contains("open");
    if (["ArrowDown", "ArrowUp", "PageDown", "PageUp"].includes(event.key)) {
      event.preventDefault();
      if (!open) {
        renderResults();
        if (!currentResults.length) return;
        setActiveResult(event.key === "ArrowUp" || event.key === "PageUp" ? -1 : 0);
        return;
      }
      if (!currentResults.length) {
        renderResults();
        if (!currentResults.length) return;
        setActiveResult(0);
        return;
      }
      if (event.key === "PageDown" || event.key === "PageUp") {
        setActiveResult(activeResult + (event.key === "PageDown" ? 10 : -10), true, false);
        return;
      }
      setActiveResult(activeResult + (event.key === "ArrowDown" ? 1 : -1));
      return;
    }
    if (!open) return;
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setActiveResult(event.key === "Home" ? 0 : -1);
      return;
    }
    if (event.key === "Enter" && activeResult >= 0) {
      event.preventDefault();
      chooseResult(activeResult);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeResults();
    }
  });

  dialog.querySelector(".lrc-warning-retry").addEventListener("click", () => {
    poolCache.clear();
    const ready = nodeSearchReady();
    setNodeWarning(!ready);
    if (ready) {
      renderResults();
      searchInput.focus();
    }
  });
  dialog.querySelector(".lrc-warning-reload").addEventListener("click", () => location.reload());

  removeMissingBtn.addEventListener("click", () => {
    const list = currentList();
    const missing = list.filter((name) => name !== "..." && !isKnownNode(name));
    if (!missing.length) return;
    recordUndo();
    for (let i = list.length - 1; i >= 0; i -= 1) {
      if (list[i] !== "..." && !isKnownNode(list[i])) list.splice(i, 1);
    }
    renderRows();
  });

  exportBtn.addEventListener("click", () => {
    const payload = JSON.stringify({ types: collectDraft() }, null, 2);
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "link-release-customizer.json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Exported lists.");
  });

  importBtn.addEventListener("click", () => importFile.click());

  importFile.addEventListener("change", async () => {
    const file = importFile.files?.[0];
    importFile.value = "";
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const imported = normalizeTypes(data?.types ?? data);
      if (!imported) {
        errorEl.textContent = "Import failed: no valid types found.";
        return;
      }
      recordUndo();
      draft = imported;
      currentType = Object.keys(draft)[0] ?? "IMAGE";
      if (!draft[currentType]) draft[currentType] = { out: [], in: [] };
      errorEl.textContent = "";
      renderAll();
      showToast("Imported lists. Save to keep them.");
    } catch (error) {
      errorEl.textContent = `Import failed: ${error?.message ?? error}`;
    }
  });

  undoBtn.addEventListener("click", undo);
  redoBtn.addEventListener("click", redo);
  dialog.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key !== "z" && key !== "y") return;
    const target = event.target;
    if (
      target?.tagName === "INPUT" ||
      target?.tagName === "TEXTAREA" ||
      target?.tagName === "SELECT" ||
      target?.isContentEditable
    ) {
      return;
    }
    event.preventDefault();
    if (key === "y" || event.shiftKey) redo();
    else undo();
  });

  for (const button of dialog.querySelectorAll(".lrc-sort button")) {
    button.addEventListener("click", () => {
      sortAZ = button.dataset.sort === "az";
      renderSort();
      setSetting(SETTING_SORT, sortAZ);
      renderResults();
      searchInput.focus();
    });
  }

  addRestBtn.addEventListener("click", () => {
    const list = currentList();
    if (list.includes("...")) {
      showToast("Remaining defaults are already included.");
      return;
    }
    recordUndo();
    list.push("...");
    renderRows();
  });

  dialog.querySelector(".lrc-reset").addEventListener("click", async () => {
    const ok = await confirmAction(
      "Reset every type, list and setting to the shipped defaults? Your saved configuration will be deleted.",
      "Reset all",
    );
    if (!ok) return;
    await clearUserTypes();
    userTypes = null;
    draft = clone(defaults.types ?? {});
    undoStack.length = 0;
    redoStack.length = 0;
    currentType = Object.keys(draft)[0] ?? "IMAGE";
    if (!draft[currentType]) draft[currentType] = { out: [], in: [] };
    await setSetting(SETTING_ENABLED, true);
    await setSetting(SETTING_LIMIT, defaults.limit ?? DEFAULT_LIMIT);
    await setSetting(SETTING_SORT, false);
    sortAZ = false;
    enabledInput.checked = true;
    limitInput.value = String(defaults.limit ?? DEFAULT_LIMIT);
    errorEl.textContent = "";
    applyAll();
    renderAll();
    initialSnapshot = snapshot();
  });

  dialog.querySelector(".lrc-save").addEventListener("click", async () => {
    const cleaned = collectDraft();

    try {
      errorEl.textContent = "";
      await setSetting(SETTING_ENABLED, enabledInput.checked);
      await setSetting(SETTING_LIMIT, clampLimit(limitInput.value));
      await saveUserTypes(cleaned);
      userTypes = cleaned;
      applyAll();
      console.info(`${LOG} saved ${Object.keys(cleaned).length} type(s)`);
      dialog.close();
    } catch (error) {
      errorEl.textContent = `Save failed: ${error?.message ?? error}`;
      console.error(`${LOG} save failed`, error);
    }
  });

  renderAll();
  dialog.showModal();
  searchInput.focus();
  initialSnapshot = snapshot();
}

// ── Context-menu entry ────────────────────────────────────────

function injectEditEntry(menu, type, direction) {
  const root = menu?.root;
  if (!root || !type) return;
  if (root.querySelector('[data-lrc-edit="1"]')) return;

  const entries = Array.from(root.querySelectorAll(".litemenu-entry"));
  const search = entries.find((entry) => entry.textContent.trim() === "Search");
  let anchor = null;

  if (search) {
    anchor = search;
  } else {
    anchor = entries.filter((entry) => entry.classList.contains("separator")).pop() ?? entries.at(-1) ?? null;
  }

  const entry = document.createElement("div");
  entry.className = "litemenu-entry submenu";
  entry.dataset.lrcEdit = "1";
  entry.textContent = "Edit Suggestions";
  entry.title = `Edit ${type} ${direction === "out" ? "output" : "input"} suggestions`;

  const stop = (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  entry.addEventListener("pointerdown", stop, true);
  entry.addEventListener("mousedown", stop, true);
  entry.addEventListener("click", (event) => {
    stop(event);
    menu.close?.();
    app.canvas.current_menu?.close?.();
    openEditor({ type, direction });
  }, true);

  if (anchor) anchor.insertAdjacentElement("afterend", entry);
  else root.appendChild(entry);
}

function wrapConnectionMenu() {
  const canvas = app.canvas;
  if (!canvas || canvas.__linkReleaseCustomizerMenuWrapped) return;
  const original = canvas.showConnectionMenu.bind(canvas);
  canvas.showConnectionMenu = (opts) => {
    const menu = original(opts);
    try {
      const slot = opts?.slotFrom ?? opts?.slotTo;
      const direction = opts?.nodeFrom ? "out" : "in";
      const title = menu?.root?.querySelector(".litemenu-title")?.textContent ?? "";
      const titleType = title.includes(" | ") ? title.split(" | ").pop().trim() : "";
      const type = titleType || (typeof slot?.type === "string" ? slot.type : "");
      injectEditEntry(menu, type, direction);
    } catch (error) {
      console.warn(`${LOG} could not add the context-menu entry`, error);
    }
    return menu;
  };
  canvas.__linkReleaseCustomizerMenuWrapped = true;
}

// ── Settings panel button + command ───────────────────────────

function injectSettingsButton() {
  let scheduled = false;
  const rowSelector = `[data-setting-id="${SETTING_ENABLED}"]`;
  const addButton = () => {
    scheduled = false;
    const row = document.querySelector(rowSelector);
    if (!row || row.querySelector(".lrc-edit-button")) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "lrc-edit-button comfyui-button";
    button.textContent = "Edit node lists…";
    button.setAttribute("aria-label", "Edit Link Customizer node lists");
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openEditor();
    });
    row.appendChild(button);
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(addButton, 50);
  };
  addButton();
  const observer = new MutationObserver((records) => {
    const addedRow = records.some((record) =>
      Array.from(record.addedNodes).some(
        (node) =>
          node.nodeType === Node.ELEMENT_NODE &&
          (node.matches?.(rowSelector) || node.querySelector?.(rowSelector)),
      ),
    );
    if (addedRow) schedule();
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

app.registerExtension({
  name: "Vaelpak.LinkCustomizer",
  settings: [
    {
      id: SETTING_ENABLED,
      name: "Enable customized link release lists",
      type: "boolean",
      defaultValue: true,
      category: ["Vaelpak", "Link Customizer", "Enabled"],
      tooltip: "Apply the per-type lists from the editor to the link-release context menu.",
      onChange: () => applyAll(),
    },
    {
      id: SETTING_LIMIT,
      name: "Maximum suggestions per type",
      type: "number",
      defaultValue: DEFAULT_LIMIT,
      attrs: { min: 1, max: 50, step: 1 },
      category: ["Vaelpak", "Link Customizer", "Limit"],
      tooltip: "How many entries a customized type shows, including its custom entries.",
      onChange: () => applyAll(),
    },
    {
      id: SETTING_SORT,
      name: "Sort search results A–Z",
      type: "boolean",
      defaultValue: false,
      category: ["Vaelpak", "Link Customizer", "Sort search results A–Z"],
      tooltip: "Sort editor search results alphabetically instead of by usage and fuzzy score.",
    },
  ],
  commands: [
    {
      id: "LinkReleaseCustomizer.Edit",
      label: "Link Customizer: Edit node lists",
      function: () => openEditor(),
    },
  ],
  async setup() {
    defaults = await loadDefaults();
    if (!defaults) {
      console.warn(`${LOG} could not load defaults; keeping core menus`);
      return;
    }
    userTypes = await loadUserTypes();

    canvasClass = await waitFor(() => app.canvas?.constructor ?? window.LGraphCanvas ?? null);
    const ext = await waitFor(() => window.comfyAPI?.slotDefaults?.slotDefaultsExtension ?? null);
    if (!canvasClass || !ext) {
      console.warn(`${LOG} core slot-defaults API not available; keeping core menus`);
      return;
    }

    wrapSetDefaults();
    wrapConnectionMenu();
    const applied = applyAll();
    injectSettingsButton();
    console.info(
      `${LOG} applied ${applied} type list(s); edit from Settings › Vaelpak › Link Customizer`,
    );

    window.__vaelpakLinkCustomizer = {
      applyAll,
      openEditor,
      get types() {
        return effectiveTypes();
      },
    };
  },
});
