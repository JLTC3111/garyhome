# Gary Group Engineering Standard (GGES) v1.0.0

Apply these instructions to work in this repository. Preserve existing repository-specific instructions and read only the relevant modules before implementing. The directory `engineering_standards/` must be present in the repository or explicitly available in the workspace. If required guidance is missing, report it rather than guessing.

## Non-negotiable rules

- Keep the requested scope small; reuse working components and infrastructure. Reliability precedes convenience. The numbered principles in [README](engineering_standards/README.md) guide tradeoffs, not permission to compromise security, privacy or data integrity.
- Enforce authorization, ownership and destructive-operation safety server-side. Never trust client flags, filename matches or UI visibility as authorization.
- Keep routine reads cheap. Use bounded resumable processing for expensive work and authoritative live checks before destructive operations. Preserve valid progress.
- Preserve existing application-specific permissions and independent access management. Do not centralize authentication or policy without approval.
- Local implementation, SQL, schema changes, new migrations, Edge Functions and local migration-backed testing are authorized within scope. Production investigation is read-only. Do not commit, push, deploy, execute production migrations or write production data without explicit authorization.
- Test the affected end-to-end workflow, including failures, both themes and mobile where applicable. State what is verified, unverified, blocked and risky. Never claim a build or deployment passed unless actually verified.
- Do not silently change standards, expand scope or introduce new tasks. Propose changes for approval. If a complex fix repeatedly fails, stop and prefer a known-working bounded approach.

## Read the applicable module(s)

| Task | Reference |
|---|---|
| Architecture, performance, reliability | [ENGINEERING](engineering_standards/ENGINEERING.md) |
| Uploads, storage, references, cleanup, recovery | [MEDIA_MANAGEMENT](engineering_standards/MEDIA_MANAGEMENT.md) |
| Roles, RLS, database, APIs, Edge Functions | [DATABASE_SECURITY](engineering_standards/DATABASE_SECURITY.md) |
| Layout, labels, interaction, mobile | [UI_UX_DESIGN](engineering_standards/UI_UX_DESIGN.md) |
| CSS, colour, animation, accessibility | [DESIGN_TOKENS](engineering_standards/DESIGN_TOKENS.md) |
| Testing and evidence | [TESTING](engineering_standards/TESTING.md) |
| Migrations and releases | [DEPLOYMENT](engineering_standards/DEPLOYMENT.md) |
| Recurring failures | [LESSONS_LEARNED](engineering_standards/LESSONS_LEARNED.md) |

Read the applicable application profile in `engineering_standards/profiles/` when working on application-specific policies. [HOME](engineering_standards/profiles/HOME.md) describes Gary Home only; do not apply its numeric limits, retention rules or role grants to other sites. Consult [README](engineering_standards/README.md) for precedence, adoption and maintenance.
