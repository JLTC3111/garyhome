# Media management standard

**GGES 1.0.0** | Applies to media-heavy applications. Numeric policies belong in application profiles.

## 1. Formats, resolution and upload processing

Choose media formats by use: WebP or other supported efficient encodings for ordinary photos, JPEG compatibility fallback, PNG for necessary lossless/transparency content, and separate video and document policies. Never convert private CVs or required original documents into ordinary public gallery images. Define context-specific dimensions for thumbnails, galleries, hero, avatars and other uses; do not upscale originals without reason. Avoid downloading full-resolution assets merely to display a thumbnail.

MUST distinguish original input limits (bytes, dimensions, pixel count, decode resource limits) from final upload limits. Validate MIME/content and size on the server. Auto-optimize images where appropriate using adaptive resolution/quality, with bounded attempts. Provide an honest error when quality or output limits cannot be met; do not silently accept degraded content. Preserve orientation, needed ICC/color information, descriptions, alt text, attribution and legally required metadata. Define privacy policy for EXIF/GPS and sensitive metadata; do not silently strip required information or publish sensitive fields. Validate the final encoded bytes, including metadata. Compare equivalent resolutions and identical resampling when assessing fidelity; assess downscaling separately. Test Chrome and Safari, transparent PNG, JPEG, WebP, large and unusual inputs. Video bitrate, duration, codec, dimensions and posters require their own profile.

## 2. Object identity and evidence

A database record is not the physical file. A Storage key may be shared by multiple records. MUST identify objects by bucket, full key and version/identity (and size/checksum where appropriate). Do not use basename alone as proof of identity or ownership. Use exact canonical references, safely handle URL encoding, aliases, migrations and renames. An ambiguous filename match is protection pending resolution, not permission to delete; a matching basename alone is not proof of an active reference.

Check saved content, draft/public versions, retained revisions, dependent applications, unsaved edit checkpoints, pending uploads, rename/replacement records, recovery snapshots and explicit holds according to the application's inventory of reference sources. Keep reference scope precise; unrelated buckets are not part of a site's inventory merely because other apps share a database. A cross-app dependency can protect a file in the owning bucket. When reference evidence or custody is uncertain, fail closed and expose the reason for review.

## 3. Lifecycle model

| State | Meaning | Allowed transition |
|---|---|---|
| Active upload/edit | Temporary protection | Attach or safely expire lease |
| Active reference | In use by saved content | Detach or remain referenced |
| Detached | Previously attached; recorded recovery snapshot | Restore, retain or eligible cleanup |
| Potential orphan | No known exact reference; not proven unused | Verify or protect |
| Verified unused | Passed current evidence checks | Start retention, restore or authorized removal |
| Recovery hold | Explicit protection | Authorized release or remain held |
| Trash | Pending removal under applicable policy | Restore or eligible permanent removal |
| Removing | Durable guarded deletion intent | Confirm removal or reconcile failure |
| Removed | Storage removal confirmed; receipt recorded | No ordinary restore |

These are conceptual states, not a prescribed database enum. A file may have overlapping protection reasons; all applicable blockers must be respected. “Unreferenced” is not synonymous with “safe to delete”. Use a clear source/category to distinguish historical orphan review from listing-scoped retention. Preserve existing lifecycle deadlines unless an approved policy explicitly changes them.

## 4. Retention and workers

Each profile MUST specify timer start, expiry, policy enablement, recovery window, reference reappearance behaviour, manual early-removal authority and exclusions. Verified inactivity begins at first valid observation, not merely object creation. Reset/cancel unused eligibility if the file is reused or identity changes. Separate retention from scheduling and from actual physical deletion. Automatic deletion switches must not implicitly remove holds or disable authorized recovery/verification.

Manual and scheduled destructive operations SHOULD share the guarded worker path. Before removal recheck authorization, live references, upload/edit protection, explicit holds, exact object identity, applicable expiry or approved early-removal intent, and concurrent operations. Use supported Storage API to delete physical objects; never delete rows from `storage.objects` as a substitute. Coordinate hold/release/restore and worker deletion through compatible reservations and locks; if external deletion is already in flight, block unsafe promises of recovery. Record auditable per-item outcomes and bytes after confirmed removal.

Release of a hold alone must not delete the file. Reinstate protection only for an existing, matching object and when safe against in-flight deletion. Retain actor and hold history. Timer behaviour on release is application policy; prefer fresh verification and a new inactivity window where appropriate, without accidentally overriding independent lifecycle safeguards. No hold grants a right to delete referenced content.

## 5. Recovery and editing

Unsaved gallery removal changes only working state; immediate undo restores local state and preserves metadata. Saved detachment should retain original key, version, attachment position, filename and relevant metadata in a durable recovery record. Restore by reattaching original object; avoid copying or reuploading unless required by a separately approved recovery mechanism. Merge only intended attachment fields; never overwrite unrelated edits, publish unexpectedly or duplicate attachments. Protect concurrent edits and expired/missing objects. Validate permissions on both the listing and file; unknown ownership means fail closed. Preserve recoverable history across reloads.

Bulk operations allow selection across pages, one explicit confirmation and internal bounded batches. Explain mixed eligibility and partial failures, without bypassing any per-item check. Do not infer successful deletion from a missing UI row. Verify final receipts and reconcile actual Storage existence safely.

## 6. Inventory and migration

Separate full inventory, historical orphan review, verified unused candidates, hold management, trash and cleanup history. Show live counts vs last scan counts with timestamps. Use lazy thumbnails and paginated/virtualized lists. Preserve reference correctness when migrating formats or paths: inventory and manifest, preserve object metadata, validate conversion and checksum, update references safely, verify old references are absent, preserve backups and retire originals through approved cleanup. Never assume a transformed file can replace a legally required original.

See [DATABASE_SECURITY](DATABASE_SECURITY.md), [ENGINEERING](ENGINEERING.md), [TESTING](TESTING.md) and the [Home profile](profiles/HOME.md) for concrete policy examples.
