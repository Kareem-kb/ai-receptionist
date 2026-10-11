# Backend query review

## Implemented budgets

- Matched service resolution: two round trips maximum.
  - One discovery query.
  - One aggregate details query for fixed price, active promotions, package components, and approved clinical rules.
- Missing or ambiguous service resolution: one discovery query.
- Clinic profile, opening hours, and upcoming closures: one aggregate query.
- Availability:
  - `earliest`: ordered and limited to three rows in SQL.
  - `exact_time`: exact and nearest rows ranked and limited to three in SQL.
  - `date_summary`: restricted to the requested date, with availability windows aggregated in SQL.
- Inbound provider-message deduplication: one set-based insert using `unnest`.
- Working hours, package components, and knowledge chunks: set-based inserts.
- Dashboard provider costs: aggregated once per AI run before tool-event summaries are joined.

## EXPLAIN status

`EXPLAIN (ANALYZE, BUFFERS)` was not run during this refactor because no local Supabase stack was available. The Supabase CLI reported that it could not connect to the local Docker daemon. No remote, staging, or production database was used as a substitute.

This is still the single largest verification gap in the backend. The budgets above are
design intent, not measured outcomes.

Run representative plans after starting the local Supabase stack, using fixture service IDs and dates:

1. Service discovery from `catalog.service_discovery_v`.
2. Aggregate service details from `catalog.approved_service_details()` (a function, not a view).
3. Each availability mode.
4. The dashboard AI-run and channel cost summaries.

## Index recommendations

No index is recommended or implemented without local execution-plan evidence. Any future recommendation should include the exact query, fixture cardinality, before/after `EXPLAIN (ANALYZE, BUFFERS)` output, write-amplification tradeoff, and a separate migration approval.
