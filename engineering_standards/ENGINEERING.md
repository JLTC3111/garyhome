# Engineering and architecture

**GGES 1.0.0** | Principles 01, 02, 05, 06, 07, 09

## Architecture and scope

- MUST inspect the existing implementation, interfaces, schema and constraints before making changes. Prefer targeted repair and reuse over parallel implementations, unnecessary abstractions or full rewrites.
- Separate presentation, application state, authorization, persistence and destructive workers. Shared infrastructure does not imply shared permission domains.
- Separate cheap reads from expensive verification and writes. A dashboard MUST NOT rebuild all reference evidence or perform an unbounded verification scan on load. Use persisted statistics or bounded queries, with freshness clearly indicated. A cached eligibility result is not final deletion authorization.
- Define explicit contracts: operation ID, input, status, progress, error codes, version or revision, and result. Keep backward compatibility during rolling updates.
- Keep application-specific policies configurable and independent. Avoid accidental cross-site changes.

## Bounded work and performance

- Estimate object count, rows, reference document size, API latency, concurrency and storage/egress cost before choosing an approach. Benchmark the full authenticated request against actual timeouts and representative volume, not only a helper.
- Process expensive operations in deterministic bounded batches using durable cursors and operation IDs. A single user authorization may drive multiple technical batches. Allow pause, resume and retry without restarting valid completed work. A manual continuation is acceptable when it is the reliable fallback.
- Build reusable reference evidence once per appropriate snapshot or batch; invalidate it when relevant data changes. Do not repeat broad JSON scans for every object. Prefer targeted indexed lookups and set-based queries. Profile query plans; avoid assuming that indexing alone fixes latency.
- Stop at confirmed completion. Do not start a new cycle automatically without the intended trigger. Explicitly distinguish a new cycle from resumption.
- Bound polling frequency, retries, batch size and concurrency; use backoff and jitter for transient failures. Avoid retryable SQLSTATEs for intentional application conflicts. Do not solve an expensive query by simply increasing timeouts.
- Keep cheap inventory browsing, verification, and deletion independently available where safe. One failed panel request should not hide or block unrelated views.

## Failure tolerance and consistency

Use idempotent operations, stable identity and persisted checkpoints. Reconcile a timeout against authoritative server state before retrying. Treat a network failure as an unknown outcome, not proof that nothing happened. Handle duplicate requests, worker interruption, concurrent editing, object replacement and partial batch failures. Serialize conflicting actions on the same resource, but do not globally disable unrelated actions.

For external side effects (e.g. Storage API removal), reserve intent with current identity, perform the guarded operation, then record the outcome; recover interrupted reservations. Do not claim that database and remote storage operations form one ACID transaction. Use a safe failure state when the outcome is ambiguous.

## Observability and resource accounting

- Expose authoritative operation states (queued/running/paused/complete/failed), processed and remaining counts, timestamps, errors, per-item receipts and progress across reloads where appropriate.
- Distinguish discovered, verified, protected, scheduled and physically removed objects. Report bytes actually reclaimed only after confirmation. Identify stale statistics and separate last scan time from latest inventory refresh.
- Log correlation/operation IDs, actor, operation, result, elapsed time and safe diagnostic context. Avoid secrets, full sensitive payloads and unnecessary user records.
- Distinguish a scheduler dispatch, worker invocation, database success and completed operation. Monitor worker-level results, not only scheduled-job success.
- Track physical storage, metered storage, cached/uncached egress, CPU, request volume and failure rate separately; estimates are not billing facts.

## Cost and fallback

If two or three targeted attempts fail, reassess the root cause and budget. Prefer the last stable implementation (including manual continuation) over repeated speculative optimization. Restore selectively, preserving later safety migrations and data. Do not expand task scope, repeatedly benchmark expensive production operations, or consume additional agent credits on cosmetic work while the workflow remains broken. Record the chosen fallback and remaining limitation.

See [TESTING](TESTING.md), [DEPLOYMENT](DEPLOYMENT.md) and [LESSONS_LEARNED](LESSONS_LEARNED.md).
