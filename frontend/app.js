const API = "";
let currentRequest = null;
let currentResult = null;
let currentPlanId = null;
let uploadedFile = null;
let importedGuestsDraft = null;
let activeSource = "csv"; // "csv" | "demo"
let guestById = {};
let tableById = {};
let zones = new Set();
let selectedTableId = null;
let zoomLevel = 1;
let customCoordsEnabled = false;
let viewMode = "both"; // "both" | "hall" | "cards"

// Customizable Freeform Floorplan Studio State (persisted softly in localStorage)
const FP_PREFS_KEY = "shaadismart_floorplan_prefs_v2";
function loadFloorplanPrefs() {
  try {
    const raw = localStorage.getItem(FP_PREFS_KEY);
    if (raw) return JSON.parse(raw);
  } catch (_) {}
  return {};
}
const savedFpPrefs = loadFloorplanPrefs();
let layoutPreset = ["classic", "amphitheatre", "courtyard", "center_mandap", "custom"].includes(savedFpPrefs.layoutPreset)
  ? savedFpPrefs.layoutPreset : "classic";
let customLayout = savedFpPrefs.customLayout && typeof savedFpPrefs.customLayout === "object"
  ? savedFpPrefs.customLayout : null;
let hallDimensions = savedFpPrefs.hallDimensions && Number(savedFpPrefs.hallDimensions.length) > 0 && Number(savedFpPrefs.hallDimensions.width) > 0
  ? {
      length: Number(savedFpPrefs.hallDimensions.length),
      width: Number(savedFpPrefs.hallDimensions.width),
      unit: savedFpPrefs.hallDimensions.unit === "m" ? "m" : "ft",
    }
  : { length: 120, width: 80, unit: "ft" };
let showSightlines = Boolean(savedFpPrefs.showSightlines);

function saveFloorplanPrefs() {
  try {
    localStorage.setItem(FP_PREFS_KEY, JSON.stringify({
      layoutPreset, customLayout, hallDimensions, showSightlines,
    }));
  } catch (_) {}
}

function updateHallDimensionPill() {
  const pill = el("hallDimStatus");
  if (!pill || !window.ShaadiFloorplan?.analyzeHallDimensions) return;
  const gCount = currentResult?.assignments ? Object.keys(currentResult.assignments).length : 0;
  const tCount = currentRequest?.tables?.length || 0;
  const maxCap = currentRequest?.tables?.length ? Math.max(...currentRequest.tables.map(t => t.capacity || 8)) : Number(el("capacitySelect")?.value || 8);
  const info = window.ShaadiFloorplan.analyzeHallDimensions(hallDimensions, gCount, tCount, maxCap);
  pill.textContent = info.message;
  pill.className = `studio-pill${info.status === "ideal" ? " clear" : (info.status === "snug" ? " snug" : " tight")}`;
}

const el = id => document.getElementById(id);

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

function notice(message, error = false) {
  const n = el("notice");
  n.hidden = false;
  n.textContent = message;
  n.className = "notice" + (error ? " error" : "");
}

function clearNotice() {
  el("notice").hidden = true;
}

async function api(path, options = {}) {
  const isForm = options.body instanceof FormData;
  const headers = isForm ? { ...(options.headers || {}) } : { "Content-Type": "application/json", ...(options.headers || {}) };
  const response = await fetch(API + path, { ...options, headers });
  const data = await response.json().catch(() => ({ detail: "Invalid server response" }));
  if (!response.ok) throw new Error(data.detail || `Request failed (${response.status})`);
  return data;
}

async function health() {
  const statusEl = el("apiStatus");
  if (statusEl) statusEl.textContent = "Checking backend…";
  try {
    await api("/health");
    if (statusEl) {
      statusEl.textContent = "Backend connected";
      statusEl.style.color = "var(--green)";
    }
  } catch (e) {
    if (statusEl) {
      statusEl.textContent = "Backend offline";
      statusEl.style.color = "var(--red)";
    }
    notice(`Could not reach FastAPI at this page origin: ${e.message}. Keep uvicorn running and refresh.`, true);
  }
}

/* ── Source Tabs (CSV Import vs Demo Data) ── */
document.querySelectorAll(".source-tab").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".source-tab").forEach(b => {
      b.classList.remove("active");
      b.setAttribute("aria-selected", "false");
    });
    btn.classList.add("active");
    btn.setAttribute("aria-selected", "true");
    const tab = btn.dataset.tab;
    el("csvTabPanel").hidden = tab !== "csv";
    el("demoTabPanel").hidden = tab !== "demo";
  });
});

/* ── Sync capacity selectors ── */
el("capacitySelect").addEventListener("change", () => {
  el("demoCapacitySelect").value = el("capacitySelect").value;
});
el("demoCapacitySelect").addEventListener("change", () => {
  el("capacitySelect").value = el("demoCapacitySelect").value;
});

