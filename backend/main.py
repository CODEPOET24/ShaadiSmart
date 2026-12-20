import csv
import io
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import HTMLResponse, PlainTextResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from csv_importer import build_sample_csv, build_tables_for_guests, parse_guests_csv
from models import OptimizeRequest
from optimizer import is_fully_accessible, optimize_seating
from sample_data import build_400_guest_demo

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = Path(__file__).resolve().parent / "shaadismart.db"
FRONTEND_PATH = ROOT / "frontend"

app = FastAPI(
    title="ShaadiSmart Seating Solver",
    description=(
        "Wedding seating optimizer with one-go CSV import, OR-Tools constraint solving, "
        "dynamic top-down wedding hall floorplan, manual moves, save/load and CSV export."
    ),
    version="0.5.0",
)


def init_db():
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS plans (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                guest_count INTEGER NOT NULL,
                table_count INTEGER NOT NULL,
                request_json TEXT NOT NULL,
                result_json TEXT NOT NULL
            )
        """)
        conn.commit()


@app.on_event("startup")
def startup():
    init_db()


@app.get("/", response_class=HTMLResponse)
def homepage():
    index = FRONTEND_PATH / "index.html"
    if not index.exists():
        return HTMLResponse("<h2>ShaadiSmart API is running. Open <a href='/docs'>/docs</a>.</h2>")
    return HTMLResponse(index.read_text(encoding="utf-8"))


app.mount("/assets", StaticFiles(directory=str(FRONTEND_PATH)), name="assets")


@app.get("/health")
def health():
    return {"status": "ok", "project": "ShaadiSmart", "phase": 5, "database": str(DB_PATH.name)}


@app.get("/templates/guests.csv")
def download_guest_template():
    content = build_sample_csv()
    return PlainTextResponse(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": "attachment; filename=guest_list_template.csv"},
    )


def _parse_optional_json(raw: str | None, label: str):
    if not raw or not raw.strip():
        return None
    try:
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid {label} JSON: {exc.msg}")


@app.post("/import/csv")
async def import_guests_csv(
    file: UploadFile = File(...),
    capacity: int = Form(default=8),
    zone_configs: str | None = Form(default=None),
    venue_overrides: str | None = Form(default=None),
):
    if capacity not in (4, 6, 8, 10):
        raise HTTPException(status_code=400, detail="Table capacity must be 4, 6, 8, or 10.")
    raw_bytes = await file.read()
    parsed_zones = _parse_optional_json(zone_configs, "zone_configs")
    parsed_overrides = _parse_optional_json(venue_overrides, "venue_overrides")
    try:
        extraction = parse_guests_csv(raw_bytes, table_capacity=capacity)
        tables = build_tables_for_guests(
            extraction["guests"],
            table_capacity=capacity,
            zone_configs=parsed_zones,
            venue_overrides=parsed_overrides,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {
        "filename": file.filename or "guest_list.csv",
        "extraction": extraction["summary"],
        "warnings": extraction["warnings"],
        "guests": extraction["guests"],
        "tables": tables,
    }


@app.post("/import/csv/optimize")
async def import_and_optimize_csv(
    file: UploadFile = File(...),
    capacity: int = Form(default=8),
    time_limit_seconds: int = Form(default=15),
    zone_configs: str | None = Form(default=None),
    venue_overrides: str | None = Form(default=None),
):
    if capacity not in (4, 6, 8, 10):
        raise HTTPException(status_code=400, detail="Table capacity must be 4, 6, 8, or 10.")
    time_limit_seconds = max(1, min(30, int(time_limit_seconds)))
    raw_bytes = await file.read()
    parsed_zones = _parse_optional_json(zone_configs, "zone_configs")
    parsed_overrides = _parse_optional_json(venue_overrides, "venue_overrides")
    try:
        extraction = parse_guests_csv(raw_bytes, table_capacity=capacity)
        tables = build_tables_for_guests(
            extraction["guests"],
            table_capacity=capacity,
            zone_configs=parsed_zones,
            venue_overrides=parsed_overrides,
        )
        opt_request = OptimizeRequest(
            guests=extraction["guests"],
            tables=tables,
            time_limit_seconds=time_limit_seconds,
        )
        result = optimize_seating(opt_request)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    return {
        "filename": file.filename or "guest_list.csv",
        "extraction": extraction["summary"],
        "warnings": extraction["warnings"],
        "request": opt_request.model_dump(),
        "result": result,
    }


@app.get("/demo/data-400")
def demo_data_400(capacity: int = Query(default=8, ge=4, le=10), guests: int = Query(default=400, ge=1, le=1000)):
    if capacity not in (4, 6, 8, 10):
        raise HTTPException(status_code=400, detail="Table capacity must be 4, 6, 8, or 10.")
    return build_400_guest_demo(table_capacity=capacity, guest_count=guests).model_dump()


@app.post("/optimize")
def optimize(request: OptimizeRequest):
    try:
        return optimize_seating(request)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/demo/optimize-400")
def optimize_400_guest_demo():
    return optimize_seating(build_400_guest_demo())


@app.post("/plans/save")
def save_plan(payload: dict):
    request_data = payload.get("request")
    result_data = payload.get("result")
    if not isinstance(request_data, dict) or not isinstance(result_data, dict):
        raise HTTPException(status_code=422, detail="Send JSON with request and result objects.")
    guests = request_data.get("guests", [])
    tables = request_data.get("tables", [])
    if not guests or not tables or not result_data.get("assignments"):
        raise HTTPException(status_code=422, detail="Plan must contain guests, tables and assignments.")
    created_at = datetime.now(timezone.utc).isoformat()
    with sqlite3.connect(DB_PATH) as conn:
        cur = conn.execute(
            "INSERT INTO plans(created_at, guest_count, table_count, request_json, result_json) VALUES (?, ?, ?, ?, ?)",
            (created_at, len(guests), len(tables), json.dumps(request_data), json.dumps(result_data)),
        )
        plan_id = cur.lastrowid
        conn.commit()
    return {"saved": True, "plan_id": plan_id, "created_at": created_at}


@app.get("/plans/latest")
def latest_plan():
    with sqlite3.connect(DB_PATH) as conn:
        row = conn.execute(
            "SELECT id, created_at, request_json, result_json FROM plans ORDER BY id DESC LIMIT 1"
        ).fetchone()
    if not row:
        return {"saved": False, "message": "No saved plan yet."}
    return {
        "saved": True,
        "plan_id": row[0],
        "created_at": row[1],
        "request": json.loads(row[2]),
        "result": json.loads(row[3]),
    }


@app.get("/plans")
def list_plans():
    with sqlite3.connect(DB_PATH) as conn:
        rows = conn.execute(
            "SELECT id, created_at, guest_count, table_count FROM plans ORDER BY id DESC LIMIT 50"
        ).fetchall()
    return [{"plan_id": r[0], "created_at": r[1], "guest_count": r[2], "table_count": r[3]} for r in rows]


@app.post("/plans/{plan_id}/move")
def move_guest(plan_id: int, payload: dict):
    guest_id = payload.get("guest_id")
    target_table = payload.get("target_table")
    if not guest_id or not target_table:
        raise HTTPException(status_code=422, detail="guest_id and target_table are required.")
    with sqlite3.connect(DB_PATH) as conn:
        row = conn.execute("SELECT request_json, result_json FROM plans WHERE id=?", (plan_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Plan not found.")
        req, result = json.loads(row[0]), json.loads(row[1])
        guest_by_id = {g["guest_id"]: g for g in req["guests"]}
        table_by_id = {t["table_id"]: t for t in req["tables"]}
        if guest_id not in guest_by_id:
            raise HTTPException(status_code=404, detail="Guest not found in this plan.")
        if target_table not in table_by_id:
            raise HTTPException(status_code=404, detail="Target table not found.")
        table = table_by_id[target_table]
        assignments = result["assignments"]
        occupants = [g for g, t in assignments.items() if t == target_table and g != guest_id]
        if len(occupants) >= table["capacity"]:
            raise HTTPException(status_code=409, detail="Target table is full.")
        guest = guest_by_id[guest_id]
        full_access = bool(table.get("accessible") and table.get("aisle_clearance") and table.get("wheelchair_turning_space"))
        if guest.get("mobility") == "limited_mobility" and not full_access:
            raise HTTPException(
                status_code=409,
                detail="Guest requires a fully accessible table (accessible + aisle clearance + wheelchair turning space).",
            )
        if guest.get("is_grandparent") and table.get("drafty"):
            raise HTTPException(status_code=409, detail="Grandparents cannot be placed at drafty tables.")

        # Symmetric separation checks (guest's rules AND occupants' rules).
        for other_id in guest.get("cannot_sit_with", []):
            if assignments.get(other_id) == target_table:
                other_name = guest_by_id.get(other_id, {}).get("name", other_id)
                raise HTTPException(status_code=409, detail=f"Cannot seat {guest['name']} with {other_name} ({other_id}).")
        for occ_id in occupants:
            occ = guest_by_id.get(occ_id, {})
            if guest_id in occ.get("cannot_sit_with", []):
                raise HTTPException(status_code=409, detail=f"{occ.get('name', occ_id)} ({occ_id}) must be kept separate from {guest['name']}.")

        # Symmetric must-sit-together and guardian checks.
        required_companions = set(guest.get("must_sit_with", []))
        if guest.get("guardian_id"):
            required_companions.add(guest["guardian_id"])
        for other in req["guests"]:
            if other["guest_id"] == guest_id:
                continue
            if guest_id in other.get("must_sit_with", []) or other.get("guardian_id") == guest_id:
                required_companions.add(other["guest_id"])
            if guest.get("group_together") and other.get("group_together") and other.get("group") == guest.get("group"):
                required_companions.add(other["guest_id"])
        for other_id in sorted(required_companions):
            if assignments.get(other_id) != target_table:
                other_name = guest_by_id.get(other_id, {}).get("name", other_id)
                raise HTTPException(
                    status_code=409,
                    detail=f"{guest['name']} must stay at the same table as {other_name} ({other_id}).",
                )

        assignments[guest_id] = target_table
        for item in result["table_summary"]:
            item["guest_ids"] = [g for g in assignments if assignments[g] == item["table_id"]]
            item["occupied"] = len(item["guest_ids"])
            item["remaining"] = item["capacity"] - item["occupied"]
        conn.execute("UPDATE plans SET result_json=? WHERE id=?", (json.dumps(result), plan_id))
        conn.commit()
    return {"moved": True, "guest_id": guest_id, "table_id": target_table, "result": result}


@app.get("/plans/{plan_id}/export.csv")
def export_csv(plan_id: int):
    with sqlite3.connect(DB_PATH) as conn:
        row = conn.execute("SELECT request_json, result_json FROM plans WHERE id=?", (plan_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Plan not found.")
    req, result = json.loads(row[0]), json.loads(row[1])
    guest_by_id = {g["guest_id"]: g for g in req["guests"]}
    table_by_id = {t["table_id"]: t for t in req["tables"]}
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Guest ID", "Guest Name", "Table ID", "Zone", "Family",
        "Mobility", "Grandparent", "Warmth Preference", "Accessible Table",
    ])
    for guest_id, table_id in sorted(
        result["assignments"].items(),
        key=lambda x: (x[1], guest_by_id.get(x[0], {}).get("name", x[0])),
    ):
        g = guest_by_id.get(guest_id, {})
        t = table_by_id.get(table_id, {})
        is_acc = bool(t.get("accessible") and t.get("aisle_clearance") and t.get("wheelchair_turning_space"))
        writer.writerow([
            guest_id,
            g.get("name", guest_id),
            table_id,
            t.get("zone", "Main Hall"),
            g.get("group", "General"),
            g.get("mobility", "standard"),
            "Yes" if g.get("is_grandparent") else "No",
            g.get("warmth_preference", "any"),
            "Yes" if is_acc else "No",
        ])
    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename=shaadismart_plan_{plan_id}.csv"},
    )
