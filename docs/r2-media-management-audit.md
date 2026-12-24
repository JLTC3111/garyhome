# Gary Home R2 media management audit

## Scope

This audit compares the R2migration branch at `6e6b519` with the verified permanent-deletion checkpoint `4aff75f`. It covers the complete branch diff across storage adapters, upload and gallery workflows, database migrations, publication, inventory, recovery, scheduled cleanup and staff interfaces. The audit also includes the local corrective changes described below.

The original permanent-deletion checkpoint remains available in Git. Existing Supabase-hosted listings and media retain their existing recovery and retention policies.

## Findings and corrections

| Severity | Finding at 6e6b519 | Correction |
| --- | --- | --- |
| High | Generic listing-owned R2 files in the private draft bucket could escape explicit deletion if they had never been inventoried. | Record the exact configured three-bucket scope before cleanup. A generic file requires verified absence from the public and draft buckets before a deletion receipt can be finalized. |
| High | A retired object could reappear after its successful deletion receipt or recovery expiry. The previous inventory recognised the database history and could leave the new physical object stranded. | Reopen the original immutable deletion record when an exact retired key reappears. Include any observed trash residue and retry verified removal across the affected buckets. |
| High | A recovery job interrupted before its trash copy existed could enter review with its intact source inaccessible to the restore action. | Permit Owner restoration from review when an immutable identity is available. Verify the original source or the verified trash copy before restoring access. |
| High | A failed bucket listing could prevent subsequent buckets from being scanned. An expired continuation token could stall subsequent runs. | Isolate bucket errors, record the last completed scan and restart rejected continuation tokens. Other buckets continue within the worker budget. |
| Medium | An unfinished scan temporarily hid the previous completed scan and missing-media assessment. | Retain the last completed observation and its start time while the next scan is incomplete. |
| High | Recovery expiry could delete a trash key that had changed identity since the original copy, and a missing trash copy could leave recovery stuck. | Verify the expected trash identity before expiry. Hold missing or mismatched recovery copies for review, and require an acknowledged database receipt before reporting purge completion. |
| Medium | Temporary copy failures and actual immutable identity mismatches could both enter review. | Retry unconfirmed provider operations and reserve review for verified identity mismatches. |
| Medium | A restored generic orphan could be permanently excluded from future abandonment scheduling. | Allow a subsequent recovery cycle after the renewed retention window and completion of the previous restoration. |
| Medium | Incomplete list responses could be treated as complete inventory pages. | Validate XML completion, object size and returned key counts before recording observations. |
| Medium | The existing R2 panel exposed only a limited list of recovery and review items, with few inspection controls. | Use the same storage management components and styling as the Supabase interface. Add bucket reports, paginated catalogue views, filtering, search, signed object inspection, verified recovery, explicit purge and removal history. |
| Medium | A failed private gallery preview could remain unavailable after its signed URL was refreshed. | Track preview failures using the effective image URL so renewed signed previews can load. |

## Object lifecycle coverage

Each environment uses its own three R2 buckets.

| Purpose | Staging | Production |
| --- | --- | --- |
| Published media | garyhome-r2-staging | garyhome-r2-production |
| Private drafts | garyhome-r2-staging-drafts | garyhome-r2-production-drafts |
| Private recovery and scheduled deletion | garyhome-r2-staging-deletion | garyhome-r2-production-deletion |