/* ── Drag-and-Drop CSV Upload ── */
function setSelectedFile(file) {
  if (!file) return;
  uploadedFile = file;
  el("csvDropzone").classList.add("has-file");
  el("csvFileName").textContent = `${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
  if (el("autoOptimizeCheck").checked) {
    importAndOptimizeCSV();
  }
}

el("csvFileInput").addEventListener("change", e => {
  const file = e.target.files?.[0];
  if (file) setSelectedFile(file);
});

const dropzone = el("csvDropzone");
dropzone.addEventListener("dragover", e => {
  e.preventDefault();
  dropzone.classList.add("drag-active");
});
dropzone.addEventListener("dragleave", () => dropzone.classList.remove("drag-active"));
dropzone.addEventListener("drop", e => {
  e.preventDefault();
  dropzone.classList.remove("drag-active");
  const file = e.dataTransfer?.files?.[0];
  if (file) {
    setSelectedFile(file);
  }
});

el("downloadTemplateBtn").addEventListener("click", () => {
  window.location.href = "/templates/guests.csv";
});

function renderExtractionSummary(filename, extraction, warnings = []) {
  const bar = el("extractionBar");
  if (!extraction) {
    bar.hidden = true;
    return;
  }
  const cols = Object.values(extraction.mapped_columns || {}).join(", ");
  const warnsHtml = warnings.length
    ? `<ul class="ext-warnings">${warnings.map(w => `<li>${escapeHtml(w)}</li>`).join("")}</ul>`
    : "";
  bar.innerHTML = `
    <div class="ext-top">
      <div class="ext-title">✓ Extracted from ${escapeHtml(filename)}</div>
      <small style="color:var(--muted)">Mapped columns: ${escapeHtml(cols || "auto")}</small>
    </div>
    <div class="ext-badges">
      <span class="ext-pill">${extraction.guest_count} guests</span>
      <span class="ext-pill">${extraction.family_count} families</span>
      <span class="ext-pill acc">♿ ${extraction.wheelchair_count} mobility</span>
      <span class="ext-pill gp">★ ${extraction.grandparent_count} grandparents</span>
      <span class="ext-pill">${extraction.must_sit_pairs} must-sit pairs</span>
      <span class="ext-pill">${extraction.cannot_sit_pairs} separate pairs</span>
      <span class="ext-pill">${extraction.guardian_pairs} guardian links</span>
      <span class="ext-pill">${extraction.recommended_table_count} tables @ ${extraction.table_capacity}/table</span>
      ${warnings.length ? `<span class="ext-pill warn">${warnings.length} notice(s)</span>` : ""}
    </div>
    ${warnsHtml}
  `;
  bar.hidden = false;
}

/* ── Visual Venue Zone Builder ── */
function addZoneRow(z = { zone: "New Zone", table_count: 2, warmth: "neutral", accessible: false, drafty: false }) {
  const container = el("zoneRowsContainer");
  const row = document.createElement("div");
  row.className = "zone-row";
  row.innerHTML = `
    <input type="text" class="z-name" value="${escapeHtml(z.zone)}" placeholder="Zone name" />
    <input type="number" class="z-count" min="1" max="100" value="${Number(z.table_count) || 1}" title="Number of tables" />
    <select class="z-warmth" title="Warmth">
      <option value="warm" ${z.warmth === "warm" ? "selected" : ""}>Warm</option>
      <option value="neutral" ${z.warmth === "neutral" ? "selected" : ""}>Neutral</option>
      <option value="cool" ${z.warmth === "cool" ? "selected" : ""}>Cool</option>
    </select>
    <label class="mini-check" title="Accessible + aisle clearance + wheelchair turning space">
      <input type="checkbox" class="z-acc" ${z.accessible ? "checked" : ""} />♿ Acc
    </label>
    <label class="mini-check" title="Drafty / near entrance doors">
      <input type="checkbox" class="z-draft" ${z.drafty ? "checked" : ""} />≈ Draft
    </label>
    <button type="button" class="rm-btn" title="Remove zone">×</button>
  `;
  row.querySelector(".rm-btn").addEventListener("click", () => row.remove());
  container.appendChild(row);
}

function getVisualZoneConfigs() {
  const rows = [...document.querySelectorAll("#zoneRowsContainer .zone-row")];
  if (!rows.length) return null;
  const capacity = Number(el("capacitySelect").value) || 8;
  return rows.map(row => ({
    zone: row.querySelector(".z-name").value.trim() || "Main Hall",
    table_count: Math.max(0, Number(row.querySelector(".z-count").value) || 0),
    capacity,
    warmth: row.querySelector(".z-warmth").value,
    accessible: row.querySelector(".z-acc").checked,
    aisle_clearance: row.querySelector(".z-acc").checked,
    wheelchair_turning_space: row.querySelector(".z-acc").checked,
    drafty: row.querySelector(".z-draft").checked,
  })).filter(z => z.table_count > 0);
}

function syncZoneRowsFromCurrentPlan() {
  if (!currentRequest?.tables?.length) return;
  const grouped = new Map();
  for (const t of currentRequest.tables) {
    const z = t.zone || "Main Hall";
    if (!grouped.has(z)) {
      grouped.set(z, {
        zone: z,
        table_count: 0,
        warmth: t.warmth || "neutral",
        accessible: Boolean(t.accessible && t.aisle_clearance && t.wheelchair_turning_space),
        drafty: Boolean(t.drafty),
      });
    }
    grouped.get(z).table_count += 1;
  }
  el("zoneRowsContainer").innerHTML = "";
  for (const z of grouped.values()) addZoneRow(z);
}

el("addZoneRowBtn").addEventListener("click", () => addZoneRow());
el("syncZonesFromPlanBtn").addEventListener("click", () => {
  if (!currentRequest) {
    notice("Generate or import a plan first to load its zones.", true);
    return;
  }
  syncZoneRowsFromCurrentPlan();
  notice("Loaded current venue zones into the editor.");
});

/* ── Visual Relationship Rule Builder ── */
function populateRuleDropdowns() {
  const guests = currentRequest?.guests || [];
  if (!guests.length) {
    el("ruleBuilderControls").hidden = true;
    el("ruleBuilderHint").hidden = false;
    el("activeRulesList").innerHTML = "";
    return;
  }
  el("ruleBuilderControls").hidden = false;
  el("ruleBuilderHint").hidden = true;
  const opts = guests.map(g => `<option value="${escapeHtml(g.guest_id)}">${escapeHtml(g.name)} (${escapeHtml(g.guest_id)})</option>`).join("");
  el("ruleGuestASelect").innerHTML = opts;
  el("ruleGuestBSelect").innerHTML = opts;
  if (guests.length > 1) el("ruleGuestBSelect").selectedIndex = 1;
  renderActiveRules();
}

function renderActiveRules() {
  const list = el("activeRulesList");
  list.innerHTML = "";
  if (!currentRequest?.guests) return;
  const seenMust = new Set();
  const seenCannot = new Set();
  const pills = [];

  for (const g of currentRequest.guests) {
    for (const o of (g.must_sit_with || [])) {
      const key = [g.guest_id, o].sort().join("|");
      if (!seenMust.has(key)) {
        seenMust.add(key);
        pills.push({ type: "must", a: g.guest_id, b: o, text: `Together: ${guestById[g.guest_id]?.name || g.guest_id} + ${guestById[o]?.name || o}` });
      }
    }
    for (const o of (g.cannot_sit_with || [])) {
      const key = [g.guest_id, o].sort().join("|");
      if (!seenCannot.has(key)) {
        seenCannot.add(key);
        pills.push({ type: "cannot", a: g.guest_id, b: o, text: `Apart: ${guestById[g.guest_id]?.name || g.guest_id} ≠ ${guestById[o]?.name || o}` });
      }
    }
    if (g.guardian_id) {
      pills.push({ type: "guardian", a: g.guardian_id, b: g.guest_id, text: `Guardian: ${guestById[g.guardian_id]?.name || g.guardian_id} → ${g.name}` });
    }
  }

  if (!pills.length) {
    list.innerHTML = '<small class="panel-hint">No explicit guest pairs yet. Use the dropdowns above to add one.</small>';
    return;
  }
  pills.forEach(p => {
    const span = document.createElement("span");
    span.className = `rule-pill ${p.type}`;
    span.innerHTML = `${escapeHtml(p.text)} <button type="button" title="Remove rule">×</button>`;
    span.querySelector("button").addEventListener("click", () => {
      const ga = guestById[p.a], gb = guestById[p.b];
      if (p.type === "must") {
        if (ga) ga.must_sit_with = (ga.must_sit_with || []).filter(x => x !== p.b);
        if (gb) gb.must_sit_with = (gb.must_sit_with || []).filter(x => x !== p.a);
      } else if (p.type === "cannot") {
        if (ga) ga.cannot_sit_with = (ga.cannot_sit_with || []).filter(x => x !== p.b);
        if (gb) gb.cannot_sit_with = (gb.cannot_sit_with || []).filter(x => x !== p.a);
      } else if (p.type === "guardian") {
        if (gb) gb.guardian_id = null;
      }
      renderActiveRules();
    });
    list.appendChild(span);
  });
}

el("addRuleBtn").addEventListener("click", () => {
  if (!currentRequest) return;
  const type = el("ruleTypeSelect").value;
  const a = el("ruleGuestASelect").value;
  const b = el("ruleGuestBSelect").value;
  if (!a || !b || a === b) {
    notice("Select two different guests for a relationship rule.", true);
    return;
  }
  const ga = guestById[a], gb = guestById[b];
  if (!ga || !gb) return;
  if (type === "must") {
    ga.must_sit_with = [...new Set([...(ga.must_sit_with || []), b])];
    gb.must_sit_with = [...new Set([...(gb.must_sit_with || []), a])];
  } else if (type === "cannot") {
    ga.cannot_sit_with = [...new Set([...(ga.cannot_sit_with || []), b])];
    gb.cannot_sit_with = [...new Set([...(gb.cannot_sit_with || []), a])];
  } else if (type === "guardian") {
    gb.guardian_id = a;
  }
  renderActiveRules();
  notice(`Added rule. Click "Apply & re-optimize" to update the seating plan and floorplan.`);
});

/* ── Power-user JSON overrides (preserved) ── */
function applyVenueAndRelationshipConfig(request) {
  const venueEl = el("venueConfig");
  const venueText = venueEl ? venueEl.value.trim() : "";
  if (venueText) {
    let venue;
    try { venue = JSON.parse(venueText); } catch (e) { throw new Error("Venue layout JSON is invalid: " + e.message); }
    if (!venue || Array.isArray(venue) || typeof venue !== "object") {
      throw new Error("Venue layout must be a JSON object keyed by table IDs.");
    }
    const ids = new Set(request.tables.map(t => t.table_id));
    for (const [id, settings] of Object.entries(venue)) {
      if (!ids.has(id)) throw new Error(`Venue layout references unknown table ${id}. Check IDs such as T01, T02.`);
      if (!settings || typeof settings !== "object") throw new Error(`Settings for ${id} must be a JSON object.`);
      Object.assign(request.tables.find(t => t.table_id === id), settings);
    }
  }
  const rulesEl = el("relationshipConfig");
  const rulesText = rulesEl ? rulesEl.value.trim() : "";
  if (rulesText) {
    let rules;
    try { rules = JSON.parse(rulesText); } catch (e) { throw new Error("Guest relationship JSON is invalid: " + e.message); }
    const gm = Object.fromEntries(request.guests.map(g => [g.guest_id, g]));
    const pairs = (key, field) => {
      for (const pair of (rules[key] || [])) {
        if (!Array.isArray(pair) || pair.length !== 2) throw new Error(`${key} entries must be pairs of guest IDs.`);
        for (const id of pair) if (!gm[id]) throw new Error(`Rule references unknown guest ${id}.`);
        gm[pair[0]][field] = [...new Set([...(gm[pair[0]][field] || []), pair[1]])];
        gm[pair[1]][field] = [...new Set([...(gm[pair[1]][field] || []), pair[0]])];
      }
    };
    pairs("must_sit_together", "must_sit_with");
    pairs("cannot_sit_together", "cannot_sit_with");
    for (const pair of (rules.guardian_child_pairs || [])) {
      if (!Array.isArray(pair) || pair.length !== 2 || !gm[pair[0]] || !gm[pair[1]]) {
        throw new Error("guardian_child_pairs must be [guardianID, childID] pairs with valid guest IDs.");
      }
      gm[pair[1]].guardian_id = pair[0];
    }
    for (const group of (rules.family_groups || [])) {
      if (!Array.isArray(group) || group.length < 2) throw new Error("family_groups entries need at least two guest IDs.");
      for (const id of group) if (!gm[id]) throw new Error(`Family group references unknown guest ${id}.`);
      const label = "custom_family_" + group.join("_");
      for (const id of group) {
        gm[id].group = label;
        gm[id].group_together = true;
      }
    }
  }
  return request;
}

function prepareMaps() {
  guestById = Object.fromEntries(currentRequest.guests.map(g => [g.guest_id, g]));
  tableById = Object.fromEntries(currentRequest.tables.map(t => [t.table_id, t]));
  zones = new Set(currentRequest.tables.map(t => t.zone || "Main Hall"));
  const select = el("zoneFilter");
  const prev = select.value;
  select.innerHTML = '<option value="all">All zones</option>';
  [...zones].sort().forEach(z => {
    const o = document.createElement("option");
    o.value = z;
    o.textContent = z;
    select.appendChild(o);
  });
  if ([...zones].includes(prev)) select.value = prev;
  syncZoneRowsFromCurrentPlan();
  populateRuleDropdowns();
}

/* ── One-Go CSV Import & Optimize ── */
async function importAndOptimizeCSV() {
  clearNotice();
  if (!uploadedFile) {
    notice("Choose or drop an Excel-exported guest_list.csv file first (or click 'Sample CSV').", true);
    return;
  }
  const btn = el("importOptimizeBtn");
  btn.disabled = true;
  btn.textContent = "Extracting & solving…";
  try {
    const capacity = Number(el("capacitySelect").value) || 8;
    const form = new FormData();
    form.append("file", uploadedFile);
    form.append("capacity", String(capacity));
    form.append("time_limit_seconds", "15");
    const venueOverrides = el("venueConfig")?.value.trim() || "";
    if (venueOverrides) form.append("venue_overrides", venueOverrides);
    const data = await api("/import/csv/optimize", { method: "POST", body: form });

    renderExtractionSummary(data.filename, data.extraction, data.warnings);
    activeSource = "csv";
    currentRequest = data.request;
    currentResult = data.result;
    importedGuestsDraft = data.request.guests;
    currentPlanId = null;
    selectedTableId = null;

    if (el("relationshipConfig")?.value.trim()) {
      currentRequest = applyVenueAndRelationshipConfig(currentRequest);
      currentResult = await api("/optimize", { method: "POST", body: JSON.stringify(currentRequest) });
    }

    if (!currentResult.assignments || Object.keys(currentResult.assignments).length === 0) {
      prepareMaps();
      render();
      throw new Error((currentResult.message || "No valid arrangement found.") + " " + (currentResult.diagnostics || []).join(" "));
    }

    prepareMaps();
    render();
    notice(
      `Imported ${data.extraction.guest_count} guests from ${data.filename} and generated ${currentRequest.tables.length} tables (${capacity} seats/table) in ${Number(currentResult.solver_wall_time_seconds || 0).toFixed(2)}s! Save the plan before drag-and-drop or CSV export.`
    );
  } catch (e) {
    notice(e.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = "✦ Import & generate plan";
  }
}

/* ── Demo Data Generation (preserved) ── */
async function generateDemo() {
  clearNotice();
  const btn = el("optimizeBtn");
  btn.disabled = true;
  btn.textContent = "Solving seating…";
  try {
    const capacity = Number(el("demoCapacitySelect").value);
    const count = Number(el("guestCountSelect").value);
    activeSource = "demo";
    el("extractionBar").hidden = true;
    currentRequest = await api(`/demo/data-400?capacity=${capacity}&guests=${count}`);
    currentRequest = applyVenueAndRelationshipConfig(currentRequest);
    currentResult = await api("/optimize", { method: "POST", body: JSON.stringify(currentRequest) });
    if (!currentResult.assignments || Object.keys(currentResult.assignments).length === 0) {
      prepareMaps();
      render();
      throw new Error((currentResult.message || "No valid arrangement found.") + " " + (currentResult.diagnostics || []).join(" "));
    }
    currentPlanId = null;
    selectedTableId = null;
    prepareMaps();
    render();
    notice(`Demo plan generated for ${count} guests with ${capacity} seats per table. Save it before manual edits or export.`);
  } catch (e) {
    notice(e.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = "✦ Generate seating plan";
  }
}

/* ── Apply Visual Venue Zones & Rules + Re-optimize ── */
async function applyVenueAndReoptimize() {
  clearNotice();
  if (!currentRequest) {
    notice("Import a CSV or generate a demo plan first.", true);
    return;
  }
  const btn = el("applyVenueBtn");
  btn.disabled = true;
  btn.textContent = "Re-optimizing…";
  try {
    const capacity = Number(el("capacitySelect").value) || 8;
    const visualZones = getVisualZoneConfigs();
    if (visualZones && visualZones.length) {
      const nextTables = [];
      let idx = 1;
      const estimatedTotal = visualZones.reduce((s, z) => s + z.table_count, 0);
      for (const z of visualZones) {
        for (let k = 0; k < z.table_count; k++) {
          const tid = estimatedTotal < 100 ? `T${String(idx).padStart(2, "0")}` : `T${String(idx).padStart(3, "0")}`;
          nextTables.push({
            table_id: tid,
            capacity: z.capacity || capacity,
            zone: z.zone,
            warmth: z.warmth,
            accessible: z.accessible,
            aisle_clearance: z.aisle_clearance,
            wheelchair_turning_space: z.wheelchair_turning_space,
            drafty: z.drafty,
            layout_x: null,
            layout_y: null,
          });
          idx++;
        }
      }
      // Ensure enough seats for all guests
      while (nextTables.reduce((s, t) => s + t.capacity, 0) < currentRequest.guests.length && nextTables.length < 200) {
        const tid = `T${String(nextTables.length + 1).padStart(3, "0")}`;
        nextTables.push({
          table_id: tid,
          capacity,
          zone: "Main Hall",
          warmth: "neutral",
          accessible: false,
          aisle_clearance: false,
          wheelchair_turning_space: false,
          drafty: false,
          layout_x: null,
          layout_y: null,
        });
      }
      currentRequest.tables = nextTables;
    }
    currentRequest = applyVenueAndRelationshipConfig(currentRequest);
    currentRequest.previous_assignment = { ...(currentResult?.assignments || {}) };
    currentResult = await api("/optimize", { method: "POST", body: JSON.stringify(currentRequest) });
    if (!currentResult.assignments || Object.keys(currentResult.assignments).length === 0) {
      render();
      throw new Error((currentResult.message || "No valid arrangement found.") + " " + (currentResult.diagnostics || []).join(" "));
    }
    currentPlanId = null;
    selectedTableId = null;
    prepareMaps();
    render();
    notice(`Venue zones & rules applied! Re-optimized ${currentRequest.guests.length} guests across ${currentRequest.tables.length} tables.`);
  } catch (e) {
    notice(e.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = "Apply & re-optimize";
  }
}

/* ── Late RSVP Re-optimization (preserved + enhanced) ── */
async function addLateGuest() {
  clearNotice();
  if (!currentRequest || !currentResult) {
    notice("Import a CSV or generate a seating plan first.", true);
    return;
  }
  const name = el("newGuestName").value.trim();
  if (!name) {
    notice("Enter the new guest's name.", true);
    return;
  }
  const family = el("newGuestFamily").value.trim() || "Late RSVP";
  const mobility = el("newGuestMobility").value;
  const warmthPref = el("newGuestWarmth").value;
  const isGrandparent = el("newGuestGrandparent").checked;
  const guestId = `LATE${Date.now().toString().slice(-5)}`;

  currentRequest.guests.push({
    guest_id: guestId,
    name,
    group: family,
    mobility,
    is_grandparent: isGrandparent,
    warmth_preference: warmthPref,
    must_sit_with: [],
    cannot_sit_with: [],
    group_together: false,
    guardian_id: null,
  });

  const capacity = Number(el("capacitySelect").value) || 8;
  while (currentRequest.tables.reduce((s, t) => s + t.capacity, 0) < currentRequest.guests.length) {
    const n = currentRequest.tables.length + 1;
    currentRequest.tables.push({
      table_id: `T${String(n).padStart(3, "0")}`,
      capacity,
      accessible: mobility === "limited_mobility",
      aisle_clearance: mobility === "limited_mobility",
      wheelchair_turning_space: mobility === "limited_mobility",
      drafty: false,
      warmth: "neutral",
      zone: mobility === "limited_mobility" ? "Accessible Lounge" : "Main Hall",
      layout_x: null,
      layout_y: null,
    });
  }
  currentRequest.previous_assignment = { ...(currentResult.assignments || {}) };
  try {
    currentResult = await api("/optimize", { method: "POST", body: JSON.stringify(currentRequest) });
    if (!currentResult.assignments || Object.keys(currentResult.assignments).length === 0) {
      throw new Error((currentResult.message || "No valid plan found.") + " " + (currentResult.diagnostics || []).join(" "));
    }
    currentPlanId = null;
    el("newGuestName").value = "";
    el("newGuestFamily").value = "";
    el("newGuestGrandparent").checked = false;
    el("newGuestMobility").value = "standard";
    el("newGuestWarmth").value = "any";
    prepareMaps();
    render();
    notice(
      `Added ${name} (${family}) and re-optimized ${currentRequest.guests.length} guests. ` +
      `Only ${currentResult.changed_from_previous_plan ?? 0} guest(s) moved; save this new plan.`
    );
  } catch (e) {
    currentRequest.guests.pop();
    notice(e.message, true);
  }
}

/* ── Floorplan Inspector & Legend ── */
function renderInspector() {
  const box = el("tableInspector");
  if (!selectedTableId || !tableById[selectedTableId] || !currentResult?.assignments) {
    box.hidden = true;
    return;
  }
  const t = tableById[selectedTableId];
  const seated = Object.keys(currentResult.assignments).filter(g => currentResult.assignments[g] === t.table_id);
  const fullAcc = t.accessible && t.aisle_clearance && t.wheelchair_turning_space;
  box.innerHTML = `
    <div class="inspector-info">
      <strong>Selected: Table ${escapeHtml(t.table_id)} (${seated.length}/${t.capacity})</strong>
      <small>${escapeHtml(t.zone || "Main Hall")} · ${escapeHtml(t.warmth || "neutral")} ${fullAcc ? "· ♿ Accessible" : ""} ${t.drafty ? "· Drafty" : ""}</small>
    </div>
    <div class="inspector-chips"></div>
    <div style="display:flex;gap:7px">
      <button type="button" class="btn secondary small-btn" id="jumpToCardBtn">View card ↓</button>
      <button type="button" class="btn ghost small-btn" id="clearSelectBtn">Close</button>
    </div>
  `;
  const chips = box.querySelector(".inspector-chips");
  seated.forEach(gid => chips.appendChild(makeGuestChip(gid)));
  box.querySelector("#clearSelectBtn").addEventListener("click", () => {
    selectedTableId = null;
    render();
  });
  box.querySelector("#jumpToCardBtn").addEventListener("click", () => {
    const card = document.querySelector(`.table-card[data-table="${CSS.escape(selectedTableId)}"]`);
    if (card) {
      if (viewMode === "hall") setViewMode("both");
      card.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  });
  box.hidden = false;
}

function renderZoneLegend(zoneInfos) {
  const container = el("zoneLegend");
  container.innerHTML = "";
  for (const z of (zoneInfos || [])) {
    const span = document.createElement("span");
    span.className = "leg-item";
    span.innerHTML = `<i class="leg-swatch" style="background:${z.style.fill};border-color:${z.style.border}"></i>${escapeHtml(z.name)} (${z.count})`;
    container.appendChild(span);
  }
}

function makeGuestChip(gid) {
  const guest = guestById[gid];
  const isWheel = guest?.mobility === "limited_mobility";
  const isGP = Boolean(guest?.is_grandparent);
  const chip = document.createElement("span");
  chip.className = "guest-chip" + (isWheel ? " wheelchair" : (isGP ? " special" : ""));
  chip.draggable = true;
  const famColor = window.ShaadiFloorplan?.getFamilyColor(guest?.group) || "#c25a3c";
  chip.title = `${guest?.name || gid} · ${guest?.group || "General"} — Drag to any table card or floorplan table`;
  chip.innerHTML = `<i class="fam-dot" style="background:${famColor}"></i>${escapeHtml(guest?.name || gid)}${isWheel ? " ♿" : ""}${isGP ? " ★" : ""}`;
  chip.addEventListener("dragstart", e => e.dataTransfer.setData("text/guest-id", gid));
  return chip;
}

function applyZoom() {
  el("zoomLabel").textContent = `${Math.round(zoomLevel * 100)}%`;
  el("floorplanCanvas").style.width = `${Math.round(zoomLevel * 100)}%`;
}

function setViewMode(mode) {
  viewMode = mode;
  document.querySelectorAll(".seg-btn").forEach(b => b.classList.toggle("active", b.dataset.view === mode));
  el("floorplanSection").classList.toggle("view-hidden", mode === "cards");
  el("tablesGrid").classList.toggle("view-hidden", mode === "hall");
}

/* ── Main Render ── */
function render() {
  const assignments = currentResult?.assignments || {};
  const seatedCount = Object.keys(assignments).length;
  el("guestCount").textContent = seatedCount ? seatedCount.toLocaleString() : "—";
  el("tableCount").textContent = currentRequest ? currentRequest.tables.length : "—";
  el("tableCapacity").textContent = currentRequest
    ? `${currentRequest.tables.reduce((s, t) => s + t.capacity, 0)} total seats`
    : "Capacity overview";
  if (el("solverStatus")) el("solverStatus").textContent = currentResult?.status || "Ready";
  if (el("solverMeta")) {
    el("solverMeta").textContent = currentResult?.solver_wall_time_seconds != null
      ? `OR-Tools · ${Number(currentResult.solver_wall_time_seconds).toFixed(2)}s`
      : "OR-Tools CP-SAT";
  }
  el("changedCount").textContent = currentResult?.changed_from_previous_plan ?? "0";
  el("planMessage").textContent = currentResult?.message || "Seating plan loaded.";
  el("saveBtn").disabled = !seatedCount;
  if (el("saveLayoutBtn")) el("saveLayoutBtn").disabled = !seatedCount;
  el("exportBtn").disabled = !currentPlanId;
  el("printBtn").disabled = !seatedCount;

  const search = el("searchInput").value.trim().toLowerCase();
  const zone = el("zoneFilter").value;

  // Always keep live hall dimension assessment current
  updateHallDimensionPill();

  // Render dynamic top-down wedding hall floorplan
  if (window.ShaadiFloorplan && currentRequest && seatedCount) {
    const fpInfo = window.ShaadiFloorplan.renderFloorplan(el("floorplanCanvas"), {
      tables: currentRequest.tables,
      assignments,
      guestById,
      search,
      zoneFilter: zone,
      selectedTableId,
      useCustomCoords: customCoordsEnabled,
      layoutPreset: layoutPreset === "custom" ? "classic" : layoutPreset,
      customLayout: layoutPreset === "custom" ? customLayout : null,
      hallDimensions,
      showSightlines,
      escapeHtml,
      onSelectTable: tid => {
        selectedTableId = selectedTableId === tid ? null : tid;
        render();
      },
      onDropGuest: async (gid, tid) => {
        await moveGuest(gid, tid);
      },
      onCustomLayoutChange: snap => {
        customLayout = snap;
        layoutPreset = "custom";
        if (el("layoutPresetSelect")) el("layoutPresetSelect").value = "custom";
        saveFloorplanPrefs();
        // Refresh sightline badge smoothly without full DOM teardown unless needed
        const info = window.ShaadiFloorplan.computeLayout(currentRequest.tables, {
          layoutPreset: "classic",
          customLayout,
          hallDimensions,
          guestCount: seatedCount,
        });
        const sightPill = el("sightlineStatus");
        if (sightPill && info.totalZones > 0) {
          const allClear = info.clearCount === info.totalZones;
          sightPill.hidden = false;
          sightPill.textContent = allClear
            ? `◉ Stage visible: ${info.clearCount}/${info.totalZones} zones`
            : `⚠ Stage view: ${info.clearCount}/${info.totalZones} clear`;
          sightPill.className = `studio-pill ${allClear ? "clear" : "snug"}`;
        }
      },
    });
    renderZoneLegend(fpInfo.zones);
    el("customCoordsWrap").hidden = !fpInfo.hasCustomCoords;
    const sightPill = el("sightlineStatus");
    if (sightPill && fpInfo.totalZones > 0) {
      const allClear = fpInfo.clearCount === fpInfo.totalZones;
      sightPill.hidden = false;
      sightPill.textContent = allClear
        ? `◉ Stage visible: ${fpInfo.clearCount}/${fpInfo.totalZones} zones`
        : `⚠ Stage view: ${fpInfo.clearCount}/${fpInfo.totalZones} clear`;
      sightPill.className = `studio-pill ${allClear ? "clear" : "snug"}`;
    }
    el("floorplanSub").textContent = `${currentRequest.tables.length} tables · ${fpInfo.zones.length} zone(s) · ${seatedCount} seated · Drag Mandap, zones, ◢ corner, or doors anywhere`;
    applyZoom();
    renderInspector();
  }

  // Render Table Cards Grid
  const grid = el("tablesGrid");
  grid.innerHTML = "";
  if (!currentRequest || !seatedCount) return;

  const summary = currentRequest.tables.map(t => {
    const guests = Object.keys(assignments).filter(g => assignments[g] === t.table_id);
    return { ...t, guest_ids: guests, occupied: guests.length, remaining: t.capacity - guests.length };
  })
    .filter(t => zone === "all" || t.zone === zone)
    .filter(t => !search || t.table_id.toLowerCase().includes(search)
      || (t.zone || "").toLowerCase().includes(search)
      || t.guest_ids.some(g => (guestById[g]?.name || g).toLowerCase().includes(search)
        || (guestById[g]?.group || "").toLowerCase().includes(search)));

  if (!summary.length) {
    grid.innerHTML = '<div class="empty"><h3>No matching tables</h3><p>Try another search term or zone filter.</p></div>';
    return;
  }

  summary.forEach(t => {
    const zStyle = window.ShaadiFloorplan?.getZoneStyle(t.zone, [t]) || { border: "#dfc5b4" };
    const card = document.createElement("article");
    card.className = "table-card" + (selectedTableId === t.table_id ? " selected-card" : "");
    card.style.borderTopColor = zStyle.border;
    card.dataset.table = t.table_id;

    card.addEventListener("dragover", e => { e.preventDefault(); card.classList.add("drag-over"); });
    card.addEventListener("dragleave", () => card.classList.remove("drag-over"));
    card.addEventListener("drop", async e => {
      e.preventDefault();
      card.classList.remove("drag-over");
      const gid = e.dataTransfer.getData("text/guest-id");
      if (gid) await moveGuest(gid, t.table_id);
    });

    const fullAcc = t.accessible && t.aisle_clearance && t.wheelchair_turning_space;
    const warmCls = t.warmth === "warm" ? "warm-t" : (t.warmth === "cool" ? "cool-t" : "warm");
    const tags = [
      fullAcc ? '<span class="tag">♿ Accessible</span>' : "",
      t.drafty ? '<span class="tag draft">≈ Drafty</span>' : "",
      `<span class="tag ${warmCls}">${escapeHtml(t.warmth)}</span>`,
    ].join("");

    card.innerHTML = `
      <div class="table-head">
        <div>
          <h3>${escapeHtml(t.table_id)}</h3>
          <small>${escapeHtml(t.zone || "Main Hall")} · ${t.capacity} seats</small>
        </div>
        <span class="occupancy ${t.remaining === 0 ? "full" : ""}">${t.occupied}/${t.capacity}</span>
      </div>
      <div class="chips"></div>
      <div class="table-tags">${tags}</div>
    `;
    const chips = card.querySelector(".chips");
    t.guest_ids.forEach(gid => chips.appendChild(makeGuestChip(gid)));
    grid.appendChild(card);
  });
}

/* ── SQLite Save / Load / Validated Move ── */
async function savePlan() {
  clearNotice();
  try {
    const data = await api("/plans/save", {
      method: "POST",
      body: JSON.stringify({ request: currentRequest, result: currentResult }),
    });
    currentPlanId = data.plan_id;
    el("exportBtn").disabled = false;
    notice(`Plan saved locally as #${currentPlanId}. You can now export CSV and make rule-checked drag-and-drop moves.`);
  } catch (e) {
    notice(e.message, true);
  }
}

