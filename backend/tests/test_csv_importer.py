from csv_importer import build_sample_csv, build_tables_for_guests, parse_guests_csv
from models import Guest, OptimizeRequest, Table
from optimizer import optimize_seating
from sample_data import build_400_guest_demo


def test_parse_excel_csv_with_bom_and_names():
    raw = (
        "\ufeffFull Name,Family Name,Wheelchair,Senior,Preference,Sit With,Separate From,Notes\n"
        "Aarav Sharma,Sharma,no,no,warm,Priya Sharma,Uncle Bob,\n"
        "Priya Sharma,Sharma,no,no,warm,,,\n"
        "Dada Ji,Sharma,yes,yes,warm,,,uses wheelchair\n"
        "Uncle Bob,Verma,no,no,cool,,,\n"
    ).encode("utf-8")

    parsed = parse_guests_csv(raw, table_capacity=4)
    assert parsed["summary"]["guest_count"] == 4
    assert parsed["summary"]["wheelchair_count"] == 1
    assert parsed["summary"]["grandparent_count"] == 1
    assert parsed["summary"]["must_sit_pairs"] == 1
    assert parsed["summary"]["cannot_sit_pairs"] == 1

    by_name = {g["name"]: g for g in parsed["guests"]}
    # Symmetric pairing verified
    assert by_name["Priya Sharma"]["guest_id"] in by_name["Aarav Sharma"]["must_sit_with"]
    assert by_name["Aarav Sharma"]["guest_id"] in by_name["Priya Sharma"]["must_sit_with"]
    assert by_name["Uncle Bob"]["guest_id"] in by_name["Aarav Sharma"]["cannot_sit_with"]
    assert by_name["Aarav Sharma"]["guest_id"] in by_name["Uncle Bob"]["cannot_sit_with"]
    assert by_name["Dada Ji"]["mobility"] == "limited_mobility"
    assert by_name["Dada Ji"]["is_grandparent"] is True


def test_semicolon_csv_and_notes_extraction():
    raw = (
        "Name;Family;Notes\n"
        "Nani Devi;Kapoor;Grandmother prefers warm seat\n"
        "Rohan;Kapoor;Uses wheelchair and prefers cool area\n"
        "Meera;Kapoor;\n"
        "Kabir;Kapoor;\n"
    ).encode("utf-8")
    parsed = parse_guests_csv(raw, table_capacity=4)
    by_name = {g["name"]: g for g in parsed["guests"]}
    assert by_name["Nani Devi"]["is_grandparent"] is True
    assert by_name["Nani Devi"]["warmth_preference"] == "warm"
    assert by_name["Rohan"]["mobility"] == "limited_mobility"
    assert by_name["Rohan"]["warmth_preference"] == "cool"


def test_sample_csv_end_to_end_optimization():
    raw = build_sample_csv().encode("utf-8")
    parsed = parse_guests_csv(raw, table_capacity=8)
    tables = build_tables_for_guests(parsed["guests"], table_capacity=8)
    req = OptimizeRequest(guests=parsed["guests"], tables=tables, time_limit_seconds=10)
    res = optimize_seating(req)
    assert res["status"] in ("OPTIMAL", "FEASIBLE")
    assert res["guest_count"] == 48
    assignments = res["assignments"]
    table_by_id = {t["table_id"]: t for t in tables}
    # Wheelchair users must be at fully accessible tables
    for g in parsed["guests"]:
        t = table_by_id[assignments[g["guest_id"]]]
        if g["mobility"] == "limited_mobility":
            assert t["accessible"] and t["aisle_clearance"] and t["wheelchair_turning_space"]
        if g["is_grandparent"]:
            assert not t["drafty"]
        for other in g["must_sit_with"]:
            assert assignments[g["guest_id"]] == assignments[other]
        for other in g["cannot_sit_with"]:
            assert assignments[g["guest_id"]] != assignments[other]
        if g["guardian_id"]:
            assert assignments[g["guest_id"]] == assignments[g["guardian_id"]]


def test_demo_400_is_feasible_with_accessibility():
    req = build_400_guest_demo(table_capacity=8, guest_count=100)
    res = optimize_seating(req)
    assert res["status"] in ("OPTIMAL", "FEASIBLE")
    assert res["guest_count"] == 100
    table_by_id = {t.table_id: t for t in req.tables}
    for g in req.guests:
        t = table_by_id[res["assignments"][g.guest_id]]
        if g.mobility == "limited_mobility":
            assert t.accessible and t.aisle_clearance and t.wheelchair_turning_space
        if g.is_grandparent:
            assert not t.drafty


def test_soft_family_cohesion_groups_family():
    guests = [
        Guest(guest_id=f"A{i}", name=f"Sharma {i}", group="Sharma") for i in range(4)
    ] + [
        Guest(guest_id=f"B{i}", name=f"Patel {i}", group="Patel") for i in range(4)
    ]
    tables = [Table(table_id="T1", capacity=4), Table(table_id="T2", capacity=4)]
    res = optimize_seating(OptimizeRequest(guests=guests, tables=tables))
    assert res["status"] in ("OPTIMAL", "FEASIBLE")
    sharma_tables = {res["assignments"][f"A{i}"] for i in range(4)}
    patel_tables = {res["assignments"][f"B{i}"] for i in range(4)}
    assert len(sharma_tables) == 1
    assert len(patel_tables) == 1
    assert sharma_tables != patel_tables


def test_preflight_detects_oversized_connected_group():
    guests = [
        Guest(guest_id="G1", name="A", must_sit_with=["G2"]),
        Guest(guest_id="G2", name="B", must_sit_with=["G3"]),
        Guest(guest_id="G3", name="C"),
    ]
    tables = [Table(table_id="T1", capacity=2), Table(table_id="T2", capacity=2)]
    res = optimize_seating(OptimizeRequest(guests=guests, tables=tables))
    assert res["status"] == "INFEASIBLE"
    assert any("larger than every table" in d for d in res["diagnostics"])
