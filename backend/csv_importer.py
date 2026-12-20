import csv
import io
import math
import re
from collections import defaultdict
from models import Guest, OptimizeRequest, Table

# Flexible header aliases so Excel-exported CSVs work without strict naming.
HEADER_ALIASES = {
    "guest_id": [
        "guest_id", "guest id", "id", "sr", "sr_no", "sr no", "sno", "s_no",
        "serial", "code", "guest_code", "guest code",
    ],
    "name": [
        "name", "guest_name", "guest name", "full_name", "full name",
        "attendee", "attendee_name", "person", "guest",
    ],
    "group": [
        "group", "family", "family_name", "family name", "family_group",
        "family group", "household", "party", "side", "relation_group", "clan",
    ],
    "group_together": [
        "group_together", "group together", "family_together", "family together",
        "keep_together", "keep together", "keep_family_together", "keep family together",
        "seat_together", "seat together", "same_table", "same table",
    ],
    "mobility": [
        "mobility", "wheelchair", "accessibility", "needs_wheelchair",
        "needs wheelchair", "limited_mobility", "limited mobility",
        "wheelchair_user", "wheelchair user", "mobility_need", "mobility need",
        "accessible", "special_mobility",
    ],
    "is_grandparent": [
        "is_grandparent", "is grandparent", "grandparent", "grandparents",
        "senior", "elderly", "elder", "senior_citizen", "senior citizen",
        "aged",
    ],
    "warmth_preference": [
        "warmth_preference", "warmth preference", "warmth", "preference",
        "temp_preference", "temp preference", "temperature", "temperature_preference",
        "seating_preference", "seating preference", "comfort", "comfort_preference",
        "climate",
    ],
    "must_sit_with": [
        "must_sit_with", "must sit with", "must_sit_together", "must sit together",
        "sit_with", "sit with", "together_with", "together with",
        "pair_with", "pair with", "partner", "spouse", "companion",
        "sit_together", "sit together",
    ],
    "cannot_sit_with": [
        "cannot_sit_with", "cannot sit with", "cannot_sit_together", "cannot sit together",
        "separate_from", "separate from", "keep_apart", "keep apart",
        "avoid", "not_with", "not with", "conflict_with", "conflict with",
        "apart_from", "apart from", "separate", "do_not_seat_with",
    ],
    "guardian_id": [
        "guardian_id", "guardian id", "guardian", "parent", "caretaker",
        "adult", "chaperone", "accompanied_by", "accompanied by",
    ],
    "preferred_zone": [
        "preferred_zone", "preferred zone", "zone", "area", "zone_preference",
        "zone preference", "preferred_area", "section",
    ],
    "notes": [
        "notes", "note", "comments", "comment", "remarks", "remark",
        "special_notes", "special notes", "requirements", "special_requirements",
        "dietary_or_notes", "details",
    ],
}

TRUE_VALUES = {"yes", "y", "true", "t", "1", "required", "must", "wheelchair", "limited", "limited_mobility", "walker", "assisted", "grandparent", "senior", "elderly", "elder", "check", "x"}
FALSE_VALUES = {"", "no", "n", "false", "f", "0", "none", "standard", "normal", "na", "n/a", "-"}