async function loadSaved() {
  clearNotice();
  try {
    const data = await api("/plans/latest");
    if (!data.saved) throw new Error(data.message);
    currentRequest = data.request;
    currentResult = data.result;
    currentPlanId = data.plan_id;
    selectedTableId = null;
    prepareMaps();
    render();
    el("exportBtn").disabled = false;
    notice(`Loaded saved plan #${currentPlanId} from ${data.created_at}.`);
  } catch (e) {
    notice(e.message, true);
  }
}

async function moveGuest(gid, table) {
  if (!currentPlanId) {
    notice("Save the plan first so manual moves are validated and stored in SQLite.", true);
    return;
  }
  try {
    const data = await api(`/plans/${currentPlanId}/move`, {
      method: "POST",
      body: JSON.stringify({ guest_id: gid, target_table: table }),
    });
    currentResult = data.result;
    render();
    notice(`${guestById[gid]?.name || gid} moved to ${table}. All rules passed and floorplan updated.`);
  } catch (e) {
    notice(e.message, true);
  }
}

/* ── Event Bindings ── */
el("importOptimizeBtn").addEventListener("click", importAndOptimizeCSV);
el("optimizeBtn").addEventListener("click", generateDemo);
el("applyVenueBtn").addEventListener("click", applyVenueAndReoptimize);
el("addGuestBtn").addEventListener("click", addLateGuest);
el("saveBtn").addEventListener("click", savePlan);
el("loadSaved").addEventListener("click", loadSaved);
el("searchInput").addEventListener("input", () => currentResult && render());
el("zoneFilter").addEventListener("change", () => currentResult && render());
el("exportBtn").addEventListener("click", () => currentPlanId && (window.location.href = `/plans/${currentPlanId}/export.csv`));
el("printBtn").addEventListener("click", () => window.print());

