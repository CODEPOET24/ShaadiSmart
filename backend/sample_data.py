import math
from models import Guest, Table, OptimizeRequest


def build_400_guest_demo(table_capacity: int = 8, guest_count: int = 400) -> OptimizeRequest:
    guests = []
    mobility_ids = {i for i in (5, 105, 205, 305, 405, 505, 605, 705) if i <= guest_count}
    grandparent_ids = {i for i in (1, 2, 101, 102, 201, 202, 301, 302) if i <= guest_count}
    for i in range(1, guest_count + 1):
        guests.append(Guest(
            guest_id=f"G{i:03d}",
            name=f"Guest {i:03d}",
            group=f"Family_{((i - 1) // 8) + 1}",
            mobility="limited_mobility" if i in mobility_ids else "standard",
            is_grandparent=i in grandparent_ids,
            warmth_preference="warm" if i % 5 == 0 else ("cool" if i % 7 == 0 else "any"),
        ))

    # Example relationship constraints that fit within any supported table size (4, 6, 8, 10).
    if guest_count >= 11:
        guests[9].must_sit_with = ["G011"]
        guests[10].must_sit_with = ["G010"]
    if guest_count >= 26:
        guests[24].cannot_sit_with = ["G026"]
        guests[25].cannot_sit_with = ["G025"]

    table_count = math.ceil(guest_count / table_capacity)
    # Proportional wedding hall zoning so 100, 400, 500, 800 guests all look organized.
    n_stage = max(1, round(table_count * 0.22))
    n_acc = max(math.ceil(max(1, len(mobility_ids)) / table_capacity) + 1, round(table_count * 0.12))
    n_family = max(1, round(table_count * 0.20))
    n_entrance = max(0, round(table_count * 0.10)) if table_count >= 10 else 0
    n_cool = max(0, round(table_count * 0.16)) if table_count >= 8 else 0

    tables = []
    for i in range(1, table_count + 1):
        tid = f"T{i:02d}" if table_count < 100 else f"T{i:03d}"
        if i <= n_stage:
            zone, warmth, drafty, accessible = "Near Stage (Warm)", "warm", False, False
        elif i <= n_stage + n_acc:
            zone, warmth, drafty, accessible = "Accessible Lounge", "neutral", False, True
        elif i <= n_stage + n_acc + n_family:
            zone, warmth, drafty, accessible = "Family & Quiet", "warm", False, False
        elif i > table_count - n_entrance:
            zone, warmth, drafty, accessible = "Near Entrance", "cool", True, False
        elif i > table_count - n_entrance - n_cool:
            zone, warmth, drafty, accessible = "Garden / AC (Cool)", "cool", False, False
        else:
            zone, warmth, drafty, accessible = "Main Hall", "neutral", False, False

        tables.append(Table(
            table_id=tid,
            capacity=table_capacity,
            accessible=accessible,
            aisle_clearance=accessible,
            wheelchair_turning_space=accessible,
            drafty=drafty,
            warmth=warmth,
            zone=zone,
        ))
    return OptimizeRequest(guests=guests, tables=tables, time_limit_seconds=15)


def build_small_demo() -> OptimizeRequest:
    guests = [
        Guest(guest_id="G1", name="Grandmother", is_grandparent=True, warmth_preference="warm"),
        Guest(guest_id="G2", name="Grandfather", is_grandparent=True, must_sit_with=["G1"]),
        Guest(guest_id="G3", name="Wheelchair Guest", mobility="limited_mobility"),
        Guest(guest_id="G4", name="Uncle A", cannot_sit_with=["G5"]),
        Guest(guest_id="G5", name="Uncle B"),
        Guest(guest_id="G6", name="Cousin", warmth_preference="cool"),
    ]
    tables = [
        Table(table_id="T1", capacity=3, accessible=True, aisle_clearance=True, wheelchair_turning_space=True, drafty=False, warmth="warm", zone="Warm Area"),
        Table(table_id="T2", capacity=3, accessible=True, aisle_clearance=True, wheelchair_turning_space=True, drafty=True, warmth="cool", zone="Near Door"),
    ]
    return OptimizeRequest(guests=guests, tables=tables, time_limit_seconds=5)
