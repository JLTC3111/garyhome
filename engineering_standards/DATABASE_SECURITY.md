# Database, identity and application security

**GGES 1.0.0** | Principles 02, 03, 04, 05

## Authorization and independent roles

- MUST enforce every privileged action in the API/RPC/worker, not just in UI controls. Use authenticated identity and server-managed role assignments. Verify target record ownership and application membership. Never use editable user metadata or arbitrary client-supplied actor IDs as authority.
- Apply least privilege, deny by default, and separate role assignment from operational access. Staff cannot acquire greater privileges than an authorized administrator through an indirect path. Preserve existing independent Home, Visa and Jobs access management; no centralization without approval.
- Keep Operations Admin and CMS Admin distinct where applicable. Editing, reviewing, publishing, archiving and post-publication edits must follow explicitly approved app policy. Do not expose drafts or unpublished revisions through public endpoints. Private candidate CVs and recruiting media require scoped access; publishing requires consent and separate approval as applicable.
- Media restoration for restricted roles requires explicit authorization, proof of uploader identity and any required listing-creator ownership, plus target existence and current recoverability. Unknown ownership is not permission.

## Database and API safeguards

Enable RLS on exposed tables, define operation-specific policies with correct `USING`/`WITH CHECK`, and grant only needed table/function privileges. Check that views do not silently bypass RLS; use security-invoker views or private schema access where appropriate. Keep privileged functions tightly scoped; set safe search paths, schema-qualify objects, revoke unnecessary execution grants and verify server-side identity and role on every privileged entrypoint. Do not add SECURITY DEFINER merely to bypass a permission error. Test with realistic low-privilege identities, not just a database owner.

Use parameterized queries, input validation, safe error mapping, bounded pagination and typed operation contracts. Avoid intentional use of retryable transaction SQLSTATEs for business conflicts (e.g. use documented application conflict handling instead of `40001` for a routine validation conflict). Avoid exposing service-role keys, database credentials, signed private URLs, tokens or sensitive records in frontend bundles, logs, screenshots or prompts. Use managed secrets, minimal rotation blast radius and explicit environment boundaries.

## Edge Functions, scheduled operations and Storage

Authenticate user calls and verify role/resource scope. Authenticate scheduled calls using approved secret/signature mechanisms and keep worker access narrow; never trust an arbitrary “cron” flag. Revalidate identity, references and retention before deletion. Coordinate concurrent actions; honor holds and worker leases. Persist audit records and report actual outcomes. Use Storage API for removal, not direct metadata row deletion. Verify service credentials are server-only. Check current Supabase documentation and advisories before implementation or migration.

## Cross-application dependency checks

Shared database does not mean shared access. Inventory is bucket/application-scoped. Protect a Home object if it is truly referenced in Jobs or Visa. Record and test the relevant reference sources, including historical revisions where required by policy. Resolve exact keys, safe aliases and ambiguous names without allowing unrelated records to bypass domain boundaries or indefinite false-positive protection. Do not remove protection merely to improve a count. Do not scan all private records into a public client response.

## Verification and production access

Test unauthorized calls, object-ID substitution, mixed-ownership batches, stale membership, anonymous access, direct RPC invocation, public/draft isolation and cross-app access. Read-only production investigations must use minimal aggregates or targeted evidence. Do not screenshot database tables for routine investigation. Never execute production data/schema writes or deploy without explicit authorization.

Useful references (verify current versions during implementation): [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Storage access control](https://supabase.com/docs/guides/storage/security/access-control), [Edge Functions](https://supabase.com/docs/guides/functions), [Changelog](https://supabase.com/changelog).