document.querySelectorAll(".seg-btn").forEach(btn => btn.addEventListener("click", () => setViewMode(btn.dataset.view)));
el("customCoordsToggle").addEventListener("change", e => {
  customCoordsEnabled = e.target.checked;
  if (currentResult) render();
});
el("zoomInBtn").addEventListener("click", () => { zoomLevel = Math.min(2.2, +(zoomLevel + 0.15).toFixed(2)); applyZoom(); });
el("zoomOutBtn").addEventListener("click", () => { zoomLevel = Math.max(0.55, +(zoomLevel - 0.15).toFixed(2)); applyZoom(); });
el("zoomFitBtn").addEventListener("click", () => { zoomLevel = 1; applyZoom(); });

// Floorplan Studio Controls (presets, freeform custom mode, rotate, tidy, hall dims, sightlines, reset)
if (el("layoutPresetSelect")) {
  el("layoutPresetSelect").value = layoutPreset;
  el("layoutPresetSelect").addEventListener("change", e => {
    const chosen = e.target.value;
    if (chosen === "custom") {
      layoutPreset = "custom";
      if (!customLayout && currentRequest?.tables?.length && window.ShaadiFloorplan?.snapshotLayout) {
        const cur = window.ShaadiFloorplan.computeLayout(currentRequest.tables, {
          layoutPreset: "classic", hallDimensions, guestCount: Object.keys(currentResult?.assignments || {}).length,
        });
        customLayout = window.ShaadiFloorplan.snapshotLayout(cur);
      }
    } else {
      layoutPreset = chosen;
      customLayout = null;
    }
    saveFloorplanPrefs();
    if (currentResult) {
      render();
      notice(chosen === "custom"
        ? "Custom Layout active — drag Mandap, zones, ◢ corners, or doors freely anywhere inside the hall."
        : `Switched hall layout to ${e.target.options[e.target.selectedIndex].text}. Drag anything to customize further.`);
    }
  });
}

