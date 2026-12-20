/**
 * ShaadiSmart Freeform Customizable Top-Down Wedding Hall Floorplan Engine (Pure SVG).
 *
 * Key guarantees:
 *  1. Zero table overflow: every zone's width & height are derived from exact integer cols/rows
 *     and the exact outer radius of its tables + chairs (chairDist + chairR + padding).
 *  2. True freeform customization inside the user's exact wedding hall dimensions (ft / m):
 *     - Hold & drag the Mandap / Stage ANYWHERE inside the hall (live 60fps move)
 *     - Hold & drag ANY Zone / Section ANYWHERE inside the hall (header OR background)
 *     - Drag a Zone's corner resize handle (◢) to change columns/rows without ever clipping tables
 *     - Hold & drag Bridal Entry, Guest Entry, or Exit to ANY point on ANY perimeter wall
 *  3. Real window pointer listeners + touch-action:none + user-select:none so dragging works
 *     smoothly on every desktop browser & trackpad without cancelling or clashing with guest DnD.
 *  4. 4 predefined starting layouts (Classic Banquet, Royal Amphitheatre, Grand Courtyard,
 *     Center Mandap 360°) + automatic Custom Freeform mode persisted by the caller.
 */

(function () {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const FT_PER_M = 3.28084;
  const SQFT_PER_GUEST_COMFORT = 18;
  const SQFT_PER_GUEST_MIN = 13.5;

  const PRESETS = [
    { id: "classic", label: "Classic Banquet", desc: "Balanced rows flanking central bridal aisle" },
    { id: "amphitheatre", label: "Royal Amphitheatre", desc: "Semicircular fan with unobstructed stage views" },
    { id: "courtyard", label: "Grand Courtyard", desc: "Twin wings flanking royal bridal carpet aisle" },
    { id: "center_mandap", label: "Center Mandap (360°)", desc: "Mandap at center surrounded by all zones" },
  ];

  function svgEl(tag, attrs = {}, parent = null) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== null && v !== undefined) node.setAttribute(k, String(v));
    }
    if (parent) parent.appendChild(node);
    return node;
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function snap(v, step = 8) {
    return Math.round(v / step) * step;
  }

  function getZoneStyle(zoneName, tablesInZone) {
    const z = (zoneName || "Main Hall").toLowerCase();
    const allDrafty = tablesInZone.length > 0 && tablesInZone.every(t => t.drafty);
    const anyDrafty = tablesInZone.some(t => t.drafty);
    const allAcc = tablesInZone.length > 0 && tablesInZone.every(t => t.accessible && t.aisle_clearance && t.wheelchair_turning_space);
    const warmCount = tablesInZone.filter(t => t.warmth === "warm").length;
    const coolCount = tablesInZone.filter(t => t.warmth === "cool").length;

    if (z.includes("access") || z.includes("wheel") || z.includes("mobility") || z.includes("lounge") || allAcc) {
      return { key: "accessible", fill: "#e7f7f4", border: "#68b9ab", badgeBg: "#d2efe9", text: "#12594d", label: "Accessible", order: 2 };
    }
    if (z.includes("entrance") || z.includes("door") || z.includes("draft") || z.includes("exit") || z.includes("lobby") || allDrafty || anyDrafty) {
      return { key: "entrance", fill: "#fdeded", border: "#df9b9b", badgeBg: "#f9dcdc", text: "#842c2c", label: "Drafty / Entry", order: 6 };
    }
    if (z.includes("stage") || z.includes("mandap") || z.includes("vip") || z.includes("bride") || z.includes("groom") || z.includes("front")) {
      return { key: "stage", fill: "#fff4e4", border: "#e3b374", badgeBg: "#fbe6c7", text: "#80490b", label: "Stage / Warm", order: 1 };
    }
    if (z.includes("family") || z.includes("quiet") || z.includes("elder") || z.includes("senior") || z.includes("grand")) {
      return { key: "family", fill: "#f2ecfa", border: "#b395d8", badgeBg: "#e6daf6", text: "#4c2a75", label: "Family / Quiet", order: 3 };
    }
    if (z.includes("cool") || z.includes("garden") || z.includes("ac") || z.includes("breeze") || z.includes("terrace") || z.includes("lawn") || coolCount > tablesInZone.length / 2) {
      return { key: "cool", fill: "#e9f4fc", border: "#79b5df", badgeBg: "#d5eaf8", text: "#18537a", label: "Cool / AC", order: 5 };
    }
    if (z.includes("warm") || warmCount > tablesInZone.length / 2) {
      return { key: "warm", fill: "#fff4e4", border: "#e3b374", badgeBg: "#fbe6c7", text: "#80490b", label: "Warm Zone", order: 1.5 };
    }
    if (z.includes("main") || z.includes("hall") || z.includes("center") || z.includes("general") || z.includes("banquet")) {
      return { key: "main", fill: "#f4f5f9", border: "#bdc5d6", badgeBg: "#e7e9f1", text: "#3a4256", label: "Main Hall", order: 4 };
    }
    let hash = 0;
    for (let i = 0; i < z.length; i++) hash = (hash * 31 + z.charCodeAt(i)) % 360;
    return {
      key: "custom",
      fill: `hsl(${hash}, 60%, 95%)`,
      border: `hsl(${hash}, 38%, 68%)`,
      badgeBg: `hsl(${hash}, 52%, 88%)`,
      text: `hsl(${hash}, 45%, 28%)`,
      label: "Custom Zone",
      order: 4.5,
    };
  }

  const FAMILY_PALETTE = [
    "#c25a3c", "#15706b", "#b97a1a", "#3e7d5c", "#a6546f",
    "#4b6b94", "#8e6a32", "#6c5b7b", "#2d7c75", "#9f5547",
    "#5d7e64", "#4f6d82",
  ];
  function getFamilyColor(familyName) {
    if (!familyName || familyName.toLowerCase() === "general") return "#97897e";
    if (familyName.toLowerCase() === "late rsvp") return "#b97a1a";
    let hash = 0;
    for (let i = 0; i < familyName.length; i++) hash = (hash * 37 + familyName.charCodeAt(i)) % 997;
    return FAMILY_PALETTE[hash % FAMILY_PALETTE.length];
  }

  function initials(name) {
    const parts = String(name || "?").trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function isFullyAccessible(t) {
    return Boolean(t.accessible && t.aisle_clearance && t.wheelchair_turning_space);
  }

  function getTooltipEl() {
    let tip = document.getElementById("fpTooltip");
    if (!tip) {
      tip = document.createElement("div");
      tip.id = "fpTooltip";
      tip.className = "fp-tooltip";
      tip.hidden = true;
      document.body.appendChild(tip);
    }
    return tip;
  }

  function showTooltip(event, html) {
    const tip = getTooltipEl();
    tip.innerHTML = html;
    tip.hidden = false;
    positionTooltip(event);
  }

  function positionTooltip(event) {
    const tip = getTooltipEl();
    if (tip.hidden) return;
    const pad = 14;
    const rect = tip.getBoundingClientRect();
    let x = event.clientX + pad;
    let y = event.clientY + pad;
    if (x + rect.width > window.innerWidth - 10) x = event.clientX - rect.width - pad;
    if (y + rect.height > window.innerHeight - 10) y = event.clientY - rect.height - pad;
    tip.style.left = `${Math.max(8, x)}px`;
    tip.style.top = `${Math.max(8, y)}px`;
  }

  function hideTooltip() {
    const tip = getTooltipEl();
    tip.hidden = true;
  }

  /* ── Hall Dimension Assessment ── */
  function analyzeHallDimensions(dims, guestCount, tableCount, maxCap) {
    const unit = dims?.unit === "m" ? "m" : "ft";
    const length = Math.max(10, Number(dims?.length) || (unit === "m" ? 36 : 120));
    const width = Math.max(10, Number(dims?.width) || (unit === "m" ? 24 : 80));
    const lengthFt = unit === "m" ? length * FT_PER_M : length;
    const widthFt = unit === "m" ? width * FT_PER_M : width;
    const areaSqFt = lengthFt * widthFt;
    const areaDisplay = unit === "m" ? length * width : areaSqFt;
    const comfortGuests = Math.max(0, Math.floor(areaSqFt / SQFT_PER_GUEST_COMFORT));
    const maxGuests = Math.max(0, Math.floor(areaSqFt / SQFT_PER_GUEST_MIN));

    const tableFootprintSqFt = maxCap >= 10 ? 155 : maxCap >= 8 ? 132 : maxCap >= 6 ? 110 : 90;
    const neededSqFt = tableCount * tableFootprintSqFt + 750;

    let status = "ideal";
    let message = `Comfortable fit (${Math.round(areaDisplay).toLocaleString()} sq ${unit} · ideal up to ~${comfortGuests} guests)`;
    if (guestCount > 0 && (areaSqFt < neededSqFt * 0.78 || guestCount > maxGuests)) {
      const recL = Math.ceil(Math.sqrt(neededSqFt * (lengthFt / Math.max(1, widthFt))) / (unit === "m" ? FT_PER_M : 1));
      const recW = Math.ceil(Math.sqrt(neededSqFt * (widthFt / Math.max(1, lengthFt))) / (unit === "m" ? FT_PER_M : 1));
      status = "tight";
      message = `Tight hall for ${guestCount} guests (${Math.round(areaDisplay).toLocaleString()} sq ${unit} · recommend ≥ ${recL}×${recW} ${unit})`;
    } else if (guestCount > 0 && (areaSqFt < neededSqFt || guestCount > comfortGuests)) {
      status = "snug";
      message = `Cozy fit (${Math.round(areaDisplay).toLocaleString()} sq ${unit} · aisles will be compact for ${guestCount} guests)`;
    }

    return {
      unit, length, width, lengthFt, widthFt, areaSqFt, areaDisplay,
      comfortGuests, maxGuests, status, message,
    };
  }

  /* ── Exact Table-Inside-Zone Sizing & Packing (ZERO floating-point overflow!) ── */
  function computeScaleMetrics(tables) {
    const totalTables = tables.length;
    const maxCap = Math.max(4, ...tables.map(t => t.capacity || 8));
    const tableR = totalTables <= 12 ? (maxCap >= 10 ? 29 : 26)
      : totalTables <= 32 ? (maxCap >= 10 ? 25 : 23)
      : 21;
    const chairDist = tableR + (totalTables <= 24 ? 12.5 : 10.5);
    const chairR = totalTables <= 24 ? 7.0 : 5.8;
    const tableOuterR = chairDist + chairR + 3.5; // includes chair backrest stroke + badge
    const cellW = tableOuterR * 2 + (totalTables <= 16 ? 16 : 12);
    const cellH = tableOuterR * 2 + (totalTables <= 16 ? 16 : 12);
    const zonePadX = 18;
    const zoneHeaderH = 42;
    const zonePadBottom = 18;
    const wallMargin = 46; // space for doors & inner wall trim
    return {
      totalTables, maxCap, tableR, chairDist, chairR, tableOuterR,
      cellW, cellH, zonePadX, zoneHeaderH, zonePadBottom, wallMargin,
      showInitials: totalTables <= 24,
    };
  }

  function makeZoneBox(z, desiredCols, metrics) {
    const count = Math.max(1, z.tables.length);
    const cols = clamp(Math.round(desiredCols || 1), 1, count);
    const rows = Math.ceil(count / cols);
    // Guarantee enough width for the header pill too (at least ~180px wide)
    const minHeaderW = Math.min(300, Math.max(185, z.name.length * 7 + 84));
    const gridW = cols * metrics.cellW;
    const gridH = rows * metrics.cellH;
    const w = Math.max(minHeaderW, gridW + metrics.zonePadX * 2);
    const h = metrics.zoneHeaderH + gridH + metrics.zonePadBottom;
    return { z, cols, rows, gridW, gridH, w, h };
  }

  // Returns table positions strictly LOCAL to the zone box (0..w, 0..h) so dragging moves them together!
  function packTablesLocal(tables, box, metrics) {
    const { cols, w, h, gridW, gridH } = box;
    const usableH = h - metrics.zoneHeaderH - metrics.zonePadBottom;
    const startX = (w - gridW) / 2 + metrics.cellW / 2;
    const startY = metrics.zoneHeaderH + Math.max(0, (usableH - gridH) / 2) + metrics.cellH / 2;
    return tables.map((t, i) => {
      const c = i % cols;
      const r = Math.floor(i / cols);
      return {
        table: t,
        lx: startX + c * metrics.cellW,
        ly: startY + r * metrics.cellH,
      };
    });
  }

  function buildOrderedZones(tables) {
    const zoneMap = new Map();
    for (const t of tables) {
      const z = t.zone || "Main Hall";
      if (!zoneMap.has(z)) zoneMap.set(z, []);
      zoneMap.get(z).push(t);
    }
    const zones = [...zoneMap.entries()].map(([name, list]) => ({
      name,
      tables: list,
      style: getZoneStyle(name, list),
    }));
    zones.sort((a, b) => a.style.order - b.style.order || a.name.localeCompare(b.name));
    return zones;
  }

  /* ── Geometric Helpers for Sightlines & Overlaps ── */
  function rectOverlap(a, b, pad = 12) {
    const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + pad;
    const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + pad;
    return ox > 0 && oy > 0 ? { ox, oy } : null;
  }

  function segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
    const ccw = (p1x, p1y, p2x, p2y, p3x, p3y) =>
      (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
    return ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy)
      && ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy);
  }

  function segmentIntersectsBox(ax, ay, bx, by, box, inset = 10) {
    const minX = box.x + inset, minY = box.y + inset;
    const maxX = box.x + box.w - inset, maxY = box.y + box.h - inset;
    if (minX >= maxX || minY >= maxY) return false;
    if ((ax >= minX && ax <= maxX && ay >= minY && ay <= maxY) || (bx >= minX && bx <= maxX && by >= minY && by <= maxY)) {
      return true;
    }
    const edges = [
      [minX, minY, maxX, minY],
      [maxX, minY, maxX, maxY],
      [maxX, maxY, minX, maxY],
      [minX, maxY, minX, minY],
    ];
    return edges.some(([e1, e2, e3, e4]) => segmentsIntersect(ax, ay, bx, by, e1, e2, e3, e4));
  }

  function computeSightlines(placedZones, stage) {
    const scx = stage.x + stage.w / 2;
    const scy = stage.y + stage.h / 2;
    return placedZones.map(pz => {
      const cx = pz.x + pz.w / 2;
      const cy = pz.y + pz.h / 2;
      const dx = scx - cx;
      const dy = scy - cy;
      const dist = Math.hypot(dx, dy) || 1;
      const sx = cx + (dx / dist) * Math.min(pz.w, pz.h) * 0.16;
      const sy = cy + (dy / dist) * Math.min(pz.w, pz.h) * 0.16;
      const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      let blockedBy = null;
      for (const other of placedZones) {
        if (other.name === pz.name) continue;
        if (segmentIntersectsBox(sx, sy, scx, scy, other, 12)) {
          blockedBy = other.name;
          break;
        }
      }
      return { name: pz.name, cx, cy, tx: scx, ty: scy, angleDeg, clear: !blockedBy, blockedBy };
    });
  }

  /* ── Compute Doors (default positions & wall snapping) ── */
  function defaultDoors(hallW, hallH, stageAnchor = "top") {
    const d = 14;
    if (stageAnchor === "center") {
      return {
        bridal: { wall: "bottom", frac: 0.5, x: hallW / 2, y: hallH - d },
        guest: { wall: "left", frac: 0.5, x: d, y: hallH / 2 },
        exit: { wall: "right", frac: 0.5, x: hallW - d, y: hallH / 2 },
      };
    }
    return {
      bridal: { wall: "bottom", frac: 0.5, x: hallW / 2, y: hallH - d },
      guest: { wall: "left", frac: 0.62, x: d, y: hallH * 0.62 },
      exit: { wall: "right", frac: 0.62, x: hallW - d, y: hallH * 0.62 },
    };
  }

  function resolveDoorCoords(door, hallW, hallH) {
    const d = 14;
    const minF = 0.12, maxF = 0.88;
    const frac = clamp(Number(door.frac ?? 0.5), minF, maxF);
    const wall = ["top", "bottom", "left", "right"].includes(door.wall) ? door.wall : "bottom";
    if (wall === "top") return { wall, frac, x: frac * hallW, y: d };
    if (wall === "bottom") return { wall, frac, x: frac * hallW, y: hallH - d };
    if (wall === "left") return { wall, frac, x: d, y: frac * hallH };
    return { wall, frac, x: hallW - d, y: frac * hallH };
  }

  function projectPointToWall(px, py, hallW, hallH) {
    const dTop = Math.abs(py - 14);
    const dBot = Math.abs(hallH - 14 - py);
    const dLeft = Math.abs(px - 14);
    const dRight = Math.abs(hallW - 14 - px);
    const min = Math.min(dTop, dBot, dLeft, dRight);
    let wall = "bottom", frac = 0.5;
    if (min === dTop) { wall = "top"; frac = clamp(px / hallW, 0.12, 0.88); }
    else if (min === dBot) { wall = "bottom"; frac = clamp(px / hallW, 0.12, 0.88); }
    else if (min === dLeft) { wall = "left"; frac = clamp(py / hallH, 0.12, 0.88); }
    else { wall = "right"; frac = clamp(py / hallH, 0.12, 0.88); }
    return resolveDoorCoords({ wall, frac }, hallW, hallH);
  }

  /* ── Gentle Iterative Zone Separation (keeps Mandap anchored where user placed it!) ── */
  function separateZonesAroundStage(zones, stage, hallW, hallH, margin = 46, gap = 22) {
    const stBox = { x: stage.x - 16, y: stage.y - 16, w: stage.w + 32, h: stage.h + 32 };
    for (let iter = 0; iter < 42; iter++) {
      let moved = false;
      for (let i = 0; i < zones.length; i++) {
        const a = zones[i];
        // Push away from other zones
        for (let j = i + 1; j < zones.length; j++) {
          const b = zones[j];
          const ov = rectOverlap(a, b, gap);
          if (ov) {
            const dx = (a.x + a.w / 2) - (b.x + b.w / 2);
            const dy = (a.y + a.h / 2) - (b.y + b.h / 2);
            if (ov.ox < ov.oy) {
              const s = ov.ox / 2;
              a.x += dx >= 0 ? s : -s;
              b.x -= dx >= 0 ? s : -s;
            } else {
              const s = ov.oy / 2;
              a.y += dy >= 0 ? s : -s;
              b.y -= dy >= 0 ? s : -s;
            }
            moved = true;
          }
        }
        // Push out of Mandap exclusion area
        const mov = rectOverlap(a, stBox, 10);
        if (mov) {
          const dx = (a.x + a.w / 2) - (stage.x + stage.w / 2);
          const dy = (a.y + a.h / 2) - (stage.y + stage.h / 2);
          const len = Math.hypot(dx, dy) || 1;
          const push = Math.min(mov.ox, mov.oy) * 0.65 + 4;
          a.x += (dx / len) * push;
          a.y += (dy / len) * push;
          moved = true;
        }
        // Clamp softly inside hall walls
        a.x = clamp(a.x, margin, Math.max(margin, hallW - margin - a.w));
        a.y = clamp(a.y, margin, Math.max(margin, hallH - margin - a.h));
      }
      if (!moved) break;
    }
  }

  /* ── Compute Starting Preset or Restore User's Freeform Custom Layout ── */
  function computeLayout(tables, options = {}) {
    const preset = options.layoutPreset || "classic";
    const metrics = computeScaleMetrics(tables);
    const dims = analyzeHallDimensions(options.hallDimensions, options.guestCount || 0, tables.length, metrics.maxCap);
    const zones = buildOrderedZones(tables);
    const n = zones.length;
    const { wallMargin, cellW, cellH, zonePadX, zoneHeaderH, zonePadBottom } = metrics;
    const custom = options.customLayout || null;

    // ── CASE A: Restore exact user-crafted Custom Freeform Layout ──
    if (custom && custom.stage && custom.zones) {
      // Ensure canvas fits real aspect ratio AND contains every placed zone comfortably
      let baseW = Math.max(820, Number(custom.hallW) || 1000);
      let baseH = Math.max(620, Number(custom.hallH) || 740);
      // Adjust base canvas gently if user edited hall dimensions directly while in custom mode
      const ratio = clamp(dims.lengthFt / Math.max(1, dims.widthFt), 0.72, 2.0);
      if (custom.dimRatio && Math.abs(custom.dimRatio - ratio) > 0.08) {
        const area = baseW * baseH;
        baseW = Math.max(820, Math.round(Math.sqrt(area * ratio)));
        baseH = Math.max(620, Math.round(Math.sqrt(area / ratio)));
      }

      const stage = {
        x: Number(custom.stage.x) || baseW / 2 - 110,
        y: Number(custom.stage.y) || wallMargin,
        w: Number(custom.stage.w) || 240,
        h: Number(custom.stage.h) || 68,
        shape: custom.stage.shape || "rect",
      };

      const placedZones = [];
      let maxRight = stage.x + stage.w + wallMargin;
      let maxBottom = stage.y + stage.h + wallMargin;

      zones.forEach((z, idx) => {
        const savedZ = custom.zones[z.name];
        const desiredCols = savedZ?.cols
          ? savedZ.cols
          : Math.max(1, Math.min(z.tables.length, Math.ceil(Math.sqrt(z.tables.length * 1.35))));
        const box = makeZoneBox(z, desiredCols, metrics);
        const zx = savedZ && Number.isFinite(savedZ.x) ? savedZ.x : wallMargin + (idx % 2) * (box.w + 30);
        const zy = savedZ && Number.isFinite(savedZ.y) ? savedZ.y : wallMargin + 120 + Math.floor(idx / 2) * (box.h + 24);
        const placed = {
          name: z.name,
          style: z.style,
          tables: z.tables,
          cols: box.cols,
          rows: box.rows,
          x: zx,
          y: zy,
          w: box.w,
          h: box.h,
          localTables: packTablesLocal(z.tables, box, metrics),
        };
        placedZones.push(placed);
        maxRight = Math.max(maxRight, zx + box.w + wallMargin);
        maxBottom = Math.max(maxBottom, zy + box.h + wallMargin);
      });

      const hallW = Math.max(baseW, maxRight);
      const hallH = Math.max(baseH, maxBottom);

      // Keep stage & zones strictly inside walls
      stage.x = clamp(stage.x, wallMargin, Math.max(wallMargin, hallW - wallMargin - stage.w));
      stage.y = clamp(stage.y, wallMargin, Math.max(wallMargin, hallH - wallMargin - stage.h));
      placedZones.forEach(pz => {
        pz.x = clamp(pz.x, wallMargin, Math.max(wallMargin, hallW - wallMargin - pz.w));
        pz.y = clamp(pz.y, wallMargin, Math.max(wallMargin, hallH - wallMargin - pz.h));
      });

      const defDoors = defaultDoors(hallW, hallH, stage.shape === "mandap" ? "center" : "top");
      const doors = {
        bridal: resolveDoorCoords(custom.doors?.bridal || defDoors.bridal, hallW, hallH),
        guest: resolveDoorCoords(custom.doors?.guest || defDoors.guest, hallW, hallH),
        exit: resolveDoorCoords(custom.doors?.exit || defDoors.exit, hallW, hallH),
      };

      const placedTables = [];
      placedZones.forEach(pz => {
        pz.localTables.forEach(lt => {
          placedTables.push({ table: lt.table, style: pz.style, zoneName: pz.name, x: pz.x + lt.lx, y: pz.y + lt.ly });
        });
      });

      const sightlines = computeSightlines(placedZones, stage);
      return {
        preset: "custom",
        dims,
        dimRatio: ratio,
        hallW,
        hallH,
        metrics,
        stage,
        doors,
        placedZones,
        placedTables,
        arcGuides: [],
        sightlines,
        clearCount: sightlines.filter(s => s.clear).length,
        totalZones: placedZones.length,
        isCustom: true,
      };
    }

    // ── CASE B: Predefined Starting Layout Templates (all 100% freeform-editable afterwards!) ──
    const realRatio = clamp(dims.lengthFt / Math.max(1, dims.widthFt), 0.72, 2.0);
    let hallW = 980, hallH = 700;
    let stage = { x: 0, y: 0, w: 260, h: 68, shape: "rect" };
    let placedZones = [];
    let arcGuides = [];
    const zoneGap = 24;

    if (preset === "center_mandap") {
      const mandapSize = metrics.totalTables <= 16 ? 142 : 162;
      const boxes = zones.map(z => makeZoneBox(z, Math.ceil(Math.sqrt(z.tables.length * 1.4)), metrics));
      const maxBoxW = Math.max(...boxes.map(b => b.w));
      const maxBoxH = Math.max(...boxes.map(b => b.h));
      const maxDiag = Math.max(...boxes.map(b => Math.hypot(b.w, b.h)));
      const circum = boxes.reduce((s, b) => s + Math.max(b.w, b.h) + 36, 0);
      const baseR = Math.max(mandapSize * 0.75 + maxDiag * 0.52 + 40, n > 1 ? circum / (2 * Math.PI) + 46 : 0);
      const rx = baseR * Math.sqrt(clamp(realRatio, 0.9, 1.32));
      const ry = baseR / Math.sqrt(clamp(realRatio, 0.88, 1.24));

      hallW = Math.max(880, (rx + maxBoxW * 0.5 + wallMargin + 30) * 2);
      hallH = Math.max(700, (ry + maxBoxH * 0.5 + wallMargin + 36) * 2);
      const cx = hallW / 2, cy = hallH / 2;
      stage = { x: cx - mandapSize / 2, y: cy - mandapSize / 2, w: mandapSize, h: mandapSize, shape: "mandap" };

      const startAngle = n % 2 === 0 ? -Math.PI / 2 - Math.PI / n : -Math.PI / 2;
      boxes.forEach((b, idx) => {
        let angle = startAngle + (idx * 2 * Math.PI) / Math.max(1, n);
        if (Math.abs(Math.sin(angle) - 1) < 0.06 && n >= 3) angle += 0.25;
        placedZones.push({
          name: b.z.name, style: b.z.style, tables: b.z.tables, cols: b.cols, rows: b.rows,
          x: cx + Math.cos(angle) * rx - b.w / 2,
          y: cy + Math.sin(angle) * ry - b.h / 2,
          w: b.w, h: b.h,
          localTables: packTablesLocal(b.z.tables, b, metrics),
        });
      });

      separateZonesAroundStage(placedZones, stage, hallW, hallH, wallMargin, 24);
      arcGuides.push({ cx, cy, r: (rx + ry) / 2 });
    } else if (preset === "amphitheatre") {
      const stageW = metrics.totalTables <= 12 ? 250 : 300;
      const stageH = 68;
      const boxes = zones.map(z => makeZoneBox(z, Math.ceil(Math.sqrt(z.tables.length * 1.15)), metrics));
      const maxH = Math.max(...boxes.map(b => b.h));
      const arcSpan = Math.PI * 0.86;
      const chordNeeded = boxes.reduce((s, b) => s + Math.hypot(b.w, b.h) * 0.82 + 28, 0);
      const minRadius = Math.max(stageH + maxH * 0.85 + 78, n > 1 ? chordNeeded / arcSpan : stageH + maxH + 60);
      const rx = minRadius * 1.18;
      const ry = minRadius * 0.92;

      const temp = boxes.map((b, idx) => {
        let angle = Math.PI / 2;
        if (n > 1) {
          const leftCount = Math.ceil(n / 2);
          const rightCount = n - leftCount;
          if (idx < leftCount) {
            const t = leftCount === 1 ? 0.5 : idx / (leftCount - 1);
            angle = Math.PI * (0.92 - t * 0.31);
          } else {
            const j = idx - leftCount;
            const t = rightCount === 1 ? 0.5 : j / (rightCount - 1);
            angle = Math.PI * (0.39 - t * 0.31);
          }
        }
        return { b, x: Math.cos(angle) * rx - b.w / 2, y: Math.max(stageH / 2 + 34, Math.sin(angle) * ry - b.h / 2) };
      });

      // De-overlap relative positions first
      let minX = -stageW / 2 - 50, maxX = stageW / 2 + 50, maxY = stageH / 2 + 120;
      temp.forEach(p => { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x + p.b.w); maxY = Math.max(maxY, p.y + p.b.h); });
      const halfSpan = Math.max(Math.abs(minX), Math.abs(maxX), 380);
      hallW = halfSpan * 2 + wallMargin * 2 + 28;
      const shiftX = hallW / 2;
      const shiftY = wallMargin + stageH / 2 + 10;
      hallH = maxY + shiftY + wallMargin + 40;
      stage = { x: shiftX - stageW / 2, y: shiftY - stageH / 2, w: stageW, h: stageH, shape: "rect" };

      temp.forEach(({ b, x, y }) => {
        placedZones.push({
          name: b.z.name, style: b.z.style, tables: b.z.tables, cols: b.cols, rows: b.rows,
          x: x + shiftX, y: y + shiftY, w: b.w, h: b.h,
          localTables: packTablesLocal(b.z.tables, b, metrics),
        });
      });
      separateZonesAroundStage(placedZones, stage, hallW, hallH, wallMargin, 20);
      arcGuides.push({ cx: shiftX, cy: shiftY, r: (rx + ry) / 2 });
    } else if (preset === "courtyard") {
      const stageW = metrics.totalTables <= 12 ? 260 : 320;
      const stageH = 68;
      const bridalGap = 118;
      const leftZ = [], rightZ = [];
      let lC = 0, rC = 0;
      for (const z of zones) {
        if (lC <= rC) { leftZ.push(z); lC += z.tables.length; }
        else { rightZ.push(z); rC += z.tables.length; }
      }
      const targetCols = Math.max(1, metrics.totalTables <= 14 ? 2 : metrics.totalTables <= 32 ? 3 : 4);
      const lBoxes = leftZ.map(z => makeZoneBox(z, Math.min(z.tables.length, targetCols), metrics));
      const rBoxes = rightZ.map(z => makeZoneBox(z, Math.min(z.tables.length, targetCols), metrics));
      const sideW = Math.max(220, ...lBoxes.map(b => b.w), ...rBoxes.map(b => b.w));

      hallW = Math.max(860, sideW * 2 + bridalGap + wallMargin * 2 + 24);
      const midX = hallW / 2;
      const lx = midX - bridalGap / 2 - sideW;
      const rx = midX + bridalGap / 2;
      const topY = wallMargin + stageH + 40;

      let ly = topY;
      lBoxes.forEach(b => {
        // Stretch outer visual box width while keeping exact inner cols/grid centered
        const stretched = { ...b, w: sideW };
        placedZones.push({
          name: b.z.name, style: b.z.style, tables: b.z.tables, cols: b.cols, rows: b.rows,
          x: lx, y: ly, w: sideW, h: b.h,
          localTables: packTablesLocal(b.z.tables, stretched, metrics),
        });
        ly += b.h + zoneGap;
      });
      let ry = topY;
      rBoxes.forEach(b => {
        const stretched = { ...b, w: sideW };
        placedZones.push({
          name: b.z.name, style: b.z.style, tables: b.z.tables, cols: b.cols, rows: b.rows,
          x: rx, y: ry, w: sideW, h: b.h,
          localTables: packTablesLocal(b.z.tables, stretched, metrics),
        });
        ry += b.h + zoneGap;
      });
      hallH = Math.max(ly, ry, topY + 260) + wallMargin + 20;
      stage = { x: midX - stageW / 2, y: wallMargin + 6, w: stageW, h: stageH, shape: "rect" };
    } else {
      // Classic Banquet (balanced rows flanking central sightline corridor)
      const stageW = metrics.totalTables <= 12 ? 280 : 340;
      const stageH = 68;
      const aisle = 84;
      const maxColsSide = Math.max(1, metrics.totalTables <= 12 ? 2 : metrics.totalTables <= 32 ? 3 : 4);
      const maxColsFull = maxColsSide * 2;

      const rows = [];
      let pending = null;
      for (const z of zones) {
        if (n === 1) { rows.push([z]); break; }
        if (!pending) pending = z;
        else { rows.push([pending, z]); pending = null; }
      }
      if (pending) rows.push([pending]);

      const rowLayouts = rows.map(rowZ => {
        if (rowZ.length === 1) {
          const b = makeZoneBox(rowZ[0], Math.min(rowZ[0].tables.length, maxColsFull), metrics);
          return { blocks: [b], totalW: b.w, totalH: b.h };
        }
        const blocks = rowZ.map(z => {
          const c = Math.max(1, Math.min(maxColsSide, Math.ceil(Math.sqrt(z.tables.length * realRatio))));
          return makeZoneBox(z, c, metrics);
        });
        return { blocks, totalW: blocks[0].w + aisle + blocks[1].w, totalH: Math.max(blocks[0].h, blocks[1].h) };
      });

      const innerW = Math.max(720, ...rowLayouts.map(r => r.totalW));
      hallW = innerW + wallMargin * 2 + 20;
      const midX = hallW / 2;
      let cursorY = wallMargin + stageH + 40;

      rowLayouts.forEach(rl => {
        if (rl.blocks.length === 1) {
          const b = rl.blocks[0];
          const zw = Math.max(b.w, innerW);
          const stretched = { ...b, w: zw };
          placedZones.push({
            name: b.z.name, style: b.z.style, tables: b.z.tables, cols: b.cols, rows: b.rows,
            x: midX - zw / 2, y: cursorY, w: zw, h: b.h,
            localTables: packTablesLocal(b.z.tables, stretched, metrics),
          });
        } else {
          const halfW = (innerW - aisle) / 2;
          const lw = Math.max(rl.blocks[0].w, halfW);
          const rw = Math.max(rl.blocks[1].w, halfW);
          const total = lw + aisle + rw;
          const lx = midX - total / 2;
          const rx = lx + lw + aisle;
          [
            { b: rl.blocks[0], zx: lx, zw: lw },
            { b: rl.blocks[1], zx: rx, zw: rw },
          ].forEach(({ b, zx, zw }) => {
            const stretched = { ...b, w: zw, h: rl.totalH };
            placedZones.push({
              name: b.z.name, style: b.z.style, tables: b.z.tables, cols: b.cols, rows: b.rows,
              x: zx, y: cursorY, w: zw, h: rl.totalH,
              localTables: packTablesLocal(b.z.tables, stretched, metrics),
            });
          });
        }
        cursorY += rl.totalH + zoneGap;
      });
      hallH = cursorY + wallMargin + 24;
      stage = { x: midX - stageW / 2, y: wallMargin + 6, w: stageW, h: stageH, shape: "rect" };
    }

    const doors = defaultDoors(hallW, hallH, preset === "center_mandap" ? "center" : "top");
    const placedTables = [];
    placedZones.forEach(pz => {
      pz.localTables.forEach(lt => {
        placedTables.push({ table: lt.table, style: pz.style, zoneName: pz.name, x: pz.x + lt.lx, y: pz.y + lt.ly });
      });
    });
    const sightlines = computeSightlines(placedZones, stage);

    return {
      preset,
      dims,
      dimRatio: realRatio,
      hallW,
      hallH,
      metrics,
      stage,
      doors,
      placedZones,
      placedTables,
      arcGuides,
      sightlines,
      clearCount: sightlines.filter(s => s.clear).length,
      totalZones: placedZones.length,
      isCustom: false,
    };
  }

  function snapshotLayout(layout) {
    const zones = {};
    layout.placedZones.forEach(pz => {
      zones[pz.name] = { x: Math.round(pz.x), y: Math.round(pz.y), cols: pz.cols };
    });
    return {
      hallW: Math.round(layout.hallW),
      hallH: Math.round(layout.hallH),
      dimRatio: layout.dimRatio,
      stage: {
        x: Math.round(layout.stage.x),
        y: Math.round(layout.stage.y),
        w: Math.round(layout.stage.w),
        h: Math.round(layout.stage.h),
        shape: layout.stage.shape,
      },
      zones,
      doors: {
        bridal: { wall: layout.doors.bridal.wall, frac: +layout.doors.bridal.frac.toFixed(3) },
        guest: { wall: layout.doors.guest.wall, frac: +layout.doors.guest.frac.toFixed(3) },
        exit: { wall: layout.doors.exit.wall, frac: +layout.doors.exit.frac.toFixed(3) },
      },
    };
  }

  /* ── SVG Coordinate Mapping ── */
  function clientToSvg(svg, clientX, clientY) {
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const p = pt.matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }

  /* ── Draw Subtle Architectural Grid, Walls & Rulers ── */
  function drawHallShell(svg, layout) {
    const { hallW, hallH, dims } = layout;
    const defs = svgEl("defs", {}, svg);

    const floorPattern = svgEl("pattern", {
      id: "hallTilePattern", width: 32, height: 32, patternUnits: "userSpaceOnUse",
    }, defs);
    svgEl("rect", { width: 32, height: 32, fill: "#fefcfa" }, floorPattern);
    svgEl("path", { d: "M 32 0 L 0 0 0 32", fill: "none", stroke: "#f1ebe2", "stroke-width": 0.9 }, floorPattern);

    const shadow = svgEl("filter", { id: "tableShadow", x: "-30%", y: "-30%", width: "160%", height: "160%" }, defs);
    svgEl("feDropShadow", { dx: 0, dy: 2.5, stdDeviation: 3, "flood-color": "#482e1c", "flood-opacity": 0.1 }, shadow);

    const glow = svgEl("filter", { id: "matchGlow", x: "-40%", y: "-40%", width: "180%", height: "180%" }, defs);
    svgEl("feDropShadow", { dx: 0, dy: 0, stdDeviation: 4, "flood-color": "#c25a3c", "flood-opacity": 0.6 }, glow);

    const stageGrad = svgEl("linearGradient", { id: "stageGrad", x1: "0%", y1: "0%", x2: "100%", y2: "100%" }, defs);
    svgEl("stop", { offset: "0%", "stop-color": "#fff7ea" }, stageGrad);
    svgEl("stop", { offset: "50%", "stop-color": "#fce8c8" }, stageGrad);
    svgEl("stop", { offset: "100%", "stop-color": "#f6d8ad" }, stageGrad);

    // Outer walls & floor
    svgEl("rect", {
      x: 14, y: 14, width: hallW - 28, height: hallH - 28,
      rx: 22, fill: "url(#hallTilePattern)", stroke: "#d9cabe", "stroke-width": 3,
    }, svg);
    svgEl("rect", {
      x: 22, y: 22, width: hallW - 44, height: hallH - 44,
      rx: 16, fill: "none", stroke: "#efe7dd", "stroke-width": 1.2,
    }, svg);

    // Real-world hall dimension rulers
    const g = svgEl("g", { class: "fp-dimensions", "pointer-events": "none" }, svg);
    svgEl("line", { x1: 14, y1: 6, x2: hallW - 14, y2: 6, stroke: "#c4b09d", "stroke-width": 1 }, g);
    svgEl("line", { x1: 14, y1: 2, x2: 14, y2: 10, stroke: "#c4b09d", "stroke-width": 1.2 }, g);
    svgEl("line", { x1: hallW - 14, y1: 2, x2: hallW - 14, y2: 10, stroke: "#c4b09d", "stroke-width": 1.2 }, g);
    svgEl("rect", { x: hallW / 2 - 42, y: -1, width: 84, height: 14, rx: 4, fill: "#f7f2ec" }, g);
    svgEl("text", { x: hallW / 2, y: 9.5, "text-anchor": "middle", fill: "#8c7461", "font-size": 9.4, "font-weight": 700 }, g)
      .textContent = `⟷ ${dims.length} ${dims.unit}`;

    svgEl("line", { x1: hallW - 5, y1: 18, x2: hallW - 5, y2: hallH - 18, stroke: "#c4b09d", "stroke-width": 1 }, g);
    const wg = svgEl("g", { transform: `translate(${hallW - 5}, ${hallH / 2}) rotate(90)` }, g);
    svgEl("rect", { x: -38, y: -7, width: 76, height: 14, rx: 4, fill: "#f7f2ec" }, wg);
    svgEl("text", { x: 0, y: 3.5, "text-anchor": "middle", fill: "#8c7461", "font-size": 9.4, "font-weight": 700 }, wg)
      .textContent = `⟷ ${dims.width} ${dims.unit}`;
  }

  /* ── Dynamic Bridal Floral Walkway connecting Bridal Entry to Mandap center ── */
  function updateBridalCarpet(carpetG, bridalDoor, stage) {
    carpetG.innerHTML = "";
    const scx = stage.x + stage.w / 2;
    const scy = stage.y + stage.h / 2;
    // Start slightly inside the wall door
    let sx = bridalDoor.x, sy = bridalDoor.y;
    if (bridalDoor.wall === "bottom") sy -= 18;
    else if (bridalDoor.wall === "top") sy += 18;
    else if (bridalDoor.wall === "left") sx += 18;
    else if (bridalDoor.wall === "right") sx -= 18;

    // Straight soft floral path directly from Bridal Entry to Mandap!
    svgEl("line", {
      x1: sx, y1: sy, x2: scx, y2: scy,
      stroke: "#f6dfd4", "stroke-width": 28, "stroke-linecap": "round", opacity: 0.72,
    }, carpetG);
    svgEl("line", {
      x1: sx, y1: sy, x2: scx, y2: scy,
      stroke: "#d89c7b", "stroke-width": 1.3, "stroke-dasharray": "6 6", opacity: 0.85,
    }, carpetG);
    const dist = Math.hypot(scx - sx, scy - sy);
    const steps = Math.floor(dist / 48);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const px = sx + (scx - sx) * t;
      const py = sy + (scy - sy) * t;
      const nx = -(scy - sy) / (dist || 1);
      const ny = (scx - sx) / (dist || 1);
      svgEl("circle", { cx: px + nx * 7, cy: py + ny * 7, r: 2.2, fill: "#eab45f", opacity: 0.75 }, carpetG);
      svgEl("circle", { cx: px - nx * 7, cy: py - ny * 7, r: 2, fill: "#d9826c", opacity: 0.6 }, carpetG);
    }
  }

  function renderDoorGraphic(g, door, type) {
    g.innerHTML = "";
    const isHorizWall = door.wall === "top" || door.wall === "bottom";
    const bgColor = type === "bridal" ? "#fce9df" : (type === "exit" ? "#e5f4ec" : "#f5ebe4");
    const strokeColor = type === "bridal" ? "#c25a3c" : (type === "exit" ? "#2e6f52" : "#a3472d");
    const textColor = type === "bridal" ? "#8a2f18" : (type === "exit" ? "#1e523b" : "#7c3520");
    const doorSpan = type === "bridal" ? 82 : 62;
    const labelText = type === "bridal" ? "✦ BRIDAL ENTRY" : (type === "exit" ? "EXIT ↗" : "GUEST ENTRY");
    const pillW = type === "bridal" ? 118 : type === "exit" ? 66 : 98;

    if (isHorizWall) {
      const sign = door.wall === "top" ? 1 : -1;
      svgEl("rect", { x: door.x - doorSpan / 2, y: door.y - 6, width: doorSpan, height: 12, fill: "#fefcfa" }, g);
      const r = doorSpan * 0.34;
      svgEl("path", { d: `M ${door.x - doorSpan / 2 + 4} ${door.y} A ${r} ${r} 0 0 ${sign > 0 ? 1 : 0} ${door.x - doorSpan / 2 + 4 + r} ${door.y + sign * r}`, fill: "none", stroke: strokeColor, "stroke-width": 1.1, "stroke-dasharray": "3 3", opacity: 0.7 }, g);
      svgEl("path", { d: `M ${door.x + doorSpan / 2 - 4} ${door.y} A ${r} ${r} 0 0 ${sign > 0 ? 0 : 1} ${door.x + doorSpan / 2 - 4 - r} ${door.y + sign * r}`, fill: "none", stroke: strokeColor, "stroke-width": 1.1, "stroke-dasharray": "3 3", opacity: 0.7 }, g);
      svgEl("line", { x1: door.x - doorSpan / 2 + 4, y1: door.y, x2: door.x - doorSpan / 2 + 4, y2: door.y + sign * r, stroke: strokeColor, "stroke-width": 2.3 }, g);
      svgEl("line", { x1: door.x + doorSpan / 2 - 4, y1: door.y, x2: door.x + doorSpan / 2 - 4, y2: door.y + sign * r, stroke: strokeColor, "stroke-width": 2.3 }, g);
      const pillY = door.wall === "top" ? door.y + 15 : door.y - 34;
      svgEl("rect", { x: door.x - pillW / 2, y: pillY, width: pillW, height: 19, rx: 9.5, fill: bgColor, stroke: strokeColor, "stroke-width": type === "bridal" ? 1.5 : 1 }, g);
      svgEl("text", { x: door.x, y: pillY + 13, "text-anchor": "middle", fill: textColor, "font-size": 8.9, "font-weight": 800, "letter-spacing": 1.1 }, g).textContent = labelText;
    } else {
      const sign = door.wall === "left" ? 1 : -1;
      svgEl("rect", { x: door.x - 6, y: door.y - doorSpan / 2, width: 12, height: doorSpan, fill: "#fefcfa" }, g);
      const r = doorSpan * 0.34;
      svgEl("path", { d: `M ${door.x} ${door.y - doorSpan / 2 + 4} A ${r} ${r} 0 0 ${sign > 0 ? 0 : 1} ${door.x + sign * r} ${door.y - doorSpan / 2 + 4 + r}`, fill: "none", stroke: strokeColor, "stroke-width": 1.1, "stroke-dasharray": "3 3", opacity: 0.7 }, g);
      svgEl("path", { d: `M ${door.x} ${door.y + doorSpan / 2 - 4} A ${r} ${r} 0 0 ${sign > 0 ? 1 : 0} ${door.x + sign * r} ${door.y + doorSpan / 2 - 4 - r}`, fill: "none", stroke: strokeColor, "stroke-width": 1.1, "stroke-dasharray": "3 3", opacity: 0.7 }, g);
      svgEl("line", { x1: door.x, y1: door.y - doorSpan / 2 + 4, x2: door.x + sign * r, y2: door.y - doorSpan / 2 + 4, stroke: strokeColor, "stroke-width": 2.3 }, g);
      svgEl("line", { x1: door.x, y1: door.y + doorSpan / 2 - 4, x2: door.x + sign * r, y2: door.y + doorSpan / 2 - 4, stroke: strokeColor, "stroke-width": 2.3 }, g);
      const labelX = door.wall === "left" ? door.x + 23 : door.x - 23;
      const lg = svgEl("g", { transform: `translate(${labelX}, ${door.y}) rotate(${door.wall === "left" ? -90 : 90})` }, g);
      svgEl("rect", { x: -pillW / 2, y: -9.5, width: pillW, height: 19, rx: 9.5, fill: bgColor, stroke: strokeColor, "stroke-width": type === "bridal" ? 1.5 : 1 }, lg);
      svgEl("text", { x: 0, y: 3.3, "text-anchor": "middle", fill: textColor, "font-size": 8.9, "font-weight": 800, "letter-spacing": 1.1 }, lg).textContent = labelText;
    }
  }

  /* ── Render Sightline Rays (updated live during drag!) ── */
  function updateSightlineOverlay(rayLayer, placedZones, stage, show) {
    rayLayer.innerHTML = "";
    const sights = computeSightlines(placedZones, stage);
    if (show) {
      sights.forEach(s => {
        svgEl("line", {
          x1: s.cx, y1: s.cy, x2: s.tx, y2: s.ty,
          stroke: s.clear ? "#c98f3f" : "#b43b38",
          "stroke-width": s.clear ? 1.8 : 2,
          "stroke-dasharray": s.clear ? "5 5" : "3 3",
          opacity: 0.72,
        }, rayLayer);
        svgEl("circle", {
          cx: s.cx, cy: s.cy, r: 4,
          fill: s.clear ? "#2e6f52" : "#b43b38",
          stroke: "#fff", "stroke-width": 1.2,
        }, rayLayer);
      });
    }
    return sights;
  }

  /* ── Draw Single Table (chairs + top-down guests + HTML5 DnD drop target) ── */
  function drawTableNode(parent, table, x, y, ctx) {
    const {
      metrics, assignments, guestById, searchLower, zoneFilter,
      selectedTableId, onSelectTable, onDropGuest, escapeHtml,
    } = ctx;

    const seatedIds = Object.keys(assignments).filter(gid => assignments[gid] === table.table_id);
    const isZoneMatch = zoneFilter === "all" || (table.zone || "Main Hall") === zoneFilter;
    const textMatch = !searchLower || table.table_id.toLowerCase().includes(searchLower) || (table.zone || "").toLowerCase().includes(searchLower);
    const matchedGuests = searchLower
      ? seatedIds.filter(gid => {
          const g = guestById[gid];
          return (g?.name || "").toLowerCase().includes(searchLower)
            || gid.toLowerCase().includes(searchLower)
            || (g?.group || "").toLowerCase().includes(searchLower);
        })
      : [];
    const isMatch = isZoneMatch && (textMatch || matchedGuests.length > 0);
    const isSelected = selectedTableId === table.table_id;
    const fullAcc = isFullyAccessible(table);

    const tg = svgEl("g", {
      class: `fp-table${isSelected ? " selected" : ""}`,
      "data-table": table.table_id,
      transform: `translate(${x}, ${y})`,
      opacity: isMatch ? 1 : 0.22,
      style: "cursor:pointer",
    }, parent);

    const dropRing = svgEl("circle", {
      r: metrics.tableOuterR + 1,
      fill: "transparent",
      stroke: isSelected ? "#c25a3c" : (searchLower && isMatch ? "#d97d60" : "transparent"),
      "stroke-width": isSelected ? 2.8 : 2,
      "stroke-dasharray": isSelected ? "none" : "5 3",
    }, tg);

    tg.addEventListener("dragover", e => {
      e.preventDefault();
      dropRing.setAttribute("stroke", "#c25a3c");
      dropRing.setAttribute("fill", "rgba(194, 90, 60, 0.09)");
      dropRing.setAttribute("stroke-width", "3");
    });
    tg.addEventListener("dragleave", () => {
      dropRing.setAttribute("fill", "transparent");
      dropRing.setAttribute("stroke", isSelected ? "#c25a3c" : "transparent");
    });
    tg.addEventListener("drop", async e => {
      e.preventDefault();
      dropRing.setAttribute("fill", "transparent");
      dropRing.setAttribute("stroke", isSelected ? "#c25a3c" : "transparent");
      const gid = e.dataTransfer?.getData("text/guest-id");
      if (gid && onDropGuest) await onDropGuest(gid, table.table_id);
    });

    const cap = Math.max(1, table.capacity || 8);
    for (let i = 0; i < cap; i++) {
      const angle = -Math.PI / 2 + (i * 2 * Math.PI) / cap;
      const cx = Math.cos(angle) * metrics.chairDist;
      const cy = Math.sin(angle) * metrics.chairDist;
      const deg = (angle * 180) / Math.PI + 90;
      const gid = seatedIds[i] || null;
      const guest = gid ? guestById[gid] : null;
      const isGM = gid && matchedGuests.includes(gid);

      const cg = svgEl("g", { transform: `translate(${cx}, ${cy})` }, tg);
      const backR = metrics.chairR + 2.4;
      svgEl("path", {
        d: `M ${-backR * 0.72} ${-backR * 0.55} A ${backR} ${backR} 0 0 1 ${backR * 0.72} ${-backR * 0.55}`,
        fill: "none",
        stroke: guest?.mobility === "limited_mobility" ? "#15706b" : (guest ? "#9e8b7b" : "#d0c3b6"),
        "stroke-width": guest?.mobility === "limited_mobility" ? 2.4 : 1.8,
        "stroke-linecap": "round",
        transform: `rotate(${deg})`,
      }, cg);

      if (!guest) {
        svgEl("circle", { r: metrics.chairR * 0.85, fill: "#fff", stroke: "#d3c6ba", "stroke-width": 1.1, "stroke-dasharray": "2.4 2" }, cg);
      } else {
        const isW = guest.mobility === "limited_mobility";
        const isGP = Boolean(guest.is_grandparent);
        const famColor = getFamilyColor(guest.group);
        if (isGM) svgEl("circle", { r: metrics.chairR + 4, fill: "#c25a3c", opacity: 0.25 }, cg);
        svgEl("ellipse", {
          cx: 0, cy: 1.4, rx: metrics.chairR * 0.96, ry: metrics.chairR * 0.68,
          fill: famColor, stroke: isW ? "#15706b" : (isGP ? "#b97a1a" : "#fff"),
          "stroke-width": isW || isGP ? 1.6 : 1, transform: `rotate(${deg})`,
        }, cg);
        svgEl("circle", {
          cx: 0, cy: 0, r: metrics.chairR * 0.55,
          fill: isW ? "#e1f4f2" : (isGP ? "#fef3dc" : "#fff"),
          stroke: isW ? "#15706b" : (isGP ? "#b97a1a" : famColor),
          "stroke-width": isW || isGP ? 1.4 : 1.1,
        }, cg);
        if (isW) {
          svgEl("text", { x: 0, y: 2.6, "text-anchor": "middle", "font-size": metrics.chairR * 1.02, fill: "#15706b", "font-weight": 800 }, cg).textContent = "♿";
        } else if (metrics.showInitials) {
          svgEl("text", { x: 0, y: 2, "text-anchor": "middle", "font-size": 5, fill: isGP ? "#8c5a12" : "#2a211c", "font-weight": 800 }, cg).textContent = initials(guest.name);
        }
        if (isGP && !isW) {
          svgEl("circle", { cx: metrics.chairR * 0.6, cy: -metrics.chairR * 0.6, r: 2.4, fill: "#d99429", stroke: "#fff", "stroke-width": 0.9 }, cg);
        }
        cg.addEventListener("mouseenter", e => {
          e.stopPropagation();
          const badges = [];
          if (isW) badges.push('<span class="fp-badge acc">♿ Limited mobility</span>');
          if (isGP) badges.push('<span class="fp-badge gp">★ Grandparent</span>');
          if (guest.warmth_preference && guest.warmth_preference !== "any") {
            badges.push(`<span class="fp-badge pref">${escapeHtml(guest.warmth_preference)} pref</span>`);
          }
          showTooltip(
            e,
            `<strong>${escapeHtml(guest.name)}</strong> <span class="fp-dim">(${escapeHtml(guest.guest_id)})</span>` +
            `<div class="fp-tip-row">Family: <b>${escapeHtml(guest.group || "General")}</b></div>` +
            `<div class="fp-tip-row">Table: <b>${escapeHtml(table.table_id)}</b> · ${escapeHtml(table.zone || "Main Hall")}</div>` +
            (badges.length ? `<div class="fp-tip-badges">${badges.join("")}</div>` : "")
          );
        });
        cg.addEventListener("mousemove", positionTooltip);
        cg.addEventListener("mouseleave", hideTooltip);
      }
    }

    const rimColor = table.drafty ? "#d97373" : (table.warmth === "warm" ? "#dfa559" : (table.warmth === "cool" ? "#68a8d8" : "#ccb8a6"));
    svgEl("circle", {
      r: metrics.tableR, fill: "#fff",
      stroke: isSelected ? "#c25a3c" : rimColor,
      "stroke-width": isSelected ? 3 : 2.4,
      filter: searchLower && matchedGuests.length ? "url(#matchGlow)" : "url(#tableShadow)",
    }, tg);
    svgEl("circle", { r: metrics.tableR - 4.2, fill: "#fdfbf8", stroke: "#efe6dc", "stroke-width": 1 }, tg);

    const ratio = Math.min(1, seatedIds.length / cap);
    if (ratio > 0) {
      const arcR = metrics.tableR - 2.3;
      const circ = 2 * Math.PI * arcR;
      svgEl("circle", {
        r: arcR, fill: "none", stroke: ratio >= 1 ? "#c25a3c" : "#d99278",
        "stroke-width": 2, "stroke-dasharray": `${circ * ratio} ${circ}`,
        transform: "rotate(-90)", opacity: 0.6,
      }, tg);
    }

    svgEl("text", { x: 0, y: -2, "text-anchor": "middle", fill: "#2a211c", "font-size": metrics.tableR >= 25 ? 10.4 : 9, "font-weight": 800 }, tg).textContent = table.table_id;
    svgEl("text", { x: 0, y: 9.2, "text-anchor": "middle", fill: seatedIds.length >= cap ? "#c25a3c" : "#786b63", "font-size": metrics.tableR >= 25 ? 8.8 : 7.8, "font-weight": 700 }, tg).textContent = `${seatedIds.length}/${cap}`;

    if (fullAcc) {
      const bg = svgEl("g", { transform: `translate(${metrics.tableR * 0.68}, ${-metrics.tableR * 0.68})` }, tg);
      svgEl("circle", { r: 6.8, fill: "#15706b", stroke: "#fff", "stroke-width": 1.2 }, bg);
      svgEl("text", { x: 0, y: 2.6, "text-anchor": "middle", fill: "#fff", "font-size": 7.8, "font-weight": 800 }, bg).textContent = "♿";
    }
    if (table.drafty) {
      const dg = svgEl("g", { transform: `translate(${-metrics.tableR * 0.68}, ${-metrics.tableR * 0.68})` }, tg);
      svgEl("circle", { r: 6.8, fill: "#b43b38", stroke: "#fff", "stroke-width": 1.2 }, dg);
      svgEl("text", { x: 0, y: 2.6, "text-anchor": "middle", fill: "#fff", "font-size": 7.8, "font-weight": 800 }, dg).textContent = "≈";
    }

    tg.addEventListener("mouseenter", e => {
      const names = seatedIds.map(id => guestById[id]?.name || id);
      const preview = names.slice(0, 6).map(escapeHtml).join(", ") + (names.length > 6 ? ` +${names.length - 6} more` : "");
      showTooltip(
        e,
        `<strong>Table ${escapeHtml(table.table_id)}</strong> · ${escapeHtml(table.zone || "Main Hall")}` +
        `<div class="fp-tip-row">Occupancy: <b>${seatedIds.length}/${cap}</b> seats</div>` +
        `<div class="fp-tip-rels">${preview || "Empty table"}</div>`
      );
    });
    tg.addEventListener("mousemove", positionTooltip);
    tg.addEventListener("mouseleave", hideTooltip);

    // Click selects table (suppress if user just dragged the parent zone)
    tg.addEventListener("click", e => {
      e.stopPropagation();
      if (onSelectTable) onSelectTable(table.table_id);
    });
  }

  /* ── Render Stage / Mandap Graphic ── */
  function renderStageGraphic(stageG, stage) {
    stageG.innerHTML = "";
    const w = stage.w, h = stage.h;
    const isMandap = stage.shape === "mandap";
    const isVertical = !isMandap && h > w;

    svgEl("rect", {
      x: 0, y: 0, width: w, height: h,
      rx: isMandap ? 20 : 14,
      fill: "url(#stageGrad)", stroke: "#d49b4e", "stroke-width": 2.4,
      filter: "url(#tableShadow)",
    }, stageG);
    svgEl("rect", {
      x: 8, y: 8, width: Math.max(4, w - 16), height: Math.max(4, h - 16),
      rx: isMandap ? 13 : 9,
      fill: "none", stroke: "#e4b97c", "stroke-width": 1.1, "stroke-dasharray": "4 3",
    }, stageG);

    if (isMandap) {
      [[16, 16], [w - 16, 16], [16, h - 16], [w - 16, h - 16]].forEach(([px, py]) => {
        svgEl("circle", { cx: px, cy: py, r: 5.4, fill: "#fff7ea", stroke: "#c98f3f", "stroke-width": 1.8 }, stageG);
      });
      svgEl("rect", {
        x: w / 2 - 10, y: h / 2 - 22, width: 20, height: 20, rx: 3,
        fill: "#f2d6b6", stroke: "#c25a3c", "stroke-width": 1.4,
        transform: `rotate(45 ${w / 2} ${h / 2 - 12})`,
      }, stageG);
      svgEl("circle", { cx: w / 2, cy: h / 2 - 12, r: 5, fill: "#e89c3f", opacity: 0.9 }, stageG);
      svgEl("text", { x: w / 2, y: h / 2 + 19, "text-anchor": "middle", fill: "#7c470b", "font-size": 10.5, "font-weight": 800, "letter-spacing": 1.8 }, stageG).textContent = "✦ MANDAP ✦";
      svgEl("text", { x: w / 2, y: h / 2 + 33, "text-anchor": "middle", fill: "#9e6b2b", "font-size": 8.4, "font-weight": 700 }, stageG).textContent = "⠿ Drag anywhere";
    } else if (isVertical) {
      const inner = svgEl("g", { transform: `translate(${w / 2}, ${h / 2}) rotate(-90)` }, stageG);
      svgEl("circle", { cx: -16, cy: -12, r: 5.8, fill: "#fff", stroke: "#c98f3f", "stroke-width": 1.5 }, inner);
      svgEl("circle", { cx: 16, cy: -12, r: 5.8, fill: "#fff", stroke: "#c98f3f", "stroke-width": 1.5 }, inner);
      svgEl("text", { x: 0, y: 12, "text-anchor": "middle", fill: "#7c470b", "font-size": 11, "font-weight": 800, "letter-spacing": 2 }, inner).textContent = "✦ MANDAP / STAGE ✦";
      svgEl("text", { x: 0, y: 24, "text-anchor": "middle", fill: "#9e6b2b", "font-size": 8.2, "font-weight": 700 }, inner).textContent = "⠿ Drag anywhere";
    } else {
      svgEl("circle", { cx: w / 2 - 16, cy: 22, r: 6, fill: "#fff", stroke: "#c98f3f", "stroke-width": 1.5 }, stageG);
      svgEl("circle", { cx: w / 2 + 16, cy: 22, r: 6, fill: "#fff", stroke: "#c98f3f", "stroke-width": 1.5 }, stageG);
      svgEl("text", { x: w / 2, y: 42, "text-anchor": "middle", fill: "#7c470b", "font-size": 11.2, "font-weight": 800, "letter-spacing": 2 }, stageG).textContent = "✦ MANDAP / STAGE ✦";
      svgEl("text", { x: w / 2, y: 54, "text-anchor": "middle", fill: "#9e6b2b", "font-size": 8.2, "font-weight": 700 }, stageG).textContent = "⠿ Drag anywhere";
    }
  }

  /* ── Helper: Attach smooth window-level drag (works reliably across all browsers!) ── */
  function startPointerDrag(e, svg, onMoveDelta, onEnd) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    e.stopPropagation();
    hideTooltip();
    const startPt = clientToSvg(svg, e.clientX, e.clientY);
    let moved = false;

    const handleMove = ev => {
      const cur = clientToSvg(svg, ev.clientX, ev.clientY);
      const dx = cur.x - startPt.x;
      const dy = cur.y - startPt.y;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
      onMoveDelta(dx, dy, cur);
    };
    const handleUp = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
      document.body.style.userSelect = "";
      onEnd(moved);
    };
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", handleMove, { passive: true });
    window.addEventListener("pointerup", handleUp, { once: true });
    window.addEventListener("pointercancel", handleUp, { once: true });
  }

  /* ── Main Floorplan Renderer ── */
  function renderFloorplan(container, state) {
    const {
      tables,
      assignments,
      guestById,
      search = "",
      zoneFilter = "all",
      selectedTableId = null,
      useCustomCoords = false,
      layoutPreset = "classic",
      customLayout = null,
      hallDimensions = { length: 120, width: 80, unit: "ft" },
      showSightlines = false,
      onSelectTable,
      onDropGuest,
      onCustomLayoutChange,
      escapeHtml,
    } = state;

    container.innerHTML = "";
    if (!tables || !tables.length) {
      container.innerHTML = '<div class="empty"><img src="/assets/images/sticker_lotus_glow.png" alt="" class="sticker-empty" aria-hidden="true" /><h3>No floorplan yet</h3><p>Upload a guest CSV or generate a seating plan to render the top-down wedding hall.</p></div>';
      return { zones: [] };
    }

    const searchLower = search.trim().toLowerCase();
    const layout = computeLayout(tables, {
      layoutPreset,
      customLayout,
      hallDimensions,
      guestCount: Object.keys(assignments || {}).length,
    });
    const { hallW, hallH, metrics } = layout;
    const margin = metrics.wallMargin;

    const svg = svgEl("svg", {
      viewBox: `0 -4 ${hallW + 8} ${hallH + 10}`,
      class: "hall-svg",
      role: "img",
      "aria-label": "Customizable top-down wedding hall floorplan",
      style: "touch-action:none;user-select:none;-webkit-user-select:none;",
    });

    drawHallShell(svg, layout);

    // Raw X/Y coordinate legacy mode (only when CSV/JSON explicitly had layout_x/y)
    const hasCustomCoords = tables.some(t => typeof t.layout_x === "number" && typeof t.layout_y === "number");
    if (useCustomCoords && hasCustomCoords) {
      const xs = tables.filter(t => typeof t.layout_x === "number").map(t => t.layout_x);
      const ys = tables.filter(t => typeof t.layout_y === "number").map(t => t.layout_y);
      const minX = Math.min(...xs), maxX = Math.max(...xs);
      const minY = Math.min(...ys), maxY = Math.max(...ys);
      const spanX = Math.max(1, maxX - minX), spanY = Math.max(1, maxY - minY);
      const usableW = Math.max(400, hallW - 220), usableH = Math.max(260, hallH - 220);
      const tableLayer = svgEl("g", { class: "fp-tables" }, svg);
      tables.forEach(t => {
        if (typeof t.layout_x === "number" && typeof t.layout_y === "number") {
          drawTableNode(tableLayer, t, 110 + ((t.layout_x - minX) / spanX) * usableW, 110 + ((t.layout_y - minY) / spanY) * usableH, {
            metrics, assignments, guestById, searchLower, zoneFilter, selectedTableId, onSelectTable, onDropGuest, escapeHtml,
          });
        }
      });
      container.appendChild(svg);
      return {
        zones: layout.placedZones.map(z => ({ name: z.name, style: z.style, count: z.tables.length })),
        hasCustomCoords,
        dims: layout.dims,
        clearCount: layout.clearCount,
        totalZones: layout.totalZones,
        isCustom: false,
      };
    }

    // Subtle arc guides when in preset amphitheatre / center_mandap
    if (layout.arcGuides.length) {
      const arcLayer = svgEl("g", { class: "fp-arcs", "pointer-events": "none" }, svg);
      layout.arcGuides.forEach(a => {
        svgEl("circle", { cx: a.cx, cy: a.cy, r: a.r, fill: "none", stroke: "#e3ceb8", "stroke-width": 1.1, "stroke-dasharray": "5 7", opacity: 0.6 }, arcLayer);
      });
    }

    // Live Bridal Floral Carpet Layer
    const carpetLayer = svgEl("g", { class: "fp-bridal-carpet", "pointer-events": "none" }, svg);
    updateBridalCarpet(carpetLayer, layout.doors.bridal, layout.stage);

    // Live Sightline Rays Layer
    const rayLayer = svgEl("g", { class: "fp-sightlines", "pointer-events": "none" }, svg);
    let sights = updateSightlineOverlay(rayLayer, layout.placedZones, layout.stage, showSightlines);
    const sightByZone = () => new Map(sights.map(s => [s.name, s]));

    // Draggable Zones Layer (each zone contains its OWN tables so dragging moves everything smoothly at 60fps!)
    const zoneLayer = svgEl("g", { class: "fp-zones" }, svg);
    const zoneRefs = new Map();

    const refreshZoneVisuals = () => {
      sights = updateSightlineOverlay(rayLayer, layout.placedZones, layout.stage, showSightlines);
      const sMap = sightByZone();
      layout.placedZones.forEach(pz => {
        const ref = zoneRefs.get(pz.name);
        if (!ref) return;
        const overlapping = layout.placedZones.some(o => o.name !== pz.name && rectOverlap(pz, o, 4))
          || Boolean(rectOverlap(pz, layout.stage, 6));
        ref.rect.setAttribute("stroke", overlapping ? "#b43b38" : pz.style.border);
        ref.rect.setAttribute("stroke-width", overlapping ? "2.6" : "2");
        const s = sMap.get(pz.name);
        if (s && ref.arrowG) {
          ref.arrowG.setAttribute("transform", `translate(${ref.arrowX}, 19.5) rotate(${s.angleDeg})`);
          ref.arrowPath.setAttribute("stroke", s.clear ? pz.style.text : "#b43b38");
        }
      });
    };

    const emitSnapshot = () => {
      if (onCustomLayoutChange) onCustomLayoutChange(snapshotLayout(layout));
    };

    layout.placedZones.forEach(pz => {
      const isZoneMatch = zoneFilter === "all" || pz.name === zoneFilter;
      const zoneOcc = pz.tables.reduce((s, t) => s + Object.values(assignments).filter(tid => tid === t.table_id).length, 0);
      const zoneCap = pz.tables.reduce((s, t) => s + (t.capacity || 0), 0);

      const zg = svgEl("g", {
        class: "fp-zone-group",
        "data-zone": pz.name,
        transform: `translate(${pz.x}, ${pz.y})`,
        opacity: isZoneMatch ? 1 : 0.35,
      }, zoneLayer);

      // Entire zone rectangle is draggable!
      const rectEl = svgEl("rect", {
        x: 0, y: 0, width: pz.w, height: pz.h, rx: 18,
        fill: pz.style.fill, stroke: pz.style.border,
        "stroke-width": 2, "stroke-dasharray": "7 5",
        style: "cursor:grab;touch-action:none",
      }, zg);

      // Zone header pill
      const pillW = Math.min(pz.w - 24, Math.max(150, (pz.name.length + 3) * 6.9 + 42));
      const handleG = svgEl("g", { class: "fp-zone-handle", style: "cursor:grab;touch-action:none" }, zg);
      svgEl("rect", {
        x: 12, y: 8, width: pillW, height: 23, rx: 11.5,
        fill: pz.style.badgeBg, stroke: pz.style.border, "stroke-width": 1.1,
      }, handleG);
      svgEl("text", {
        x: 22, y: 23, fill: pz.style.text, "font-size": 10.6, "font-weight": 800, "pointer-events": "none",
      }, handleG).textContent = "⠿ " + (pz.name.length > 22 ? pz.name.slice(0, 21) + "…" : pz.name);

      const s0 = sightByZone().get(pz.name);
      const arrowX = 12 + pillW - 14;
      const arrowG = svgEl("g", {
        transform: `translate(${arrowX}, 19.5) rotate(${s0?.angleDeg || 0})`,
        "pointer-events": "none",
      }, handleG);
      const arrowPath = svgEl("path", {
        d: "M -4 -3 L 3 0 L -4 3", fill: "none",
        stroke: s0?.clear ? pz.style.text : "#b43b38",
        "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round",
      }, arrowG);

      if (pz.w - pillW > 125) {
        svgEl("text", {
          x: pz.w - 14, y: 23, "text-anchor": "end", fill: pz.style.text,
          "font-size": 9.6, "font-weight": 600, opacity: 0.85, "pointer-events": "none",
        }, zg).textContent = `${pz.tables.length}T · ${zoneOcc}/${zoneCap}`;
      }

      // Render all tables inside this zone group using exact local coordinates (zero overflow!)
      const tableCtx = {
        metrics, assignments, guestById, searchLower, zoneFilter,
        selectedTableId, onSelectTable, onDropGuest, escapeHtml,
      };
      pz.localTables.forEach(lt => {
        drawTableNode(zg, lt.table, lt.lx, lt.ly, tableCtx);
      });

      // Corner resize grip (drag horizontally to reshape columns/rows!)
      const resizeG = svgEl("g", {
        class: "fp-zone-resize",
        transform: `translate(${pz.w - 18}, ${pz.h - 18})`,
        style: "cursor:ew-resize;touch-action:none",
      }, zg);
      svgEl("rect", { x: -4, y: -4, width: 22, height: 22, fill: "transparent" }, resizeG);
      svgEl("path", { d: "M 4 12 L 12 4 M 8 12 L 12 8", stroke: pz.style.border, "stroke-width": 2, "stroke-linecap": "round" }, resizeG);
      resizeG.addEventListener("mouseenter", e => showTooltip(e, `<strong>Reshape ${escapeHtml(pz.name)}</strong><div class="fp-tip-rels">Drag horizontally to change table columns (${pz.cols} col)</div>`));
      resizeG.addEventListener("mousemove", positionTooltip);
      resizeG.addEventListener("mouseleave", hideTooltip);
      resizeG.addEventListener("pointerdown", e => {
        const startCols = pz.cols;
        const startW = pz.w;
        startPointerDrag(e, svg, dx => {
          const desiredW = Math.max(metrics.cellW + metrics.zonePadX * 2, startW + dx);
          const nextCols = clamp(Math.round((desiredW - metrics.zonePadX * 2) / metrics.cellW), 1, pz.tables.length);
          if (nextCols !== pz.cols) {
            pz.cols = nextCols;
            const nb = makeZoneBox({ name: pz.name, tables: pz.tables, style: pz.style }, nextCols, metrics);
            pz.rows = nb.rows;
            pz.w = nb.w;
            pz.h = nb.h;
            pz.x = clamp(pz.x, margin, Math.max(margin, hallW - margin - pz.w));
            pz.y = clamp(pz.y, margin, Math.max(margin, hallH - margin - pz.h));
            pz.localTables = packTablesLocal(pz.tables, nb, metrics);
            rectEl.setAttribute("width", pz.w);
            rectEl.setAttribute("height", pz.h);
            zg.setAttribute("transform", `translate(${pz.x}, ${pz.y})`);
            resizeG.setAttribute("transform", `translate(${pz.w - 18}, ${pz.h - 18})`);
            // Reposition child tables smoothly
            zg.querySelectorAll("g.fp-table").forEach((node, i) => {
              const lt = pz.localTables[i];
              if (lt) node.setAttribute("transform", `translate(${lt.lx}, ${lt.ly})`);
            });
            refreshZoneVisuals();
          }
        }, moved => {
          if (moved && pz.cols !== startCols) emitSnapshot();
          else if (moved) emitSnapshot();
        });
      });

      // Attach live freeform dragging to BOTH the zone background AND header pill!
      const startZoneMove = e => {
        // Bring dragged zone to top visually
        zoneLayer.appendChild(zg);
        const origX = pz.x, origY = pz.y;
        rectEl.style.cursor = "grabbing";
        handleG.style.cursor = "grabbing";
        startPointerDrag(e, svg, (dx, dy) => {
          pz.x = clamp(snap(origX + dx, 6), margin, Math.max(margin, hallW - margin - pz.w));
          pz.y = clamp(snap(origY + dy, 6), margin, Math.max(margin, hallH - margin - pz.h));
          zg.setAttribute("transform", `translate(${pz.x}, ${pz.y})`);
          refreshZoneVisuals();
        }, moved => {
          rectEl.style.cursor = "grab";
          handleG.style.cursor = "grab";
          if (moved) emitSnapshot();
        });
      };
      rectEl.addEventListener("pointerdown", startZoneMove);
      handleG.addEventListener("pointerdown", startZoneMove);

      handleG.addEventListener("mouseenter", e => {
        const s = sightByZone().get(pz.name);
        const vBadge = s?.clear
          ? '<span class="fp-badge acc">Clear stage view</span>'
          : `<span class="fp-badge draft">Behind ${escapeHtml(s?.blockedBy || "zone")}</span>`;
        showTooltip(
          e,
          `<strong>${escapeHtml(pz.name)}</strong>` +
          `<div class="fp-tip-row">${pz.tables.length} tables · ${zoneOcc}/${zoneCap} seated</div>` +
          `<div class="fp-tip-badges">${vBadge}</div>` +
          `<div class="fp-tip-rels">Hold &amp; drag anywhere inside the hall · Drag ◢ corner to reshape</div>`
        );
      });
      handleG.addEventListener("mousemove", positionTooltip);
      handleG.addEventListener("mouseleave", hideTooltip);

      zoneRefs.set(pz.name, { g: zg, rect: rectEl, arrowG, arrowPath, arrowX });
    });

    // Draggable Doors Layer (Bridal Entry, Guest Entry, Exit — slide along ANY wall!)
    const doorLayer = svgEl("g", { class: "fp-doors" }, svg);
    ["bridal", "guest", "exit"].forEach(type => {
      const dg = svgEl("g", {
        class: `fp-door fp-door-${type}`,
        style: "cursor:grab;touch-action:none",
      }, doorLayer);
      renderDoorGraphic(dg, layout.doors[type], type);

      dg.addEventListener("mouseenter", e => {
        const label = type === "bridal" ? "Bridal Entry" : (type === "exit" ? "Exit" : "Guest Entry");
        showTooltip(e, `<strong>${label}</strong><div class="fp-tip-rels">Hold &amp; drag along any wall edge to reposition</div>`);
      });
      dg.addEventListener("mousemove", positionTooltip);
      dg.addEventListener("mouseleave", hideTooltip);
      dg.addEventListener("pointerdown", e => {
        dg.style.cursor = "grabbing";
        startPointerDrag(e, svg, (_dx, _dy, cur) => {
          const next = projectPointToWall(cur.x, cur.y, hallW, hallH);
          layout.doors[type] = next;
          renderDoorGraphic(dg, next, type);
          if (type === "bridal") updateBridalCarpet(carpetLayer, next, layout.stage);
        }, moved => {
          dg.style.cursor = "grab";
          if (moved) emitSnapshot();
        });
      });
    });

    // Draggable Mandap / Stage Layer (drag ANYWHERE inside hall walls at 60fps!)
    const stageG = svgEl("g", {
      class: "fp-stage",
      transform: `translate(${layout.stage.x}, ${layout.stage.y})`,
      style: "cursor:grab;touch-action:none",
    }, svg);
    renderStageGraphic(stageG, layout.stage);

    stageG.addEventListener("mouseenter", e => {
      const sCount = sights.filter(s => s.clear).length;
      showTooltip(
        e,
        `<strong>Mandap / Stage</strong>` +
        `<div class="fp-tip-row">Stage view: <b>${sCount}/${layout.placedZones.length} zones clear</b></div>` +
        `<div class="fp-tip-rels">Hold &amp; drag anywhere inside the hall · Use Rotate button to switch shape</div>`
      );
    });
    stageG.addEventListener("mousemove", positionTooltip);
    stageG.addEventListener("mouseleave", hideTooltip);
    stageG.addEventListener("pointerdown", e => {
      const origX = layout.stage.x, origY = layout.stage.y;
      stageG.style.cursor = "grabbing";
      startPointerDrag(e, svg, (dx, dy) => {
        layout.stage.x = clamp(snap(origX + dx, 6), margin, Math.max(margin, hallW - margin - layout.stage.w));
        layout.stage.y = clamp(snap(origY + dy, 6), margin, Math.max(margin, hallH - margin - layout.stage.h));
        stageG.setAttribute("transform", `translate(${layout.stage.x}, ${layout.stage.y})`);
        updateBridalCarpet(carpetLayer, layout.doors.bridal, layout.stage);
        refreshZoneVisuals();
      }, moved => {
        stageG.style.cursor = "grab";
        if (moved) emitSnapshot();
      });
    });

    // Highlight initial overlaps if any
    refreshZoneVisuals();

    container.appendChild(svg);
    return {
      zones: layout.placedZones.map(z => ({ name: z.name, style: z.style, count: z.tables.length })),
      hasCustomCoords,
      dims: layout.dims,
      clearCount: sights.filter(s => s.clear).length,
      totalZones: layout.placedZones.length,
      isCustom: layout.isCustom,
      layoutSnapshot: snapshotLayout(layout),
    };
  }

  function tidyZonesAroundStage(tables, options) {
    const layout = computeLayout(tables, options);
    separateZonesAroundStage(layout.placedZones, layout.stage, layout.hallW, layout.hallH, layout.metrics.wallMargin, 24);
    return snapshotLayout(layout);
  }

  function rotateStageSnapshot(tables, options) {
    const layout = computeLayout(tables, options);
    const snap = snapshotLayout(layout);
    const st = snap.stage;
    const cx = st.x + st.w / 2, cy = st.y + st.h / 2;
    if (st.shape === "mandap") {
      st.shape = "rect";
      st.w = 280;
      st.h = 68;
    } else if (st.w >= st.h) {
      st.w = 68;
      st.h = 260;
    } else {
      st.shape = "mandap";
      st.w = 148;
      st.h = 148;
    }
    st.x = clamp(Math.round(cx - st.w / 2), layout.metrics.wallMargin, layout.hallW - layout.metrics.wallMargin - st.w);
    st.y = clamp(Math.round(cy - st.h / 2), layout.metrics.wallMargin, layout.hallH - layout.metrics.wallMargin - st.h);
    return snap;
  }

  /* ── Export High-DPI PNG Blob with Header & Legend from Live SVG ── */
  function exportFloorplanPngBlob(svgNode, meta = {}) {
    return new Promise((resolve, reject) => {
      if (!svgNode) return reject(new Error("Generate or import a seating plan first."));
      const vb = (svgNode.getAttribute("viewBox") || "0 0 1000 700").trim().split(/[\s,]+/).map(Number);
      const vw = vb[2] || 1000;
      const vh = vb[3] || 700;

      const clone = svgNode.cloneNode(true);
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      clone.setAttribute("width", String(vw));
      clone.setAttribute("height", String(vh));
      clone.setAttribute("font-family", "Segoe UI, Arial, sans-serif");
      // Make sure CSS rules aren't lost in standalone SVG serialization
      const styleEl = document.createElementNS(SVG_NS, "style");
      styleEl.textContent = "text { font-family: 'Segoe UI', Arial, sans-serif; }";
      clone.insertBefore(styleEl, clone.firstChild);

      const svgString = new XMLSerializer().serializeToString(clone);
      const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(svgBlob);

      const img = new Image();
      img.onload = () => {
        try {
          const padX = 40;
          const headerH = 88;
          const footerH = 74;
          // Target ~2x resolution capped safely for canvas memory limits
          const scale = Math.min(2, Math.max(1, 2400 / Math.max(vw + padX * 2, vh + headerH + footerH)));
          const totalW = vw + padX * 2;
          const totalH = vh + headerH + footerH;

          const canvas = document.createElement("canvas");
          canvas.width = Math.round(totalW * scale);
          canvas.height = Math.round(totalH * scale);
          const ctx = canvas.getContext("2d");
          ctx.scale(scale, scale);

          // Soft warm-ivory backdrop
          ctx.fillStyle = "#fbf8f3";
          ctx.fillRect(0, 0, totalW, totalH);

          // Subtle header bar
          ctx.fillStyle = "#fffcfa";
          ctx.fillRect(0, 0, totalW, headerH - 12);
          ctx.strokeStyle = "#e6d8ca";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(0, headerH - 12);
          ctx.lineTo(totalW, headerH - 12);
          ctx.stroke();

          ctx.fillStyle = "#8a3820";
          ctx.font = "700 26px Georgia, 'Times New Roman', serif";
          ctx.fillText("ShaadiSmart  —  Wedding Hall Seating Layout", padX, 38);

          const subtitle = [
            meta.layoutLabel || "Layout",
            meta.dimsText || "",
            meta.guestCount ? `${meta.guestCount} guests` : "",
            meta.tableCount ? `${meta.tableCount} tables` : "",
            meta.timestamp || "",
          ].filter(Boolean).join("  ·  ");
          ctx.fillStyle = "#6e5d52";
          ctx.font = "600 13px 'Segoe UI', Arial, sans-serif";
          ctx.fillText(subtitle, padX, 60);

          // Draw exact floorplan SVG artwork
          ctx.drawImage(img, padX, headerH, vw, vh);

          // Bottom legend strip
          const ly = headerH + vh + 24;
          ctx.strokeStyle = "#e6d8ca";
          ctx.beginPath();
          ctx.moveTo(padX, ly - 14);
          ctx.lineTo(totalW - padX, ly - 14);
          ctx.stroke();

          const legendItems = [
            { fill: "#c25a3c", stroke: "#fff", label: "Seated guest (color = family)" },
            { fill: "#fff", stroke: "#cabaa9", label: "Empty chair" },
            { fill: "#e1f4f2", stroke: "#15706b", label: "Wheelchair / Accessible" },
            { fill: "#fef3dc", stroke: "#b97a1a", label: "Grandparent" },
            { fill: "#fdeaea", stroke: "#b43b38", label: "Drafty table" },
            { fill: "#fce9df", stroke: "#c25a3c", label: "Bridal entry" },
            { fill: "#e5f4ec", stroke: "#2e6f52", label: "Exit" },
          ];
          let lx = padX;
          ctx.font = "600 12px 'Segoe UI', Arial, sans-serif";
          legendItems.forEach(item => {
            if (lx + 165 > totalW - padX) return;
            ctx.fillStyle = item.fill;
            ctx.strokeStyle = item.stroke;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(lx + 7, ly + 8, 6.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = "#4f4038";
            ctx.fillText(item.label, lx + 20, ly + 12.5);
            lx += ctx.measureText(item.label).width + 44;
          });

          URL.revokeObjectURL(url);
          canvas.toBlob(blob => {
            if (!blob) reject(new Error("Could not generate PNG image."));
            else resolve(blob);
          }, "image/png");
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("Failed to render floorplan SVG into an image."));
      };
      img.src = url;
    });
  }

  window.ShaadiFloorplan = {
    PRESETS,
    renderFloorplan,
    getZoneStyle,
    getFamilyColor,
    analyzeHallDimensions,
    computeLayout,
    tidyZonesAroundStage,
    rotateStageSnapshot,
    snapshotLayout,
    exportFloorplanPngBlob,
  };
})();
