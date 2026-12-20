from optimizer import optimize_seating
from sample_data import build_small_demo
from models import Guest, Table, OptimizeRequest


def test_small_demo_returns_feasible_plan():
    result = optimize_seating(build_small_demo())
    assert result["status"] in ("OPTIMAL", "FEASIBLE")
    assert result["guest_count"] == 6
    assert len(result["assignments"]) == 6


def test_capacity_shortage_is_infeasible():
    request = OptimizeRequest(
        guests=[Guest(guest_id=f"G{i}", name=f"Guest {i}") for i in range(5)],
        tables=[Table(table_id="T1", capacity=4)]
    )
    result = optimize_seating(request)
    assert result["status"] == "INFEASIBLE"


def test_wheelchair_guest_gets_accessible_table():
    request = OptimizeRequest(
        guests=[Guest(guest_id="G1", name="Guest", mobility="limited_mobility")],
        tables=[
            Table(table_id="T1", capacity=1, accessible=False),
            Table(table_id="T2", capacity=1, accessible=True, aisle_clearance=True, wheelchair_turning_space=True)
        ]
    )
    result = optimize_seating(request)
    assert result["assignments"]["G1"] == "T2"


def test_grandparent_not_seated_at_drafty_table():
    request = OptimizeRequest(
        guests=[Guest(guest_id="G1", name="Grandparent", is_grandparent=True)],
        tables=[
            Table(table_id="T1", capacity=1, drafty=True),
            Table(table_id="T2", capacity=1, drafty=False)
        ]
    )
    result = optimize_seating(request)
    assert result["assignments"]["G1"] == "T2"


def test_family_group_is_seated_together():
    request = OptimizeRequest(
        guests=[
            Guest(guest_id="P1", name="Parent", group="fam", group_together=True),
            Guest(guest_id="C1", name="Child", group="fam", group_together=True),
        ],
        tables=[Table(table_id="T1", capacity=2), Table(table_id="T2", capacity=2)]
    )
    result = optimize_seating(request)
    assert result["assignments"]["P1"] == result["assignments"]["C1"]


def test_accessibility_requires_clearance_and_turning_space():
    request = OptimizeRequest(
        guests=[Guest(guest_id="W1", name="Wheelchair user", mobility="limited_mobility")],
        tables=[Table(table_id="T1", capacity=1, accessible=True, aisle_clearance=False, wheelchair_turning_space=True)]
    )
    result = optimize_seating(request)
    assert result["status"] == "INFEASIBLE"
    assert any("aisle clearance" in d for d in result["diagnostics"])