el("rotateStageBtn")?.addEventListener("click", () => {
  if (!currentRequest?.tables?.length || !window.ShaadiFloorplan?.rotateStageSnapshot) return;
  customLayout = window.ShaadiFloorplan.rotateStageSnapshot(currentRequest.tables, {
    layoutPreset: layoutPreset === "custom" ? "classic" : layoutPreset,
    customLayout: layoutPreset === "custom" ? customLayout : null,
    hallDimensions,
    guestCount: Object.keys(currentResult?.assignments || {}).length,
  });
  layoutPreset = "custom";
  if (el("layoutPresetSelect")) el("layoutPresetSelect").value = "custom";
  saveFloorplanPrefs();
  render();
  notice("Rotated Mandap / Stage orientation.");
});

el("tidyZonesBtn")?.addEventListener("click", () => {
  if (!currentRequest?.tables?.length || !window.ShaadiFloorplan?.tidyZonesAroundStage) return;
  customLayout = window.ShaadiFloorplan.tidyZonesAroundStage(currentRequest.tables, {
    layoutPreset: layoutPreset === "custom" ? "classic" : layoutPreset,
    customLayout: layoutPreset === "custom" ? customLayout : null,
    hallDimensions,
    guestCount: Object.keys(currentResult?.assignments || {}).length,
  });
  layoutPreset = "custom";
  if (el("layoutPresetSelect")) el("layoutPresetSelect").value = "custom";
  saveFloorplanPrefs();
  render();
  notice("Separated overlapping zones around your Mandap position.");
});

