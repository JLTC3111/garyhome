# Gary Home application profile

**GGES 1.0.0** | Scope: Gary Home only | Snapshot of decisions through 2026-11-30

This profile distinguishes previously observed implementation from approved target requirements. Reinspect live code/schema and policy flags before relying on them. It is not a current production health report or permission to execute changes. Jobs/Visa retain independent policies and access management.

## Media policy

| Item | Home decision / status |
|---|---|
| Buckets | Observed inventory scope: `property-media`, `listing-videos`. |
| Photo input | Reported implemented limit: 32 MiB original, 50 MP. Verify current validators. |
| Photo output | Reported target: at most 500,000 bytes including metadata. Adapt resolution/quality; WebP preferred, JPEG fallback as needed; transparent PNG handling must be tested. |
| Resolution | Use contextual sizes, not one universal size. A stress test produced 1920×1280; this is not a mandatory size for every image. |
| Quality | Consistent resampling at equivalent resolutions; preserve relevant metadata, orientation and colour. |
| Video | Separate rules required; do not invent current video limit. |
| Reference sources | Observed Home listings, site/editorial records, related content and shared Jobs/Visa CMS entries/revisions/media/public content. Recheck exact deployed sources. |

## Retention and recovery

| Policy | Decision |
|---|---|
| Detached saved media | 48 hours from eligible detachment; preserve recovery snapshot. Historical observations showed listing-scoped and certain restored media covered; do not assume every legacy object is captured. |
| File Trash | Existing applicable 48-hour lifecycle; preserve actual recorded deadlines and restore eligibility. |
| Verified unused | 96 hours from first valid unused observation; re-reference resets eligibility. Automatic removal independent from observation; Owner may remove verified eligible candidates early. |
| Recovery Hold | Indefinite while active. Owner can release; approved separate task: reinstate protection for same existing object, preserve history, prevent races. |
| Hold release | Approved target: fresh verification and new unused inactivity countdown where applicable; preserve independent 48-hour deadlines/safeguards. Release alone is not physical deletion. |
| Abandoned drafts | Proposal only: 5 days empty, 7 days with content, then applicable 48-hour recovery; preserve previously published content and active editing/uploads. Not an active rule without approval/verification. |

Historical read-only checks confirmed detached snapshot/restore functions and a scheduled `gary-home-media-expiry` job at minute 7 each hour, invoking `media-orphan-cleanup`. Automatic 96-hour deletion was observed disabled in preview mode during prior work; do not assume current enablement. Show real schedule, next run, policy flags and worker results. Approved target: independent functional switches for 48h/96h automatic removal, activation confirmation, manual operations and verification/recovery unaffected by disabling automatic removal. Do not add a parallel scheduler or enable deletion during a cosmetic task.

## Roles and inline gallery recovery

Owner can manage eligible media and holds, manual early removal and policy toggles; all safety checks still apply. Uploader/Editor recovery is an approved target: can only see/restore recoverable media they personally uploaded to a listing they personally created that still exists, subject to current authorization. Unknown uploader or creator identity means fail closed. No additional permanent deletion authority. Test mixed ownership batches. The observed restore backend had Owner restrictions; do not claim restricted-role integration is deployed without verification.

Approved editor UX: existing Hold-to-Delete control uses Trash2 icon and ~2s intentional hold, red fill, cancellation on early release, keyboard alternative. Removing from unsaved gallery is local and reversible. Saved recovery reattaches original object, gallery position, filename, metadata and eligible video link without reupload. Retain faded 50%-opacity thumbnail with dashed border, Restore / Khôi phục, remaining time and smooth transition; Undo / Khôi phục replaces Dismiss in relevant toast, restores eligible batch, survives reload for saved detachment. Exclude removed items from active/public gallery. Do not overwrite concurrent changes or bypass expiry.

## Approved Storage & Media Management design

### Overview and navigation

Primary metrics: Storage objects, media storage, Referenced Unused, Recovery Hold. Secondary: Orphans from Last Scan, Protected files, Verified for Trash, In Trash awaiting removal and reclaimable size if authoritative. Show inventory freshness separately from scan time. Use approved labels in both languages. “Referenced Unused” means listing-associated but no longer actively attached; not an active reference. Explain the distinction in a tooltip. “Recovery Hold” is protection regardless of reference status.

Separate manual operations from navigation. Total Files precedes Referenced Unused in navigation. Orphan Review remains a clear route for historical/uncertain files; Recovery Hold is a dedicated management section; File Trash, Cleanup History and Cleanup Runs retain their functions. Do not imply that changing a label changes backend semantics; verify the underlying tab content matches the label.

Manual operations: exact four-button order and CSS in [DESIGN_TOKENS](../DESIGN_TOKENS.md). Preserve 8px vertical gap and 1px icon margin; monochrome light/dark backgrounds and accent interaction rings. Keep all lower sections visible during batches; disable only conflicting actions.

### Orphan Review

- Header “Orphan Review”; subtitle “Review historical files without confirmed references.”
- Summary cards: Awaiting verification, Verified unused, Needs attention; authoritative counts, not mock counts.
- Filters: All files, Unverified, Verified unused, Ambiguous, with counts and visible active state.
- Selection toolbar: select all eligible across pages, selected count/size, Verify selected, Move verified files to Trash, clear selection; explain disabled/mixed actions.
- Rows: checkbox, lazy thumbnail (compact consistent dimensions), readable filename, file size/format, listing code if known, status, contextual action, expandable technical details. Unverified: Verify. Verified: Move to Trash. Ambiguous: Inspect. Protected: explain blocker; no unsafe deletion.
- Green verified, amber pending, neutral ambiguous; clear destructive cues and confirmation. Technical details include full key, object version/identity, dependency evidence and diagnostics.
- Use bounded verification, allow manual continuation, show progress without collapsing panel, update individual results, preserve filters/selection and informative empty states. Ordinary active references and upload protections belong in Total Files, not cleanup-specific views; recovery-held items primarily in Recovery Hold. Keep necessary ambiguous evidence available.

### Recovery Hold management (separate task)

Active/Released hold filters, clear badges, Release hold / Reinstate hold with lock icons, bulk selection and release/reinstatement, Undo / Hoàn tác after release. “Release hold & delete” requires explicit confirmation, fresh checks and separately authorized permanent removal. Reinstating hold requires matching existing object and safe coordination with worker; cannot promise reversal after physical removal. Preserve audit history and use cheap targeted refresh.

### Architecture and editor

Collapsible “How cleanup works” diagram based on the supplied references: manual/scheduled entrypoints, shared worker, dependencies, retention, hold/restore, final Storage API removal and receipts. Diagram must reflect actual architecture. See [reference index](../design_references/README.md). Maintain resizable Home editor drawer, maximize, persistent width, sticky header/actions, independently scrollable form, full-screen mobile editor and preserved unsaved state. Use compact mobile labels and menus. These UI requirements are approved targets, not a claim of deployed completion.

## Stability guardrails

Keep overview cheap and independent from full verification. Reuse existing ledger, reference safeguards, worker, batching and durable cursors. Preserve 48h/96h policies, exact identity, edit checkpoints, uploads, holds, cross-app checks, and existing independent access management. If full automation fails, restore known-working bounded verification with manual continuation rather than repeatedly redesigning the backend. Test actual authenticated requests and layouts. No production writes/deploy without explicit authorization.
