# ShaadiSmart roadmap

## Phase 1 — Constraint optimizer (included)
FastAPI + OR-Tools CP-SAT; guest/table models; 400 guest demo; core hard constraints and soft preferences.

## Phase 2 — Usable local seating planner (included)
React-free lightweight web UI served by FastAPI; table cards; search/filter; save/load SQLite; rule-checked manual drag/drop; CSV export and print.

## Phase 3 — Dynamic capacity and late RSVP (included)\n- UI selectors for 4/6/8/10 seats and 100/400/500/800 guest demo sizes.\n- Calculate table count automatically for selected capacity.\n- Add a late RSVP guest and re-optimize with previous assignments as a stability preference.\n- Save the revised plan as a new saved plan.\n\n## Phase 4 — Cloud-ready product (next)
- Replace local SQLite with DynamoDB (or managed relational DB) and store wedding/event IDs.
- Add authentication and per-wedding authorization (Cognito).
- Add guest RSVP CRUD/import from CSV and venue/table editor.
- Add a complete validator for all pairwise and group rules after any manual edit.
- Add plan versioning, audit trail, rollback and incremental late-RSVP reoptimization with prior assignment stability.
- Deploy frontend (Amplify or static S3/CloudFront), API (Lambda + API Gateway or container hosting), database and monitoring.
- Optional Bedrock feature: translate organizer's natural-language notes into structured constraints; user confirms before solver applies them. Keep CP-SAT as the authoritative seat allocator.
