from collections import defaultdict
from ortools.sat.python import cp_model
from models import OptimizeRequest


def is_fully_accessible(table) -> bool:
    return bool(table.accessible and table.aisle_clearance and table.wheelchair_turning_space)


def _build_relationship_pairs(guests):
    together_pairs = set()
    apart_pairs = set()
    group_members = defaultdict(list)
    for g in guests:
        if g.group_together and g.group:
            group_members[g.group].append(g.guest_id)
    for g in guests:
        for other in g.must_sit_with:
            if other != g.guest_id:
                together_pairs.add(tuple(sorted((g.guest_id, other))))
        if g.guardian_id and g.guardian_id != g.guest_id:
            together_pairs.add(tuple(sorted((g.guest_id, g.guardian_id))))
        for other in g.cannot_sit_with:
            if other != g.guest_id:
                apart_pairs.add(tuple(sorted((g.guest_id, other))))
    for members in group_members.values():
        for i in range(len(members)):
            for j in range(i + 1, len(members)):
                together_pairs.add(tuple(sorted((members[i], members[j]))))
    return together_pairs, apart_pairs


def _connected_components(node_ids, edges):
    parent = {n: n for n in node_ids}

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    for a, b in edges:
        if a in parent and b in parent:
            union(a, b)

    groups = defaultdict(list)
    for n in node_ids:
        groups[find(n)].append(n)
    return list(groups.values())


def preflight_diagnostics(request):
    guests, tables = request.guests, request.tables
    issues = []
    accessible = [t for t in tables if is_fully_accessible(t)]
    non_draft = [t for t in tables if not t.drafty]
    both_safe = [t for t in tables if is_fully_accessible(t) and not t.drafty]

    mobility_count = sum(g.mobility == "limited_mobility" for g in guests)
    accessible_capacity = sum(t.capacity for t in accessible)
    if mobility_count and accessible_capacity < mobility_count:
        issues.append(
            f"Accessibility conflict: {mobility_count} guests need accessible tables, "
            f"but fully accessible tables (accessible + aisle clearance + wheelchair turning space) "
            f"have capacity for only {accessible_capacity}."
        )
    grandparents = sum(g.is_grandparent for g in guests)
    non_draft_capacity = sum(t.capacity for t in non_draft)
    if grandparents and non_draft_capacity < grandparents:
        issues.append(
            f"Draft-safety conflict: {grandparents} grandparents, "
            f"but non-draft tables have capacity for only {non_draft_capacity}."
        )

    guest_by_id = {g.guest_id: g for g in guests}
    for g in guests:
        if g.mobility == "limited_mobility" and not accessible:
            issues.append(
                f"Accessibility conflict: {g.name} ({g.guest_id}) needs a table with "
                f"accessible placement, aisle clearance and wheelchair turning space; none is configured."
            )
        if g.guardian_id and g.guardian_id in g.cannot_sit_with:
            issues.append(
                f"Relationship conflict: {g.guest_id} is required to sit with guardian "
                f"{g.guardian_id} but also marked not to sit with them."
            )

    together_pairs, apart_pairs = _build_relationship_pairs(guests)
    components = _connected_components([g.guest_id for g in guests], together_pairs)
    max_cap = max((t.capacity for t in tables), default=0)

    for comp in components:
        if len(comp) < 2:
            continue
        comp_set = set(comp)
        if tables and len(comp) > max_cap:
            sample = ", ".join(comp[:5]) + ("…" if len(comp) > 5 else "")
            issues.append(
                f"Together-rule conflict: required group [{sample}] has {len(comp)} guests, "
                f"larger than every table (max {max_cap} seats)."
            )
        for a, b in apart_pairs:
            if a in comp_set and b in comp_set:
                issues.append(
                    f"Contradictory rule: {a} and {b} are required to sit together "
                    f"(directly or through a group) but also marked cannot-sit-together."
                )
        needs_access = any(guest_by_id[gid].mobility == "limited_mobility" for gid in comp)
        needs_no_draft = any(guest_by_id[gid].is_grandparent for gid in comp)
        if needs_access and needs_no_draft and not any(t.capacity >= len(comp) for t in both_safe):
            issues.append(
                f"Together-rule conflict: group including {', '.join(comp[:3])} needs a non-drafty "
                f"fully accessible table with at least {len(comp)} seats."
            )
        elif needs_access and not any(t.capacity >= len(comp) for t in accessible):
            issues.append(
                f"Together-rule conflict: group including {', '.join(comp[:3])} needs a "
                f"fully accessible table with at least {len(comp)} seats."
            )
        elif needs_no_draft and not any(t.capacity >= len(comp) for t in non_draft):
            issues.append(
                f"Together-rule conflict: group including {', '.join(comp[:3])} needs a "
                f"non-drafty table with at least {len(comp)} seats."
            )

    return list(dict.fromkeys(issues))


