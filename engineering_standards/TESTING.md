# Testing and verification standard

**GGES 1.0.0** | Every change needs evidence proportional to risk. Passing a helper or component test alone does not establish workflow success.

## Test layers

1. Unit: validators, encoding, status mapping, role predicates, timer boundaries, identity and conflict handling.
2. Integration: real local schema/migrations, authenticated API/RPC, Storage and worker interactions. Use production-scale synthetic or authorized sanitized fixtures, not private production dumps.
3. End-to-end: actual UI actions through backend response and final state. Test real browser layouts, both themes, mobile, keyboard, Vietnamese and English. Verify errors, cancellation and recovery.
4. Performance: complete request under realistic timeouts, dataset volume and concurrency; record elapsed time, p50/p95 where meaningful, object counts, workload and configuration. Isolated benchmark evidence is supplemental only.
5. Release smoke: verify actual deployed version, relevant functions, authenticated workflows and expected side effects only when authorized. Do not perform destructive production tests without explicit approval.

## Media regression matrix

| Scenario | Expected evidence |
|---|---|
| Large valid JPEG, PNG, WebP; transparent and metadata-heavy input | Valid optimized output within policy; correct orientation/metadata and quality; browser compatibility |
| Too large / unsupported / invalid input | Bounded failure; clear reason; no orphaned upload |
| Save, detach, undo before save | Original working state restored without physical removal |
| Saved detachment and reload | Durable recoverable reference, accurate expiry, same key and metadata |
| Mixed ownership / deleted listing | Only eligible authorized files visible/restorable; no privilege escalation |
| Filename collision / legacy path / cross-app reference / revision | Referenced objects protected; unresolved evidence remains blocked |
| Active upload or editing checkpoint | No cleanup while applicable protection exists |
| Hold release, re-hold, repeat | Identity checked, history recorded, deletion blocked while held |
| Reuse during retention | Eligibility revoked/reset; no deletion |
| Expired vs early removal | Proper policy and Owner authorization; exact live check |
| Replace same key, concurrent edits | Version mismatch blocks unsafe deletion/restoration |
| Batch pause, reload, timeout, duplicate request | Resume from durable cursor; reconcile outcomes; no duplicates or skipped files |
| Mixed batch eligibility / partial Storage failure | Per-item results, safe retries, correct counts and receipts |
| Scheduler dispatch without worker success | Failure visible at correct layer |
| Completion | Confirmed final state; no unintended scan restart |
| Physical removal | Supported Storage API result and appropriate existence reconciliation; accurate reclaimed bytes |

## UI acceptance checklist

Verify actual rendered controls match approved design, label meaning, order, thumbnail dimensions, spacing, theme colours, hover/focus/pressed/disabled states and animations. Test mobile widths and long translations, zoom, keyboard, focus rings and reduced-motion preference. Verify controls are not clipped and panel content remains mounted during operations. Confirm disabled controls explain their reason. Verify real progress and truthful success/error messages, stale counts clearly labeled, selection across pagination and accurate partial outcomes.

## Reporting format

- **Changed:** files, functions, migrations and intended behaviour.
- **Verified:** commands/workflows actually run, environment, results and evidence; distinguish local from production.
- **Unverified:** browser, release, performance or scenarios not tested.
- **Blockers / risks:** exact failures and limitations, plus safe fallback.
- **Rollout:** manual steps and order; identify authorization requirements.

Never claim an npm build, screenshot, authenticated test, production rollout or physical removal passed without evidence. No screenshots of Supabase tables for routine diagnostics. If a required test cannot run, report that limitation and give the smallest useful verification step.
