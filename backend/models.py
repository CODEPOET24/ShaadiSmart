from typing import Literal
from pydantic import BaseModel, Field, model_validator


class Guest(BaseModel):
    guest_id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    group: str = "General"
    mobility: Literal["standard", "limited_mobility"] = "standard"
    is_grandparent: bool = False
    warmth_preference: Literal["any", "warm", "neutral", "cool"] = "any"
    must_sit_with: list[str] = Field(default_factory=list)
    cannot_sit_with: list[str] = Field(default_factory=list)
    # Optional relationship labels: group_together seats members of a named group together.
    group_together: bool = False
    guardian_id: str | None = None
    # Optional metadata extracted from CSV imports.
    preferred_zone: str | None = None
    notes: str = ""


class Table(BaseModel):
    table_id: str = Field(min_length=1)
    capacity: int = Field(ge=1, le=20)
    accessible: bool = False
    drafty: bool = False
    warmth: Literal["warm", "neutral", "cool"] = "neutral"
    zone: str = "Main Hall"
    # Real venue accessibility dimensions are configured table-by-table.
    aisle_clearance: bool = False
    wheelchair_turning_space: bool = False
    layout_x: float | None = None
    layout_y: float | None = None


class OptimizeRequest(BaseModel):
    guests: list[Guest] = Field(min_length=1, max_length=1000)
    tables: list[Table] = Field(min_length=1, max_length=200)
    previous_assignment: dict[str, str] = Field(default_factory=dict)
    time_limit_seconds: int = Field(default=10, ge=1, le=30)

    @model_validator(mode="after")
    def validate_ids_and_references(self):
        guest_ids = [g.guest_id for g in self.guests]
        table_ids = [t.table_id for t in self.tables]
        if len(set(guest_ids)) != len(guest_ids):
            raise ValueError("guest_id values must be unique")
        if len(set(table_ids)) != len(table_ids):
            raise ValueError("table_id values must be unique")
        guest_set = set(guest_ids)
        for guest in self.guests:
            for other in guest.must_sit_with + guest.cannot_sit_with:
                if other not in guest_set:
                    raise ValueError(f"{guest.guest_id} references unknown guest {other}")
                if other == guest.guest_id:
                    raise ValueError(f"{guest.guest_id} cannot reference themselves")
            if guest.guardian_id and guest.guardian_id not in guest_set:
                raise ValueError(f"{guest.guest_id} references unknown guardian {guest.guardian_id}")
        return self
