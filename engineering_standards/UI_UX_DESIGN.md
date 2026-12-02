# UI/UX design standard

**GGES 1.0.0** | Principles 03, 05, 07, 08, 09, 10

## Information architecture and terminology

Every panel MUST have a clear responsibility. Separate navigation, configuration, operations, results and diagnostics. Use labels that communicate actual consequences, not internal database concepts. Do not call an unverified orphan safe to delete. Distinguish current inventory from historical scans and automatic-cleanup policies from one-off actions. Show the reason a control is disabled and the next available action. Prefer meaningful empty states over unexplained blank panels.

Use a compact hierarchy: primary metrics, secondary statistics, contextual policy and controls, then detailed content. Keep technical evidence, IDs, full storage paths and diagnostics behind progressive disclosure. Use real thumbnails, readable filenames, file sizes, associated record codes, lifecycle status and actionable context. Lazy-load thumbnails with stable dimensions; preserve pagination and selection. Do not present fabricated metrics, progress or policy states.

## Responsive layouts and localization

Design mobile and desktop as distinct layout contexts. Choose breakpoints based on available space, not device brands. Shorten or reword labels at narrow widths without losing meaning; supply accessible names for icon-only actions. Avoid horizontal overflow, truncated critical actions, overlapping tooltips and overly long headers. Support English and Vietnamese with localized errors, counts and date/time formats. Test long translations and 320–390px viewports.

On desktop, use resizable drawers where editing benefits from context; persist user-adjusted widths, provide maximize and independent form scrolling, sticky headers/actions, preserve drafts during resize and transitions. On mobile use full-screen editors where appropriate, safe-area-aware sticky actions, keyboard-aware scrolling and compact headers. Keep navigation available; do not unmount the whole panel during loading or background operations.

## Visual system and interaction

Reuse existing design tokens, Lucide icons and component primitives. Use consistent hierarchy, spacing, typography, borders, controls and state styling in both themes. Define exact CSS values for approved designs in a profile or [DESIGN_TOKENS](DESIGN_TOKENS.md). Use semantic accent colours consistently; destructive operations need an unmistakable label/icon and deliberate confirmation, not colour alone. Preserve keyboard focus and ensure no ring is clipped.

Use animations to explain state changes: progress bars reflect real counts; hold-to-delete shows intentional commitment; faded thumbnails indicate reversible detachment; dropdown/chevron motion explains expansion; drawers and sliders move smoothly. Avoid layout shifts and excessive motion. Respect `prefers-reduced-motion`. Loading, pressed, disabled, error, paused, completed and success states must be distinguishable. Never simulate success or use a decorative animation as proof of completion.

## Destructive operations and recovery

Separate reversible removal from physical deletion. A hold-to-delete control SHOULD use a progress fill, cancel on early release or pointer cancellation, and have a keyboard-accessible equivalent. Never run the destructive operation on ordinary click if the approved interaction requires a hold. A hold is not a substitute for authorization or final eligibility checks.

For recoverable gallery removal, preserve a recognizable thumbnail (for example 50% opacity with dashed border), an explicit Restore action and real remaining recovery time if saved. Provide Undo / Khôi phục in the relevant toast; do not leave an empty or misleading action when recovery has expired. For multiple removals, identify the batch and recover only eligible items; communicate partial outcomes. Hide removed items from active counts and public gallery output. Do not create duplicate Storage files just for a visual clone.

## Frontend/backend synchronization

Show success only on confirmed outcome. Use indeterminate progress when exact counts are not known; distinguish optimizing, uploading, saving and verification. Use real completed counts when available. Keep the panel visible while processing; disable only conflicting actions. Preserve selection across pages and durable operation state across reloads where appropriate. On timeout, reconcile with server state before retrying. Show meaningful per-item failure reasons, not only a generic toast. Update affected records, counts and filters without expensive full-inventory rescans. Preserve unsaved edits and respect concurrent changes.

## Accessibility acceptance criteria

- WCAG AA contrast target: 4.5:1 normal text, 3:1 large text and applicable non-text UI indicators. Verify rendered colours against actual adjacent backgrounds.
- Provide meaningful names, keyboard operation and visible focus for interactive controls; ensure logical reading and tab order. Provide live announcements for important progress/results without flooding assistive technology.
- Aim for 44px touch targets where practical; do not rely on hover or colour as the sole cue. Ensure disabled states and action semantics remain understandable.
- Test zoom, narrow screens, long labels, both themes and reduced motion.

The [Home profile](profiles/HOME.md) records the approved Home-specific layouts; the [design references](design_references/README.md) are visual guidance, not backend truth.
