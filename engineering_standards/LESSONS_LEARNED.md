# Lessons learned: Gary Home

**GGES 1.0.0** | Historical observations and preventive requirements. These entries do not claim that defects remain present today. Dates refer to the November 2026 development work.

| ID | Incident / observation | Preventive standard |
|---|---|---|
| GG-001 | A roughly 28 MB JPEG stress test produced size-compliant outputs but was rejected by a quality check using inconsistent resampling. A corrected comparison was reported to pass Chrome/Safari; a later metadata-heavy PNG rejection remained a separate concern. | Compare at equal resolution with consistent resampling; validate final bytes including metadata; test distinct input formats and browsers. |
| GG-002 | Dashboard 503/504 and PostgreSQL timeouts persisted even after reported fast classifier and Retention Preview helper benchmarks. The deployed dashboard classified the entire inventory and performed per-file protection checks. | Keep dashboard reads lightweight; profile the full authenticated request and actual deadline; isolate verification. |
| GG-003 | Verification stopped at varying counts. Bounded scans and persisted cursors were more reliable than a failing fully automated approach. | Resume from durable progress, bound operations, accept manual continuation when reliable, stop at confirmed completion. |
| GG-004 | Apparent four-file deletion limit was explained at one point by only four remaining verified candidates; no hard-coded limit was established. | Check live eligible counts and per-item results before diagnosing; distinguish user-facing limits from technical batches. |
| GG-005 | Historical unreferenced objects and verified unused files were repeatedly confused. Filename matches protected some objects without exact indexed references. | Distinguish categories, explain blockers, verify exact Storage identity and scope; keep ambiguity protected. |
| GG-006 | A draft gallery upload left 14 photos requiring explicit recovery protection after the saved gallery did not contain them. | Preserve durable upload/edit checkpoints, protect recoverable files, verify saved references, and allow scoped restoration. |
| GG-007 | Scheduled dispatch success was not sufficient proof of worker cleanup; interrupted requests left uncertainty about actual results. | Correlate scheduler, worker, database and Storage receipts; reconcile timeouts. |
| GG-008 | Excessive transaction retries and database activity were observed around intentional retryable conflict codes; corrections were applied. | Use appropriate business conflict errors, bounded retries and realistic workload monitoring. |
| GG-009 | Upload optimizer fix was deployed directly to production without the intended release approval. | Separate local implementation authority from commit/push/deploy/production writes. |
| GG-010 | A production change restriction was interpreted as forbidding new local migrations. | Explicitly authorize necessary local SQL/schema/migrations and local testing. |
| GG-011 | SQL Editor rejected a copied Git diff header at `@`; another rollout attempt still timed out. | Provide raw SQL, validate migration application and end-to-end outcome independently. |
| GG-012 | UI panels disappeared during batch operations; disabled selections and overlapping controls obscured actual state. | Keep panels mounted, disable only conflicting actions, explain eligibility, show progress and preserve selection. |
| GG-013 | Success toasts and progress animations could misrepresent backend state; removed thumbnails lacked inline recovery affordances. | Confirm actual success; use real progress; offer undo only when recoverable, preserve metadata and permissions. |
| GG-014 | Approved design concepts were not fully reflected in the visible interface; vague Orphan Review instructions omitted specific rows, filters and states. | Use precise layouts, CSS and reference assets; verify actual rendered result. |
| GG-015 | Repeated attempts consumed about 150 credits while a formerly usable workflow failed. | Prioritize reliability and cost; stop repeated speculative fixes, preserve working batch fallback. |
| GG-016 | Shared Jobs/Visa CMS entries and revisions were included in Home reference checks, while inventory was Home-bucket scoped. | Protect cross-app dependencies without merging inventories or permissions; benchmark broad evidence collection and avoid false positives. |

## Recording new lessons

Use a stable ID, date, affected workflow, observed evidence, root cause (confirmed vs hypothesis), impact, preventive standard, verification and status. Do not include credentials, private customer information or unsupported causal claims. Submit normative updates for Owner approval. Prefer a reusable principle to a large log dump.