| Scenario | Expected application behavior |
| --- | --- |
| New photo or interrupted upload | Reserve an immutable listing-owned path. Use the private draft bucket and verify bytes before exposing a saved reference. Retry within the same reservation. |
| Draft save and editor recovery | Preserve the canonical listing URL and grant authorized short-lived private previews. A current reference or edit checkpoint protects the media. |
| Publish or republish | Verify the public copy before committing the listing. Remove the redundant private copy through the scheduled worker after the database confirms publication. |
| Rename | Create a verified replacement and retain the previous reference until the save succeeds. Queue permanent deletion of the retired key after the save. |
| Explicit listing deletion or confirmed removal of saved R2 media | Queue all listing-owned keys and remove the exact public, draft and recovery copies immediately when eligible. Retry failures until provider removal and absence are acknowledged. This preserves the behavior verified at 4aff75f. |
| Abandoned or detached upload | After seven days of inactivity with no protecting reference, verify its copy into the private recovery bucket before removing its source. |
| Orphaned generic object | Require repeated inventory observations, a safe listing-owned key, an unchanged identity, seven days without references and absence of conflicting physical copies before scheduling recovery. |
| Expired recovery item | Recheck references and permanently delete the verified trash copy after its seven-day recovery window. |
| Owner requests early purge | Require a deliberate hold confirmation, an eligible verified recovery job and a final reference and lease check. |
| Restore | Verify the surviving source or copy from the verified trash object. Registered photos reappear in gallery recovery. Generic files return to their source bucket. Remove redundant trash only after successful verification. |
| Missing, duplicated or unrecognized files | Show the inventory evidence and relevant review state. Unknown identities remain available for inspection. |
| Network interruption or worker timeout | Persist cursors, immutable deletion receipts and leased recovery jobs. Continue work from acknowledged steps. |
| Object reappears after confirmed deletion | Reopen the exact historical deletion and process the remaining physical copies. |

## Staff storage interface

Open **Listings → R2 Storage & Media Management** as a verified Owner.

- The overview reports observed storage, object counts, recovery jobs, missing registered media, and the latest scan and failure state for each bucket.
- The catalogue supports All objects, Recovery queue, Missing media, Needs review and Removal history. Search by filename, key, bucket or listing, and filter by bucket.
- Object inspection provides an authenticated five-minute link to a recorded physical object. Recognized images and MP4 videos can open inline. Other types download as attachments.
- Refresh reads existing records. Scan checks the three provider buckets and records observations. Reconciliation and early purge reuse the established hold-to-confirm controls.
- The automatic cleanup section displays the configured scheduler and the seven-day abandonment and recovery periods.

Inventory counts are observations and can be incomplete during the first scan or a partial scan. Recently completed scans are reused for up to 30 minutes. Explicit listing deletion uses its own verified cleanup path independently of inventory observation.

The catalogue and its service RPCs require Owner authorization. Signed previews remain limited to the recorded environment. Existing Supabase media controls and retention settings continue to operate separately.

## Verification

Executed locally on R2migration using isolated database fixtures, in-memory storage and signed request fixtures.

- 33 targeted storage, isolated PostgreSQL migration, transport and worker tests passed. The upgraded schema test includes the stable deletion checkpoint, private and generic media deletion, reappearing physical copies, expired recovery residue, cursor restart, Owner authorization, review restoration and catalogue filtering.
- Four targeted staff component tests passed, covering publication, rename, saved gallery removal, and the new management catalogue controls.
- The targeted hosting configuration contract passed.
- Targeted TypeScript diagnostics, Deno Edge Function checking, generated setup verification and Git whitespace checks passed.

The included migration was executed only against an isolated PGlite database. Visual appearance, actual Cloudflare object operations, large live inventories and the deployed scheduler have yet to be verified with the new revision.

## Staging release prerequisites

Apply pending migrations in order to the staging Supabase project. The existing lifecycle migration is `20261220071322_home_r2_media_lifecycle.sql` and the audit adds `20261220075352_home_r2_media_management_audit.sql`. Redeploy the existing `media-orphan-cleanup` Edge Function, then deploy the updated R2migration branch to Netlify. The corresponding private draft and deletion buckets must exist and both runtimes must have scoped credentials for all three buckets.

The branch is currently a local patch. No live project, bucket contents, deployment or Git remote was changed by this audit.

The R2 upload workflow currently supports listing photos. The registry, inventory and explicit deletion paths handle generic listing-owned R2 objects including videos and documents. Video uploading was removed on 25 December 2026; saved videos stay with their current storage provider. Moving previously saved Supabase media, migrating public R2 origins, and changing physical bucket names require a separate migration of their recorded references. Unknown or ambiguous keys require review. No automated test establishes that all external references to an unfamiliar file are discoverable.
