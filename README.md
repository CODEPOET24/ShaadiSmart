# ShaadiSmart — Phase 5 (One-Go CSV Import & Live Top-Down Hall Visualizer)

ShaadiSmart lets wedding planners upload an Excel-exported guest list CSV **once**, automatically extracts guest details (names, families, mobility needs, grandparents, comfort preferences, and relationships), solves seating with **OR-Tools CP-SAT**, and renders a **dynamic top-down wedding hall floorplan** showing zone separation, round tables, individual chairs, and seated guests.

## What's New

- **One-Go Frontend CSV Import (`guest_list.csv`)** — Drag-and-drop or browse any Excel-exported CSV (handles UTF-8 BOM, comma/semicolon/tab delimiters, flexible column aliases, ID or name-based relationships, and helpful free-text hints from notes). No manual JSON entry required.
- **Sample CSV Template** — Click **Sample CSV** in the dashboard (or download from `/templates/guests.csv`, or use `examples/guest_list_sample.csv`).
- **Dynamic Top-Down Wedding Hall Floorplan (`frontend/floorplan.js`)** — Pure SVG top-down architectural view displaying:
  - Stage/Mandap, Main Aisle, and Entrance double doors
  - Zone separation with light semantic pastel colors (warm amber near stage, calm teal for accessible lounge, soft lavender for family/quiet, sky blue for cool/AC garden, soft rose for drafty entrance)
  - Round banquet tables with exact chair counts (`4`, `6`, `8`, or `10`) and top-down seated guest icons tinted by family
  - Distinct wheelchair (`♿`) and grandparent (`★`) indicators, empty hollow chairs, hover tooltips, zoom/fit controls, view toggles (`Hall + Cards`, `Hall Only`, `Cards Only`), search highlighting, click-to-inspect table bar, and direct drag-and-drop onto floorplan tables
- **Visual Venue & Relationship Configurator** — Configure zones, table counts, warmth, accessibility (`accessible + aisle clearance + wheelchair turning space`), draftiness, and guest pairs visually (optional advanced JSON overrides remain preserved underneath).
- **Soft Family Cohesion** — Keeps members of the same family clustered across the fewest possible tables without causing infeasibility when a family is larger than one table.
- **Preserved Features**: Dynamic capacities (`4, 6, 8, 10`), demo generator (`100, 400, 500, 800`), grandparent & wheelchair hard constraints, symmetric family/separation checks, Late RSVP re-optimization with strong stability, SQLite save/load, drag-and-drop moves, and enriched CSV export.

## Bug Fixes Included

- Fixed `sample_data.py` demo tables to include `aisle_clearance=True` and `wheelchair_turning_space=True` on accessible tables so demo generation succeeds under Phase 4+ accessibility rules.
- Strengthened `/plans/{plan_id}/move` to validate full accessibility (`accessible + aisle_clearance + wheelchair_turning_space`), symmetric separation, and symmetric must-sit/guardian/group-together rules.
- Upgraded `preflight_diagnostics` to check connected components of together-rules using Union-Find.
- Styled previously unstyled table card tags, occupancy badges, drag-over states, and special guest chips in `styles.css`.

## Run on Windows (Python 3.11)

```powershell
cd shaadismart\backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --no-cache-dir -r requirements.txt
python -m uvicorn main:app --reload
```

Open:
- Dashboard: http://127.0.0.1:8000/
- API docs: http://127.0.0.1:8000/docs
- Health: http://127.0.0.1:8000/health

## API Endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | Frontend dashboard |
| GET | `/health` | Backend status |
| GET | `/templates/guests.csv` | Download sample Excel-friendly guest CSV |
| POST | `/import/csv` | Parse & extract structured guest/table data from CSV |
| POST | `/import/csv/optimize` | One-step CSV upload → extract → OR-Tools optimize |
| GET | `/demo/data-400` | Sample guest and venue data |
| POST | `/optimize` | Optimize a supplied guest/table request |
| POST | `/demo/optimize-400` | Generate the 400-person sample seating plan |
| POST | `/plans/save` | Save a plan in SQLite |
| GET | `/plans/latest` | Load latest saved plan |
| GET | `/plans` | List recent saved plans |
| POST | `/plans/{id}/move` | Move guest with server-side symmetric rule checks |
| GET | `/plans/{id}/export.csv` | Download enriched seating assignment CSV |

## Testing

```powershell
cd backend
pytest tests
```
