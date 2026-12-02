# Gary Group Engineering Standard (GGES)

**Version:** 1.0.0 | **Date:** 2026-11-30 | **Status:** initial standards package for owner review/adoption

## Purpose

Capture reusable lessons from building Gary Home and establish a common engineering and UI/UX baseline for Gary Home, Gary Visa, Gary Teaching Jobs and future applications. This package documents desired standards, not a certification of current deployment. Application-specific rules remain separate; no centralized access portal is implied.

## Ten core principles (approved order)

| No. | Principle | Meaning |
|---|---|---|
| 01 | Performance and scalability | Design for realistic data volumes, bounded processing and finite resources. |
| 02 | Data integrity | Keep database references, physical objects and user-visible records consistent. |
| 03 | Recoverability | Make destructive operations reversible wherever feasible. |
| 04 | Security and ownership | Enforce authorization and ownership on the server. |
| 05 | Observability | Provide accurate states, logs, progress, timestamps and receipts. |
| 06 | Failure tolerance | Recover safely from timeouts, interruptions and partial failures. |
| 07 | State synchronization | Reflect authoritative backend state in the frontend. |
| 08 | Accessibility | Ensure contrast, keyboard access, touch targets and reduced motion. |
| 09 | Maintainability and cost efficiency | Prefer simple, reusable, proven solutions. |
| 10 | Information architecture | Give every interface, panel and action a clear purpose. |

This ordering does not allow sacrificing security or integrity for performance. Required safeguards are non-negotiable.

## How to interpret this library

- **MUST / MUST NOT:** mandatory engineering requirement upon adoption.
- **SHOULD:** preferred practice; document justified exceptions.
- **MAY:** optional technique.
- **Observed:** supported by past production checks or reported tests; not necessarily current state.
- **Approved requirement:** agreed intended behaviour; implementation still needs verification.
- **Proposal:** requires policy/design approval before activation.

Application profiles define domain-specific decisions. A stricter security requirement takes precedence over a convenience default; conflicts must be surfaced. Never treat an old screenshot or historical count as current production truth.

## Modules

| Document | Scope |
|---|---|
| [ENGINEERING](ENGINEERING.md) | Architecture, budgets, failure handling, observability |
| [MEDIA_MANAGEMENT](MEDIA_MANAGEMENT.md) | Media processing, lifecycle, ownership, deletion and restore |
| [DATABASE_SECURITY](DATABASE_SECURITY.md) | Access control, RLS, API/worker security |
| [UI_UX_DESIGN](UI_UX_DESIGN.md) | Information architecture, responsive behaviour, real feedback |
| [DESIGN_TOKENS](DESIGN_TOKENS.md) | CSS defaults, Home action styling, accessibility |
| [TESTING](TESTING.md) | Verification gates and regression cases |
| [DEPLOYMENT](DEPLOYMENT.md) | Local authorization, migration, rollout and rollback |
| [LESSONS_LEARNED](LESSONS_LEARNED.md) | Incident patterns and preventive rules |
| [HOME profile](profiles/HOME.md) | Home-specific policies and approved UX |
| [Design references](design_references/README.md) | Original visual references and interpretation |
| [CHANGELOG](CHANGELOG.md) | Version history |

## Adoption and distribution

1. Keep a single authoritative, version-controlled GGES repository/directory at group level.
2. Copy the complete `engineering_standards/` directory into each application repository root, at a recorded version, or use an explicitly supported version-pinned dependency. Do not depend on parent directory visibility, absolute local paths, or a symlink outside the checkout for cloud worktrees.
3. Merge the supplied [AGENTS.md](../AGENTS.md) instructions into each repository's existing root `AGENTS.md`. Do not overwrite project instructions. Existing deeper instructions remain relevant; resolve policy conflicts with the owner.
4. Add a short app-specific pointer in that repository to its applicable profile. Home uses `profiles/HOME.md`; Visa and Jobs should develop their own approved profiles rather than inherit Home limits.
5. Verify the agent can find the standards from a fresh checkout and a fresh task. Ask it to identify the applicable version and modules without loading everything. Do not make every routine task read all reference material.
6. Maintain standards changes by review and versioned sync. Record the release and affected applications. Keep local exceptions explicit and approved.

Example task instruction: “Implement the requested feature according to GGES v1.0.0 and the applicable repository instructions. Keep the scope limited; report verification and rollout requirements.”

Codex configuration reference: [Custom instructions with AGENTS.md](https://developers.openai.com/codex/guides/agents-md). Agent discovery and context limits may vary with configuration; verify actual behaviour in the target environment.

## Ownership and change management

Propose updates when an incident reveals a reusable lesson; record evidence, impact, proposed standard and compatibility. Owner approval precedes changes to normative guidance. Use semantic versions: major for incompatible rules, minor for compatible additions, patch for corrections. A documentation release alone does not authorize production code or database changes.
