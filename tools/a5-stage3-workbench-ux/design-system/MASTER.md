# A5 Stage 3 SH Workbench — UX Edition Design System (`MASTER.md`)

> Derived from `ui-ux-pro-max` (`styles.csv` #1 Minimalism & Swiss Style + #50 Swiss Modernism 2.0, `colors.csv` clinical/scientific teal family calibrated for WCAG AAA, `typography.csv` #5 Minimal Swiss, `ux-guidelines.csv` #19/#28/#41/#56/#63/#78/#100/#109), `design-system` three-layer token architecture, and `modern-web-guidance` (`forms`, `accessibility`, `responsive-table`).

## 1. Visual Direction
- **Style**: Swiss Modernism 2.0 / Research-Grade Editorial Instrument
- **Contrast vs Preserved Edition (`5193`)**:
  - Preserved (`5193`): Cool Apple light gray `#F5F5F7`, rounded `16px` floating cards, Apple Blue `#007AFF`.
  - UX Edition (`5194`): Warm archival paper stone `#F7F6F2`, crisp `1px` structural gridlines with zero decorative drop shadows, precision `6px`/`8px` corners, deep laboratory ink `#141413`, and WCAG AAA single accent Laboratory Teal `#0F5E6E` (contrast ratio `7.3:1` against `#FFFFFF`).

## 2. Three-Layer Design Tokens (`public/tokens.css`)
1. **Primitive**: Stone neutral ramp (`50..900`), Ink neutral ramp, Laboratory Teal (`600/700/800/tint`), Semantic status dots (`emerald/amber/crimson`), 8px spacing scale (`4/8/12/16/24/32/40/48px`).
2. **Semantic**: `--bg-canvas`, `--bg-surface`, `--bg-inset`, `--text-primary`, `--text-secondary`, `--text-tertiary`, `--border-hairline`, `--border-strong`, `--accent-primary`, `--accent-hover`, `--accent-tint`, `--focus-ring`.
3. **Component**: `--header-height: 56px`, `--radius-panel: 8px`, `--radius-control: 6px`, `--touch-min: 44px`, `--icon-stroke: 1.5`.

## 3. Accessibility & Research Rigor Rules
- **Condition Invariance**: Identical layout geometry, color weight, and interaction cost across `ET0`, `ET2`, and `ET3`.
- **Zero Correctness Bias**: Completed math steps display neutral muted step numbers and submitted figures; no green checkmarks during task execution.
- **Native Form Semantics**: All single-choice questionnaires (`Q1`, `Q2`, `Q2-1`, `Q3`, `Q4`, `NASA-TLX`) use semantic `<fieldset>`, `<legend>`, and visually hidden native `<input type="radio">` (`.visually-hidden` via `clip-path: inset(50%)`, never `display: none`) enabling full pointer + keyboard arrow-key navigation.
- **Focus & Scroll Hygiene**: `scroll-padding-top: 76px`, high-contrast `:focus-visible` double ring, `prefers-reduced-motion: reduce` support, and focusable `role="alert" tabindex="-1"` error summary at form validation failure.
- **Anti-Spoiler Disclosure**: Two-part evaluation strictly locks Part 1 before revealing Part 2 notification content and handling disclosure.
