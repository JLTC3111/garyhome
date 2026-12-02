# Design tokens and CSS specifications

**GGES 1.0.0** | Shared defaults are recommendations; Home's approved action design is app-specific. Do not globally overwrite existing brand tokens.

## Shared starting points

| Property | Default |
|---|---|
| Control minimum height | 44px |
| Radius | 8px |
| Padding | 12px 16px |
| Icon size | 18px |
| Icon inline margin | 1px |
| Vertical gap between stacked buttons | 8px |
| Weight | 600 |
| Transition | 180ms ease; transform 120ms ease |
| Hover/focus outer ring | 3px |
| Active ring | 2px |
| Pressed scale | 0.985 |
| Disabled opacity | 0.45 |

These are not a mandate to make all buttons identical. Use component-specific tokens where warranted. Keep horizontal icon-to-text spacing distinct from vertical stack spacing. Check CSS specificity, clipping, pointer/keyboard states, RTL where applicable and theme boundaries. A visual style may require adjustment for accessibility; report exceptions rather than silently change approved design.

## Home manual operations: approved CSS

Order and Lucide components: Refresh inventory (`RefreshCw`), Scan for unreferenced files (`ScanSearch`), Verify unused files (`FileCheck`), Clean up verified orphaned files (`Trash2`). Use monochrome backgrounds/text in both themes. Accent colours are for borders/rings, not solid fills. Amber-700 replaces earlier amber proposals.

```css
.media-action-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
  /* Reserve enough room so focus rings are not clipped. */
}
.media-action {
  --action-ring: #64748b;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 100%;
  min-height: 44px;
  padding: 12px 16px;
  border: 1px solid #bfbfbf;
  border-radius: 8px;
  background: #ffffff;
  color: #000000;
  font-weight: 600;
  transition:
    color 180ms ease,
    background-color 180ms ease,
    box-shadow 180ms ease,
    border-color 180ms ease,
    opacity 180ms ease,
    transform 120ms ease;
}
.dark .media-action {
  background: #000000;
  color: #ffffff;
  border-color: #555555;
}
.media-action:not(:disabled):hover,
.media-action:not(:disabled):focus-visible {
  border-color: var(--action-ring);
  box-shadow: 0 0 0 3px var(--action-ring);
}
.media-action:not(:disabled):active {
  border-color: var(--action-ring);
  box-shadow: 0 0 0 2px var(--action-ring);
  transform: scale(0.985);
}
.media-action:disabled {
  opacity: 0.45;
  cursor: not-allowed;
  box-shadow: none;
}
.media-action--refresh { --action-ring: #64748b; }
.dark .media-action--refresh { --action-ring: #f1f5f9; }
.media-action--scan { --action-ring: #527ed6; }
.media-action--verify { --action-ring: #b45309; }
.media-action--cleanup { --action-ring: #aa3035; }
.media-action svg {
  width: 18px;
  height: 18px;
  color: currentColor;
  flex-shrink: 0;
  margin-right: 1px;
}
@media (prefers-reduced-motion: reduce) {
  .media-action { transition: none; }
  .media-action:not(:disabled):active { transform: none; }
}
@media (forced-colors: active) {
  .media-action:not(:disabled):focus-visible {
    outline: 2px solid Highlight;
    outline-offset: 2px;
  }
}
```

Adapt `.dark` to the real theme mechanism. Ensure visible focus under keyboard operation; do not suppress the browser outline unless its replacement is demonstrably accessible. Validate accent ring contrast in both themes, especially dark mode red. Forced-colours fallback and `box-sizing` are supplemental implementation safeguards; the previously approved colours, order and spacing remain unchanged. Do not reintroduce solid blue/amber/red fills on hover or press. The 8px gap belongs to the stack, not the inner button. The 1px margin belongs to the icon.

## Other component guidance

Use semantic status styles separate from action-ring colours; keep green for confirmed verification, amber for pending review, neutral for ambiguous and explicit warning for blocked/destructive actions. Use text/icons as well as colours. Keep progress bars compact and real; animate transitions, not fabricated completion. For inline gallery recovery, use 50% thumbnail opacity, dashed outline and an opaque Restore control. Use consistent theme-aware borders and accessible hit areas. See [UI_UX_DESIGN](UI_UX_DESIGN.md) and [HOME](profiles/HOME.md).