function syncDimInputsFromState() {
  if (el("hallLengthInput")) el("hallLengthInput").value = hallDimensions.length;
  if (el("hallWidthInput")) el("hallWidthInput").value = hallDimensions.width;
  if (el("hallUnitSelect")) el("hallUnitSelect").value = hallDimensions.unit;
}
function handleHallDimChange() {
  const prevUnit = hallDimensions.unit;
  const nextUnit = el("hallUnitSelect").value === "m" ? "m" : "ft";
  let len = Math.max(10, Math.min(600, Number(el("hallLengthInput").value) || (nextUnit === "m" ? 36 : 120)));
  let wid = Math.max(10, Math.min(600, Number(el("hallWidthInput").value) || (nextUnit === "m" ? 24 : 80)));
  if (prevUnit !== nextUnit) {
    const factor = nextUnit === "m" ? (1 / 3.28084) : 3.28084;
    len = Math.max(10, Math.round(len * factor));
    wid = Math.max(10, Math.round(wid * factor));
    el("hallLengthInput").value = len;
    el("hallWidthInput").value = wid;
  }
  hallDimensions = { length: len, width: wid, unit: nextUnit };
  saveFloorplanPrefs();
  updateHallDimensionPill();
  if (currentResult) render();
}
syncDimInputsFromState();
el("hallLengthInput")?.addEventListener("change", handleHallDimChange);
el("hallWidthInput")?.addEventListener("change", handleHallDimChange);
el("hallUnitSelect")?.addEventListener("change", handleHallDimChange);