def _norm_header(header: str) -> str:
    cleaned = header.strip().lower().lstrip("\ufeff")
    cleaned = re.sub(r"[\-/]+", "_", cleaned)
    cleaned = re.sub(r"[^a-z0-9_ ]+", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _resolve_header_map(headers: list[str]) -> tuple[dict[str, str], list[str]]:
    """Map canonical field names to the actual CSV header string."""
    alias_lookup = {}
    for canonical, aliases in HEADER_ALIASES.items():
        for a in aliases:
            alias_lookup[_norm_header(a)] = canonical
            alias_lookup[_norm_header(a).replace(" ", "_")] = canonical
            alias_lookup[_norm_header(a).replace("_", " ")] = canonical

    mapping = {}
    unmapped = []
    for raw in headers:
        norm = _norm_header(raw)
        canonical = alias_lookup.get(norm) or alias_lookup.get(norm.replace(" ", "_"))
        if canonical and canonical not in mapping:
            mapping[canonical] = raw
        elif raw.strip():
            unmapped.append(raw.strip())
    return mapping, unmapped


def _decode_csv_bytes(raw_bytes: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return raw_bytes.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def _detect_delimiter(text: str) -> str:
    sample = "\n".join(text.splitlines()[:10])
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t|")
        return dialect.delimiter
    except csv.Error:
        first_line = text.splitlines()[0] if text.splitlines() else ""
        if first_line.count(";") > first_line.count(","):
            return ";"
        if first_line.count("\t") > first_line.count(","):
            return "\t"
        return ","


def _parse_bool(val: str) -> bool:
    v = (val or "").strip().lower()
    if v in FALSE_VALUES:
        return False
    return v in TRUE_VALUES or any(k in v for k in ("yes", "true", "wheel", "limit", "walk", "grand", "elder", "senior"))


def _parse_mobility(val: str, notes: str) -> tuple[str, bool]:
    v = (val or "").strip().lower()
    if v:
        if any(k in v for k in ("wheel", "limit", "walk", "cane", "crutch", "access", "mobility", "disab", "assist", "chair")) or v in ("yes", "y", "true", "1"):
            return "limited_mobility", False
        return "standard", False
    # Fallback extraction from notes if mobility column was empty.
    n = (notes or "").strip().lower()
    if any(k in n for k in ("wheelchair", "wheel chair", "limited mobility", "walker", "needs accessible", "accessibility", "mobility aid")):
        return "limited_mobility", True
    return "standard", False


def _parse_grandparent(val: str, notes: str, name: str) -> tuple[bool, bool]:
    v = (val or "").strip().lower()
    if v:
        return _parse_bool(v), False
    combined = f"{notes or ''} {name or ''}".lower()
    if any(k in combined for k in ("grandparent", "grandmother", "grandfather", "grandma", "grandpa", "dadi", "dada", "nani", "nana", "elderly", "senior citizen")):
        return True, True
    return False, False


def _parse_warmth(val: str, zone_val: str, notes: str) -> tuple[str, bool]:
    def detect(text: str) -> str | None:
        t = (text or "").strip().lower()
        if not t or t in ("any", "none", "no preference", "n/a", "-", "flexible"):
            return None
        if any(k in t for k in ("warm", "cozy", "no ac", "away from ac", "hot", "sunny", "heater")):
            return "warm"
        if any(k in t for k in ("cool", "cold", "ac", "a/c", "breeze", "air cond", "chilly", "fan", "garden")):
            return "cool"
        if any(k in t for k in ("neutral", "moderate", "normal", "balanced", "mild")):
            return "neutral"
        return None

    explicit = detect(val)
    if explicit:
        return explicit, False
    from_notes = detect(notes)
    if from_notes:
        return from_notes, True
    from_zone = detect(zone_val)
    if from_zone:
        return from_zone, True
    return "any", False


def _split_refs(raw: str) -> list[str]:
    if not raw or not raw.strip():
        return []
    # Prefer ; or | or newlines if present, otherwise split on commas.
    cleaned = raw.strip()
    if any(sep in cleaned for sep in (";", "|", "\n")):
        parts = re.split(r"[;|\n]+", cleaned)
    else:
        parts = cleaned.split(",")
    return [p.strip() for p in parts if p.strip() and p.strip().lower() not in FALSE_VALUES]


def parse_guests_csv(raw_bytes: bytes, table_capacity: int = 8) -> dict:
    """Parse an Excel-exported guest CSV into validated Guest dicts + extraction stats."""
    if not raw_bytes:
        raise ValueError("Uploaded CSV file is empty.")

    text = _decode_csv_bytes(raw_bytes)
    lines = [ln for ln in text.splitlines() if ln.strip()]
    if len(lines) < 2:
        raise ValueError("CSV must contain a header row and at least one guest row.")

    delimiter = _detect_delimiter(text)
    reader = csv.DictReader(io.StringIO(text), delimiter=delimiter)
    if not reader.fieldnames:
        raise ValueError("Could not detect CSV column headers.")

    field_map, unmapped_headers = _resolve_header_map(list(reader.fieldnames))
    if "name" not in field_map:
        raise ValueError(
            "CSV must include a guest name column (e.g., 'name', 'Guest Name', or 'Full Name'). "
            f"Found columns: {', '.join(reader.fieldnames)}"
        )

    warnings: list[str] = []
    if unmapped_headers:
        warnings.append(f"Ignored extra column(s): {', '.join(unmapped_headers[:8])}")

    raw_rows = []
    seen_ids = set()
    auto_id_count = 0
    note_extracted_count = 0
    skipped_rows = 0

    for idx, row in enumerate(reader, start=2):
        # Skip completely empty rows
        if not row or all(not (v or "").strip() for v in row.values()):
            continue

        def get(key: str) -> str:
            col = field_map.get(key)
            return (row.get(col) or "").strip() if col else ""

        name = get("name")
        if not name:
            skipped_rows += 1
            warnings.append(f"Row {idx}: skipped because guest name was blank.")
            continue

        gid = get("guest_id")
        if not gid:
            auto_id_count += 1
            gid_num = len(raw_rows) + 1
            while f"G{gid_num:03d}" in seen_ids:
                gid_num += 1
            gid = f"G{gid_num:03d}"
        else:
            # Make IDs safe and unique
            gid = re.sub(r"\s+", "_", gid)
            if gid in seen_ids:
                base = gid
                suffix = 2
                while f"{base}_{suffix}" in seen_ids:
                    suffix += 1
                gid = f"{base}_{suffix}"
                warnings.append(f"Row {idx}: duplicate ID '{base}' renamed to '{gid}'.")
        seen_ids.add(gid)

        group = get("group") or "General"
        group_together = _parse_bool(get("group_together"))
        notes = get("notes")
        preferred_zone = get("preferred_zone") or None

        mobility, mob_from_note = _parse_mobility(get("mobility"), notes)
        is_gp, gp_from_note = _parse_grandparent(get("is_grandparent"), notes, name)
        warmth, warmth_from_note = _parse_warmth(get("warmth_preference"), preferred_zone or "", notes)
        if mob_from_note or gp_from_note or warmth_from_note:
            note_extracted_count += 1

        raw_rows.append({
            "guest_id": gid,
            "name": name,
            "group": group,
            "group_together": group_together,
            "mobility": mobility,
            "is_grandparent": is_gp,
            "warmth_preference": warmth,
            "preferred_zone": preferred_zone,
            "notes": notes,
            "raw_must": _split_refs(get("must_sit_with")),
            "raw_cannot": _split_refs(get("cannot_sit_with")),
            "raw_guardian": get("guardian_id"),
        })

    if not raw_rows:
        raise ValueError("No valid guest rows found in the CSV file.")
    if len(raw_rows) > 1000:
        raise ValueError(f"CSV has {len(raw_rows)} guests. Current solver limit is 1,000 guests.")

    if auto_id_count:
        warnings.append(f"Auto-generated IDs for {auto_id_count} guest(s) without a Guest ID column.")
    if note_extracted_count:
        warnings.append(f"Automatically extracted mobility/grandparent/comfort hints from notes/names for {note_extracted_count} guest(s).")

    # Build ID & case-insensitive name lookups for relationship resolution.
    id_lookup = {r["guest_id"].lower(): r["guest_id"] for r in raw_rows}
    name_lookup: dict[str, list[str]] = defaultdict(list)
    for r in raw_rows:
        name_lookup[r["name"].strip().lower()].append(r["guest_id"])

    def resolve_ref(ref: str, owner_id: str, label: str) -> str | None:
        key = ref.strip().lower()
        if key in id_lookup:
            return id_lookup[key]
        # Normalized ID (e.g., spaces -> _)
        norm_id = re.sub(r"\s+", "_", key)
        if norm_id in id_lookup:
            return id_lookup[norm_id]
        matches = name_lookup.get(key, [])
        if len(matches) == 1:
            return matches[0]
        if len(matches) > 1:
            warnings.append(f"{owner_id}: ambiguous {label} reference '{ref}' matches multiple guests ({', '.join(matches)}); skipped.")
            return None
        warnings.append(f"{owner_id}: unresolved {label} reference '{ref}'; skipped.")
        return None

    guests_map = {
        r["guest_id"]: {
            "guest_id": r["guest_id"],
            "name": r["name"],
            "group": r["group"],
            "mobility": r["mobility"],
            "is_grandparent": r["is_grandparent"],
            "warmth_preference": r["warmth_preference"],
            "must_sit_with": [],
            "cannot_sit_with": [],
            "group_together": r["group_together"],
            "guardian_id": None,
            "preferred_zone": r["preferred_zone"],
            "notes": r["notes"],
        }
        for r in raw_rows
    }

    must_sets = defaultdict(set)
    cannot_sets = defaultdict(set)
    guardian_pairs = []

    for r in raw_rows:
        gid = r["guest_id"]
        for ref in r["raw_must"]:
            target = resolve_ref(ref, gid, "must-sit-with")
            if target and target != gid:
                must_sets[gid].add(target)
                must_sets[target].add(gid)
        for ref in r["raw_cannot"]:
            target = resolve_ref(ref, gid, "cannot-sit-with")
            if target and target != gid:
                cannot_sets[gid].add(target)
                cannot_sets[target].add(gid)
        if r["raw_guardian"]:
            target = resolve_ref(r["raw_guardian"], gid, "guardian")
            if target and target != gid:
                guests_map[gid]["guardian_id"] = target
                guardian_pairs.append([target, gid])

    guests = []
    for gid, data in guests_map.items():
        data["must_sit_with"] = sorted(must_sets[gid])
        data["cannot_sit_with"] = sorted(cannot_sets[gid])
        guests.append(Guest(**data).model_dump())

    # Check group_together sizes vs table capacity for early warning
    fam_counts = defaultdict(int)
    fam_together_counts = defaultdict(int)
    for g in guests:
        if g["group"] and g["group"].lower() != "general":
            fam_counts[g["group"]] += 1
            if g["group_together"]:
                fam_together_counts[g["group"]] += 1
    for fam, sz in fam_together_counts.items():
        if sz > table_capacity:
            warnings.append(
                f"Family '{fam}' has {sz} guests marked group_together, which exceeds "
                f"table capacity ({table_capacity}). Choose a larger table size or disable group_together."
            )

    must_pairs = sorted({tuple(sorted((g["guest_id"], o))) for g in guests for o in g["must_sit_with"]})
    cannot_pairs = sorted({tuple(sorted((g["guest_id"], o))) for g in guests for o in g["cannot_sit_with"]})
    wheelchair_count = sum(1 for g in guests if g["mobility"] == "limited_mobility")
    grandparent_count = sum(1 for g in guests if g["is_grandparent"])
    rec_tables = math.ceil(len(guests) / table_capacity)

    return {
        "guests": guests,
        "summary": {
            "guest_count": len(guests),
            "family_count": len(fam_counts),
            "wheelchair_count": wheelchair_count,
            "grandparent_count": grandparent_count,
            "warm_pref_count": sum(1 for g in guests if g["warmth_preference"] == "warm"),
            "cool_pref_count": sum(1 for g in guests if g["warmth_preference"] == "cool"),
            "must_sit_pairs": len(must_pairs),
            "cannot_sit_pairs": len(cannot_pairs),
            "guardian_pairs": len(guardian_pairs),
            "skipped_rows": skipped_rows,
            "recommended_table_count": rec_tables,
            "table_capacity": table_capacity,
            "mapped_columns": field_map,
            "delimiter": delimiter,
        },
        "warnings": warnings,
    }


def build_tables_for_guests(
    guests: list[dict],
    table_capacity: int = 8,
    zone_configs: list[dict] | None = None,
    venue_overrides: dict | None = None,
) -> list[dict]:
    """Generate a well-zoned wedding hall table layout sized for the imported guest list."""
    guest_count = len(guests)
    table_count = max(1, math.ceil(guest_count / table_capacity))
    if table_count > 200:
        raise ValueError(
            f"Need {table_count} tables for {guest_count} guests at {table_capacity} seats/table "
            "(maximum supported is 200 tables). Please pick a larger table size."
        )

    wheelchair_count = sum(1 for g in guests if g.get("mobility") == "limited_mobility")
    grandparent_count = sum(1 for g in guests if g.get("is_grandparent"))

    # If the user supplied visual zone configs from the UI, honor them strictly.
    tables: list[dict] = []
    if zone_configs:
        for z in zone_configs:
            count = max(0, int(z.get("table_count", 0)))
            for _ in range(count):
                if len(tables) >= 200:
                    break
                idx = len(tables) + 1
                tid = f"T{idx:02d}" if table_count < 100 else f"T{idx:03d}"
                is_acc = bool(z.get("accessible", False))
                tables.append({
                    "table_id": tid,
                    "capacity": int(z.get("capacity") or table_capacity),
                    "zone": (z.get("zone") or "Main Hall").strip() or "Main Hall",
                    "warmth": z.get("warmth") if z.get("warmth") in ("warm", "neutral", "cool") else "neutral",
                    "drafty": bool(z.get("drafty", False)),
                    "accessible": is_acc,
                    "aisle_clearance": bool(z.get("aisle_clearance", is_acc)),
                    "wheelchair_turning_space": bool(z.get("wheelchair_turning_space", is_acc)),
                    "layout_x": None,
                    "layout_y": None,
                })
        # If configured zones don't supply enough seats, auto-append Main Hall tables.
        while sum(t["capacity"] for t in tables) < guest_count and len(tables) < 200:
            idx = len(tables) + 1
            tid = f"T{idx:02d}" if table_count < 100 else f"T{idx:03d}"
            tables.append({
                "table_id": tid,
                "capacity": table_capacity,
                "zone": "Main Hall",
                "warmth": "neutral",
                "drafty": False,
                "accessible": False,
                "aisle_clearance": False,
                "wheelchair_turning_space": False,
                "layout_x": None,
                "layout_y": None,
            })
    else:
        # Automatic meaningful wedding-hall zoning based on guest needs.
        min_acc_tables = max(
            1 if wheelchair_count > 0 else 0,
            math.ceil((wheelchair_count * 1.4) / table_capacity) if wheelchair_count else 0,
        )
        # Allocate proportional wedding hall zones:
        # Stage/Warm -> Accessible Lounge -> Family & Quiet -> Main Hall -> Garden/AC -> Near Entrance (Drafty)
        n = table_count
        n_acc = min(n, max(min_acc_tables, 1 if n >= 4 else 0))
        remaining = n - n_acc

        n_stage = max(1 if n >= 3 else 0, round(n * 0.22))
        n_stage = min(n_stage, remaining)
        remaining -= n_stage

        n_cool = min(remaining, round(n * 0.20)) if n >= 5 else 0
        remaining -= n_cool

        # Drafty tables only if enough non-drafty tables remain for grandparents.
        max_drafty_allowed = max(0, n - math.ceil((grandparent_count * 1.2) / table_capacity)) if grandparent_count else n
        n_entrance = min(remaining, max_drafty_allowed, max(1, round(n * 0.12)) if n >= 6 else 0)
        remaining -= n_entrance

        n_family = min(remaining, round(n * 0.22)) if remaining >= 2 and n >= 5 else 0
        remaining -= n_family

        n_main = remaining

        plan = [
            ("Near Stage (Warm)", n_stage, "warm", False, False),
            ("Accessible Lounge", n_acc, "neutral", False, True),
            ("Family & Quiet", n_family, "warm", False, False),
            ("Main Hall", n_main, "neutral", False, False),
            ("Garden / AC (Cool)", n_cool, "cool", False, False),
            ("Near Entrance", n_entrance, "cool", True, False),
        ]

        idx = 1
        for zone_name, count, warmth, drafty, accessible in plan:
            for _ in range(count):
                tid = f"T{idx:02d}" if table_count < 100 else f"T{idx:03d}"
                tables.append({
                    "table_id": tid,
                    "capacity": table_capacity,
                    "zone": zone_name,
                    "warmth": warmth,
                    "drafty": drafty,
                    "accessible": accessible,
                    "aisle_clearance": accessible,
                    "wheelchair_turning_space": accessible,
                    "layout_x": None,
                    "layout_y": None,
                })
                idx += 1

        # Guarantee at least enough accessible tables when every table was tight.
        if wheelchair_count:
            acc_cap = sum(t["capacity"] for t in tables if t["accessible"] and t["aisle_clearance"] and t["wheelchair_turning_space"])
            for t in tables:
                if acc_cap >= wheelchair_count:
                    break
                if not t["accessible"] and not t["drafty"]:
                    t["accessible"] = True
                    t["aisle_clearance"] = True
                    t["wheelchair_turning_space"] = True
                    acc_cap += t["capacity"]

    # Apply optional per-table JSON overrides (power-user feature preserved).
    if venue_overrides and isinstance(venue_overrides, dict):
        table_map = {t["table_id"]: t for t in tables}
        for tid, settings in venue_overrides.items():
            if tid in table_map and isinstance(settings, dict):
                table_map[tid].update(settings)

    return [Table(**t).model_dump() for t in tables]


def build_sample_csv() -> str:
    """Create a realistic Excel-friendly sample Indian wedding guest list CSV."""
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Guest ID", "Name", "Family", "Keep Family Together", "Mobility",
        "Grandparent", "Warmth Preference", "Must Sit With", "Cannot Sit With",
        "Guardian", "Preferred Zone", "Notes",
    ])
    rows = [
        # Sharma Family (8 - Bride's side; soft family cohesion groups them together at 8/10-seat tables)
        ("G001", "Dadi Kamla Sharma", "Sharma Family", "no", "standard", "yes", "warm", "G002", "", "", "Near Stage (Warm)", "Bride's grandmother"),
        ("G002", "Dada Ramesh Sharma", "Sharma Family", "no", "limited_mobility", "yes", "warm", "G001", "", "", "Accessible Lounge", "Uses wheelchair"),
        ("G003", "Rajesh Sharma", "Sharma Family", "no", "standard", "no", "warm", "G004", "", "", "", "Father of the bride"),
        ("G004", "Sunita Sharma", "Sharma Family", "no", "standard", "no", "warm", "G003", "", "", "", "Mother of the bride"),
        ("G005", "Aarav Sharma", "Sharma Family", "no", "standard", "no", "neutral", "", "", "", "", "Brother of the bride"),
        ("G006", "Ananya Sharma", "Sharma Family", "no", "standard", "no", "any", "", "", "", "", "Bride"),
        ("G007", "Riya Sharma", "Sharma Family", "no", "standard", "no", "any", "", "", "G004", "", "Young niece"),
        ("G008", "Vikram Sharma", "Sharma Family", "no", "standard", "no", "cool", "", "", "", "", "Uncle"),
        # Patel Family (8 - Groom's side)
        ("G009", "Nani Meena Patel", "Patel Family", "no", "standard", "yes", "warm", "G010", "", "", "Near Stage (Warm)", "Groom's grandmother"),
        ("G010", "Nana Harish Patel", "Patel Family", "no", "standard", "yes", "warm", "G009", "", "", "Near Stage (Warm)", "Groom's grandfather"),
        ("G011", "Mahesh Patel", "Patel Family", "no", "standard", "no", "warm", "G012", "", "", "", "Father of the groom"),
        ("G012", "Kavita Patel", "Patel Family", "no", "standard", "no", "neutral", "G011", "", "", "", "Mother of the groom"),
        ("G013", "Dev Patel", "Patel Family", "no", "standard", "no", "any", "", "", "", "", "Groom"),
        ("G014", "Diya Patel", "Patel Family", "no", "standard", "no", "cool", "", "", "", "", "Sister of the groom"),
        ("G015", "Karan Patel", "Patel Family", "no", "limited_mobility", "no", "neutral", "", "", "", "Accessible Lounge", "Recovering from leg injury, wheelchair"),
        ("G016", "Aanya Patel", "Patel Family", "no", "standard", "no", "any", "", "", "G012", "", "Little cousin"),
        # Verma Family (6)
        ("G017", "Uncle Suresh Verma", "Verma Family", "no", "standard", "no", "warm", "G018", "G025", "", "", "Keep apart from Uncle Ashok"),
        ("G018", "Aunty Neeta Verma", "Verma Family", "no", "standard", "no", "warm", "G017", "", "", "", ""),
        ("G019", "Rohit Verma", "Verma Family", "no", "standard", "no", "cool", "G020", "", "", "", ""),
        ("G020", "Pooja Verma", "Verma Family", "no", "standard", "no", "cool", "G019", "", "", "", ""),
        ("G021", "Kabir Verma", "Verma Family", "no", "standard", "no", "any", "", "", "G019", "", "Child"),
        ("G022", "Dadi Savitri Verma", "Verma Family", "no", "standard", "yes", "warm", "", "", "", "Family & Quiet", "Elderly relative"),
        # Malhotra Family (6)
        ("G023", "Ritu Malhotra", "Malhotra Family", "no", "standard", "no", "neutral", "G024", "", "", "", ""),
        ("G024", "Sanjay Malhotra", "Malhotra Family", "no", "standard", "no", "neutral", "G023", "", "", "", ""),
        ("G025", "Uncle Ashok Malhotra", "Malhotra Family", "no", "standard", "no", "cool", "G026", "G017", "", "", "Family rivalry with Suresh"),
        ("G026", "Aunty Geeta Malhotra", "Malhotra Family", "no", "standard", "no", "cool", "G025", "", "", "", ""),
        ("G027", "Ishaan Malhotra", "Malhotra Family", "no", "standard", "no", "cool", "", "", "", "", ""),
        ("G028", "Tara Malhotra", "Malhotra Family", "no", "limited_mobility", "yes", "neutral", "", "", "", "Accessible Lounge", "Elderly, uses walker"),
        # Khan Family (6)
        ("G029", "Arjun Khan", "Khan Family", "no", "standard", "no", "cool", "G030", "", "", "Garden / AC (Cool)", "Family friend"),
        ("G030", "Zara Khan", "Khan Family", "no", "standard", "no", "cool", "G029", "", "", "Garden / AC (Cool)", ""),
        ("G031", "Imran Khan", "Khan Family", "no", "standard", "no", "any", "", "", "", "", ""),
        ("G032", "Sana Khan", "Khan Family", "no", "standard", "no", "neutral", "", "", "", "", ""),
        ("G033", "Farhan Khan", "Khan Family", "no", "standard", "no", "cool", "", "", "", "", ""),
        ("G034", "Amina Khan", "Khan Family", "no", "standard", "yes", "warm", "", "", "", "Family & Quiet", "Grandmother"),
        # Nair Family (6)
        ("G035", "Priya Nair", "Nair Family", "no", "standard", "no", "any", "G036", "", "", "", "Bride's college friend"),
        ("G036", "Rohan Nair", "Nair Family", "no", "standard", "no", "cool", "G035", "", "", "", ""),
        ("G037", "Meera Nair", "Nair Family", "no", "standard", "no", "neutral", "", "", "", "", ""),
        ("G038", "Arvind Nair", "Nair Family", "no", "standard", "no", "cool", "", "", "", "", ""),
        ("G039", "Nisha Nair", "Nair Family", "no", "standard", "no", "any", "", "", "", "", ""),
        ("G040", "Siddharth Nair", "Nair Family", "no", "standard", "no", "cool", "", "G045", "", "", "Prefer separate from Vivek"),
        # College Friends & Colleagues (8)
        ("G041", "Neha Joshi", "College Friends", "no", "standard", "no", "cool", "G042", "", "", "Garden / AC (Cool)", ""),
        ("G042", "Aditya Rao", "College Friends", "no", "standard", "no", "cool", "G041", "", "", "Garden / AC (Cool)", ""),
        ("G043", "Sneha Iyer", "College Friends", "no", "standard", "no", "any", "", "", "", "", ""),
        ("G044", "Kunal Mehta", "College Friends", "no", "standard", "no", "cool", "", "", "", "", "Prefers AC breeze"),
        ("G045", "Vivek Kapoor", "Office Colleagues", "no", "standard", "no", "neutral", "", "G040", "", "", ""),
        ("G046", "Shreya Banerjee", "Office Colleagues", "no", "standard", "no", "neutral", "G047", "", "", "", ""),
        ("G047", "Rahul Das", "Office Colleagues", "no", "standard", "no", "any", "G046", "", "", "", ""),
        ("G048", "Manish Tiwari", "Office Colleagues", "no", "limited_mobility", "no", "neutral", "", "", "", "Accessible Lounge", "Wheelchair access required"),
    ]
    writer.writerows(rows)
    return output.getvalue()
