# Development authorization, migrations and deployment

**GGES 1.0.0** | Applies to developers and coding agents.

## Authorization boundary

Within the requested task, all necessary local implementation changes are authorized: frontend, backend, SQL functions, schemas, new migrations, Edge Functions, test infrastructure and local database execution/testing. Create migrations when technically appropriate. Do not interpret production restrictions as a prohibition on local schema work.

Read-only production investigation is permitted when necessary to establish root cause. Do not commit, push, deploy, execute production migrations, modify production data, change production secrets or run destructive production tests without explicit authorization. User approval of a design or implementation prompt is not production release approval. Keep visual-only tasks separate from backend functionality; do not broaden scope automatically.

## Local implementation and migration discipline

Inspect the existing migration order, schema, current code and dependencies. Check current platform documentation/CLI help before generating commands. Use the repository's migration tooling to create valid versioned SQL. Prefer additive, compatible changes and explicit backfill plans. Review privileges, RLS, function grants, indexes, lock duration, transaction boundaries and data implications. Test from a clean local schema and a representative upgrade path. Never rewrite already-applied migration history to conceal a correction. Document any manual application and reconcile tracking according to the repository's established process.

Provide exact raw SQL paths and copy/paste commands where relevant. Do not paste Git diff headers (`@@`, `+`, `-`) into SQL Editor. Verify the actual migration content, not just its diff; confirm appropriate transaction handling and successful execution. Keep credentials out of prompts, source and terminal examples. Use established service configuration and secure prompting.

## Rollout plan (manual unless explicitly authorized)

1. Identify the exact repo revision, target project/environment and prerequisites. Provide changed files, ordered migrations, Edge Function changes and frontend changes.
2. Record backup/recovery strategy, expected side effects, compatibility window and rollback/fallback. Verify safeguards remain active.
3. State the correct order for compatible SQL/API/worker/frontend releases; do not assume one order fits every change. Provide exact commands from current repository/tool configuration, including any credentials the operator must supply securely.
4. Operator authorizes and executes production changes. Verify migration applied through deployed definitions and migration history where available. A pasted SQL statement or cron dispatch alone is not success.
5. Verify deployed code version and authenticated end-to-end requests with approved non-destructive smoke tests. Check actual logs, response latency and user-visible states. Report unverified destructive or rollout-dependent behaviour separately.

## Rollback and fallback

Prefer selective restoration of last-working functionality over blanket Git rollback if schema/data evolved. Use forward corrective migrations or explicitly validated reversible changes. Keep independent safeguards, retention deadlines and existing recovery records intact. Do not remove new safety logic just to make a query fast. If automated scans are unreliable, use bounded manual continuation. Stop speculative repeated repairs; reassess root cause and cost. Document known limitations and follow-up only if requested.

## Standards changes

Do not silently update GGES or the approved design/policy profile. Propose changes with evidence; obtain approval; version and distribute consistently. Keep secrets and sensitive production record details out of version-controlled standards.