if (el("sightlinesToggle")) {
  el("sightlinesToggle").checked = showSightlines;
  el("sightlinesToggle").addEventListener("change", e => {
    showSightlines = e.target.checked;
    saveFloorplanPrefs();
    if (currentResult) render();
  });
}

el("resetLayoutBtn")?.addEventListener("click", () => {
  customLayout = null;
  if (layoutPreset === "custom") {
    layoutPreset = "classic";
    if (el("layoutPresetSelect")) el("layoutPresetSelect").value = "classic";
  }
  saveFloorplanPrefs();
  if (currentResult) {
    render();
    notice("Reset layout to clean preset positions.");
  }
});

/* ── Build Seating Arrangement CSV directly from active plan ── */
function buildSeatingCsvString() {
  const assignments = currentResult?.assignments || {};
  const csvEsc = v => {
    const s = String(v ?? "");
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = [
    "Guest ID", "Guest Name", "Table ID", "Zone", "Family",
    "Mobility", "Grandparent", "Warmth Preference", "Accessible Table",
  ].join(",");
  const rows = Object.entries(assignments)
    .sort((a, b) => {
      if (a[1] !== b[1]) return a[1].localeCompare(b[1]);
      return (guestById[a[0]]?.name || a[0]).localeCompare(guestById[b[0]]?.name || b[0]);
    })
    .map(([gid, tid]) => {
      const g = guestById[gid] || {};
      const t = tableById[tid] || {};
      const isAcc = Boolean(t.accessible && t.aisle_clearance && t.wheelchair_turning_space);
      return [
        gid,
        g.name || gid,
        tid,
        t.zone || "Main Hall",
        g.group || "General",
        g.mobility || "standard",
        g.is_grandparent ? "Yes" : "No",
        g.warmth_preference || "any",
        isAcc ? "Yes" : "No",
      ].map(csvEsc).join(",");
    });
  return "\uFEFF" + [header, ...rows].join("\r\n");
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/* ── Save Layout Image (PNG) + Seating Arrangement (CSV) to Chosen Local Folder ── */
async function saveLayoutBundleToFolder() {
  clearNotice();
  const assignments = currentResult?.assignments || {};
  const seatedCount = Object.keys(assignments).length;
  if (!currentRequest || !seatedCount) {
    notice("Import a CSV or generate a seating plan before saving the layout.", true);
    return;
  }
  const svgNode = el("floorplanCanvas")?.querySelector("svg.hall-svg");
  if (!svgNode || !window.ShaadiFloorplan?.exportFloorplanPngBlob) {
    notice("Switch to 'Hall + Cards' or 'Hall Only' view to export the layout image.", true);
    return;
  }

  const btn = el("saveLayoutBtn");
  const prevText = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Saving…";

  try {
    const presetSelect = el("layoutPresetSelect");
    const layoutLabel = presetSelect?.options[presetSelect.selectedIndex]?.text || "Custom Layout";
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    const slug = `${layoutPreset}_${seatedCount}guests_${stamp}`;
    const pngName = `shaadismart_layout_${slug}.png`;
    const csvName = `shaadismart_seating_${slug}.csv`;

    const pngBlob = await window.ShaadiFloorplan.exportFloorplanPngBlob(svgNode, {
      layoutLabel,
      dimsText: `${hallDimensions.length}×${hallDimensions.width} ${hallDimensions.unit}`,
      guestCount: seatedCount,
      tableCount: currentRequest.tables.length,
      timestamp: new Date().toLocaleDateString(),
    });
    const csvBlob = new Blob([buildSeatingCsvString()], { type: "text/csv;charset=utf-8" });

    // Use native local folder picker on Chromium (Chrome/Edge) so user saves into their exact folder!
    if (typeof window.showDirectoryPicker === "function") {
      try {
        const dirHandle = await window.showDirectoryPicker({ mode: "readwrite" });
        const pngHandle = await dirHandle.getFileHandle(pngName, { create: true });
        const pngWritable = await pngHandle.createWritable();
        await pngWritable.write(pngBlob);
        await pngWritable.close();

        const csvHandle = await dirHandle.getFileHandle(csvName, { create: true });
        const csvWritable = await csvHandle.createWritable();
        await csvWritable.write(csvBlob);
        await csvWritable.close();

        notice(`Saved "${pngName}" and "${csvName}" into folder "${dirHandle.name}".`);
        return;
      } catch (err) {
        if (err?.name === "AbortError") {
          notice("Folder selection cancelled — nothing saved.");
          return;
        }
        // Fall through to standard browser downloads if directory write fails
      }
    }

    // Fallback for browsers without showDirectoryPicker
    triggerBlobDownload(pngBlob, pngName);
    setTimeout(() => triggerBlobDownload(csvBlob, csvName), 250);
    notice(`Downloaded "${pngName}" and "${csvName}" to your browser's Downloads folder.`);
  } catch (e) {
    notice(e.message || "Could not save layout files.", true);
  } finally {
    btn.disabled = !Object.keys(currentResult?.assignments || {}).length;
    btn.textContent = prevText;
  }
}

el("saveLayoutBtn")?.addEventListener("click", saveLayoutBundleToFolder);

updateHallDimensionPill();

// Seed default starter rows inside the visual zone editor
[
  { zone: "Near Stage (Warm)", table_count: 2, warmth: "warm", accessible: false, drafty: false },
  { zone: "Accessible Lounge", table_count: 1, warmth: "neutral", accessible: true, drafty: false },
  { zone: "Family & Quiet", table_count: 1, warmth: "warm", accessible: false, drafty: false },
  { zone: "Main Hall", table_count: 1, warmth: "neutral", accessible: false, drafty: false },
  { zone: "Garden / AC (Cool)", table_count: 1, warmth: "cool", accessible: false, drafty: false },
].forEach(z => addZoneRow(z));

health();