def optimize_seating(request: OptimizeRequest) -> dict:
    guests, tables = request.guests, request.tables
    guest_ids, table_ids = [g.guest_id for g in guests], [t.table_id for t in tables]
    table_by_id = {t.table_id: t for t in tables}
    diagnostics = preflight_diagnostics(request)
    total_capacity = sum(t.capacity for t in tables)
    if total_capacity < len(guests):
        diagnostics.insert(0, f"Venue capacity conflict: {total_capacity} seats configured for {len(guests)} guests.")
        return {
            "status": "INFEASIBLE",
            "message": "The venue does not have enough seating capacity.",
            "assignments": {},
            "table_summary": [],
            "diagnostics": diagnostics,
        }

    model = cp_model.CpModel()
    x = {(g, t): model.NewBoolVar(f"seat_{g}_{t}") for g in guest_ids for t in table_ids}
    for g in guest_ids:
        model.Add(sum(x[g, t] for t in table_ids) == 1)
    for t in table_ids:
        model.Add(sum(x[g, t] for g in guest_ids) <= table_by_id[t].capacity)

    for g in guests:
        for t in tables:
            if g.mobility == "limited_mobility" and not is_fully_accessible(t):
                model.Add(x[g.guest_id, t.table_id] == 0)
            if g.is_grandparent and t.drafty:
                model.Add(x[g.guest_id, t.table_id] == 0)

    together_pairs, apart_pairs = _build_relationship_pairs(guests)
    for a, b in together_pairs:
        for t in table_ids:
            model.Add(x[a, t] == x[b, t])
    for a, b in apart_pairs:
        for t in table_ids:
            model.Add(x[a, t] + x[b, t] <= 1)

    objective_terms = []

    # Soft family cohesion: minimize number of tables each family spans.
    # Uses only |families| * |tables| auxiliary bools so it scales well to 400-800 guests.
    ignored_groups = {"", "general", "late rsvp", "unassigned"}
    family_groups = defaultdict(list)
    for g in guests:
        norm = (g.group or "").strip().lower()
        if norm not in ignored_groups and not g.group_together:
            family_groups[g.group].append(g.guest_id)
    for fam, members in family_groups.items():
        if len(members) < 2:
            continue
        safe_fam = "".join(ch if ch.isalnum() else "_" for ch in fam)[:24]
        for t in table_ids:
            y = model.NewBoolVar(f"fam_{safe_fam}_{t}")
            for gid in members:
                model.Add(x[gid, t] <= y)
            objective_terms.append(-25 * y)

    for g in guests:
        pref = g.warmth_preference
        old = request.previous_assignment.get(g.guest_id)
        for t in tables:
            score = 0
            if pref == "warm":
                score = 3 if t.warmth == "warm" else (1 if t.warmth == "neutral" else -2)
            elif pref == "cool":
                score = 3 if t.warmth == "cool" else (1 if t.warmth == "neutral" else -2)
            elif pref == "neutral":
                score = 1 if t.warmth == "neutral" else 0
            if g.preferred_zone and t.zone.strip().lower() == g.preferred_zone.strip().lower():
                score += 4
            if score:
                objective_terms.append(score * x[g.guest_id, t.table_id])
            if old == t.table_id:
                # Stability is a strong soft preference; hard rules/capacity always override it.
                objective_terms.append(1000 * x[g.guest_id, t.table_id])

    model.Maximize(sum(objective_terms) if objective_terms else 0)
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = request.time_limit_seconds
    solver.parameters.relative_gap_limit = 0.05
    solver.parameters.num_search_workers = 8
    status_code = solver.Solve(model)
    status_name = solver.StatusName(status_code)
    if status_code not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        diagnostics.append(
            "The solver proved no arrangement satisfying all hard rules within the search result. "
            "Review the conflicts above; if none are listed, inspect overlapping family groups, "
            "table capacities, and accessibility/draft restrictions."
        )
        return {
            "status": status_name,
            "message": "No valid seating plan found. Review the constraint conflict diagnostics and venue/guest settings.",
            "assignments": {},
            "table_summary": [],
            "diagnostics": diagnostics,
        }

    assignments, occupants = {}, defaultdict(list)
    for g in guest_ids:
        for t in table_ids:
            if solver.Value(x[g, t]):
                assignments[g] = t
                occupants[t].append(g)
                break
    summary = []
    for t in tables:
        assigned = occupants[t.table_id]
        summary.append({
            "table_id": t.table_id,
            "capacity": t.capacity,
            "occupied": len(assigned),
            "remaining": t.capacity - len(assigned),
            "guest_ids": assigned,
            "accessible": t.accessible,
            "aisle_clearance": t.aisle_clearance,
            "wheelchair_turning_space": t.wheelchair_turning_space,
            "drafty": t.drafty,
            "warmth": t.warmth,
            "zone": t.zone,
            "layout_x": t.layout_x,
            "layout_y": t.layout_y,
        })
    changed = sum(
        1 for g, new in assignments.items()
        if request.previous_assignment.get(g) in table_by_id and request.previous_assignment[g] != new
    )
    return {
        "status": status_name,
        "message": "Seating plan generated successfully. All hard constraints satisfied.",
        "guest_count": len(guests),
        "table_count": len(tables),
        "assignments": assignments,
        "table_summary": summary,
        "objective_score": solver.ObjectiveValue(),
        "changed_from_previous_plan": changed,
        "solver_wall_time_seconds": solver.WallTime(),
        "diagnostics": diagnostics,
    }
