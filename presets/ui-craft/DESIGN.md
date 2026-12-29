# Project 000 — UI Craft Standard (`Bevel · Google AI Studio · Linear` Bar)

**Preset Version:** v1.1
**Last Updated:** 2026-12-29
**Layer:** Layer 2 (On-Demand Design Standard — read before any Mission Studio or Project 000 UI pass)
**Applies To:** Mission Studio (`studio-ui/` compiled zero-runtime-dep static assets served by `lib/studio.mjs` per `P000-v2-018`, plus legacy `lib/studio-ui.mjs`) and any Project 000 web UI (framework-agnostic CSS design tokens).

> **Core Principle:** Elite UI feel comes from **surface layering, hairline precision, typographic restraint, coherent line icons, calm color discipline, and fast tactile motion** — not from heavy JS frameworks or npm bloat.

---

## 1. Layered Airy Surfaces (Never Flat White-on-White Boxes)
- **Light Mode (Day):** Pure white primary cards (`#FFFFFF`) resting on an ultra-soft cool stone canvas (`#F5F6F8`; secondary rail `#F0F2F5`). Never put white cards on a pure white canvas separated by heavy grey borders.
- **Dark Mode:** Layered matte charcoal — canvas `#111214`, sidebar `#16181B`, primary card `#1C1E22`, elevated control `#24272C`.
- **Hairlines + Micro-Shadows (Replace Heavy Solid Borders):**
  - Day hairline: `1px solid rgba(15, 23, 42, 0.07)` (interactive hover: `rgba(15, 23, 42, 0.14)`)
  - Day card shadow: `0 1px 2px rgba(15, 23, 42, 0.04), 0 6px 16px rgba(15, 23, 42, 0.04)`
  - Dark hairline: `1px solid rgba(255, 255, 255, 0.08)` (interactive hover: `rgba(255, 255, 255, 0.15)`)
  - Dark card shadow: `0 1px 2px rgba(0, 0, 0, 0.30), 0 6px 16px rgba(0, 0, 0, 0.22)`
- **Grouped Surfaces:** Group related list rows (e.g., Doctor checks, Kaizen pairings, queue items) inside **one** rounded card separated by subtle internal `1px` hairlines (`border-top: 1px solid var(--hairline)`) instead of putting every single row inside its own separate bordered box.

---

## 2. Typography & Numeric Precision
- **Font Stack:** `"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif` (mono: `"SF Mono", Menlo, ui-monospace, monospace`).
- **Clear 3-Level Hierarchy:**
  1. **Heading / Title:** Tight negative tracking (`letter-spacing: -0.02em`), semibold (`600`), crisp ink (`#0F172A` Day / `#F5F5F7` Dark).
  2. **Key Metric / Primary Status:** Bold/semibold (`600–650`), `font-variant-numeric: tabular-nums` on **every** counter, percentage, CI range, timer, duration, cost, and progress indicator so live updates never jitter horizontally.
  3. **Quiet Meta / Helper Copy:** Smaller (`12.5px`), calm muted ink (`#475569` Day / `#9CA3AF` Dark).
- **Non-Negotiable Accessibility Floor (WCAG AA):**
  - Maintain **≥ 4.5:1 contrast** for all readable text, badges, inputs, selects, and disabled controls in **both Day and Dark themes** (verified by `project000 ui-check`). Never fake disabled states with low-opacity fades (`opacity: 0.4`) that fail contrast.

---

## 3. Coherent Line Icons in Soft Tinted Tiles
- **Single SVG Family:** Inline, zero-dependency `24×24` SVGs with `fill="none"`, `stroke="currentColor"`, **`stroke-width="1.75"`**, `stroke-linecap="round"`, `stroke-linejoin="round"` (SF Symbols / Lucide clarity without icon font downloads).
- **Soft Pastel Icon Tiles:** Pair key section/KPI/feature icons (Mission Board metrics, Whitepaper card, Kaizen health, Setup) with soft tinted icon tiles (`32–40px` square, `border-radius: 10–12px`, ~`10–12%` semantic accent tint background) for instant visual scanning.

---

## 4. Calm Pill Controls & Purposeful Color
- **Soft Tinted Pills:** Use full-radius (`999px`) soft tinted pills for active tabs, period switchers, statuses, and badges — avoid heavy solid bordered rectangles on inactive pills.
- **One Primary Accent Per Screen:** Reserve **one** crisp primary accent (`#1A56DB` Day / `#F5F5F7` Dark) for the single primary action on screen.
- **Calm Semantic Tints Only:** Emerald (`#065F46` Day / `#34D399` Dark) for verified/pass, Amber (`#92400E` Day / `#FBBF24` Dark) for `Needs Your Eye`, Red (`#991B1B` Day / `#F87171` Dark) for hard failures — **never rainbow clutter**.

---

## 5. Generous Whitespace & Deliberate Desktop Layout
- **Breathing Room:** Generous card padding (`20px 22px`), airy grid gaps (`14–16px`), and comfortable section spacing (`24–28px`) so the cockpit feels calm over morning coffee.
- **Deliberate Desktop Composition:** Preserve multi-column sidebar + workspace + inspector layouts on desktop (`≥ 1100px`), cap ultrawide canvas content width cleanly (`max-width: 1120px`), and degrade gracefully down to split-screen (`600px`) and narrow (`680px`) viewports without horizontal overflow or clipped controls.

---

## 6. Tactile Micro-Motion
- **Fast, Organic Easing:** `150ms cubic-bezier(0.2, 0.8, 0.2, 1)` on tabs, toggles, drawers, modals, and hover lifts.
- **Physical Press Feedback:** `button:active:not(:disabled), a.btn:active { transform: translateY(1px); }` — crisp and immediate, zero sluggish or gimmicky bounces.
- **Reduced Motion Respect:** Always honor `@media (prefers-reduced-motion: reduce)` by disabling transforms and animations.

---

## 7. Flagship App Icon Standard (`Nano Banana` / `image-generator`)
When generating a flagship app icon, Marketplace tile, or hero brand mark for Project 000 or any onboarded repo, run **3–4 parallel single-concept `image-generator` briefs** (never 4-in-1 grids) and enforce all four rules:
1. **Single unmistakable geometric mark:** Zero text, zero letters, zero words, zero busy clutter.
2. **Luminous modern material physics:** Frosted glass or sculpted matte-3D planes, soft internal glow, and crisp specular rim lighting — Apple / Gemini / Firebase / Bevel tier, never flat clip-art.
3. **Disciplined 2–3 color palette:** Cohesive base tone plus **one** vibrant live accent (e.g., emerald GO glow).
4. **Rounded-square app icon tile with ~20% safe margin:** Centered cleanly inside an iOS/macOS squircle tile so the silhouette stays crisp from a `29px` home-screen icon up to a `1024px` hero.
*(Keep inline `24×24` SVG marks lightweight for favicons and tiny UI chrome; reserve rendered icons for app tiles, Marketplace cards, and hero slots.)*

---

## Canonical CSS Token Reference (Copy-Ready)

```css
:root, [data-theme="light"] {
  color-scheme: light;
  --bg: #F5F6F8;
  --rail: #F0F2F5;
  --surface: #FFFFFF;
  --elevated: #F1F3F6;
  --border: rgba(15, 23, 42, 0.08);
  --border-strong: rgba(15, 23, 42, 0.14);
  --hairline: rgba(15, 23, 42, 0.07);
  --text: #0F172A;
  --muted: #475569;
  --accent: #1A56DB;
  --accent-fg: #FFFFFF;
  --ok: #065F46;
  --warn: #92400E;
  --err: #991B1B;
  --soft: rgba(15, 23, 42, 0.045);
  --shadow: 0 1px 2px rgba(15, 23, 42, 0.04), 0 6px 16px rgba(15, 23, 42, 0.04);
  --ease: cubic-bezier(0.2, 0.8, 0.2, 1);
}

[data-theme="dark"] {
  color-scheme: dark;
  --bg: #111214;
  --rail: #16181B;
  --surface: #1C1E22;
  --elevated: #24272C;
  --border: rgba(255, 255, 255, 0.08);
  --border-strong: rgba(255, 255, 255, 0.15);
  --hairline: rgba(255, 255, 255, 0.07);
  --text: #F5F5F7;
  --muted: #9CA3AF;
  --accent: #F5F5F7;
  --accent-fg: #111214;
  --ok: #34D399;
  --warn: #FBBF24;
  --err: #F87171;
  --soft: rgba(255, 255, 255, 0.055);
  --shadow: 0 1px 2px rgba(0, 0, 0, 0.30), 0 6px 16px rgba(0, 0, 0, 0.22);
}
```

---

## Verification Gate (Before Any UI PR Merges)
1. **Zero new runtime dependencies** (root `package.json` stays free of runtime `dependencies` for `npx project000` users; any build-time tooling for Mission Studio `v3.0` lives isolated in `studio-ui/` per `P000-v2-018` and compiles to offline local static assets with zero external CDN or network fetches).
2. **`project000 ui-check .`** passes in real headless Chrome across Day + Dark, Desktop (`1440×900`), Intermediate (`842×800`), Narrow (`680×900`), and Split-Screen (`600×900`) — zero console errors, zero contrast failures (`≥ 4.5:1`), zero clipped buttons or overlapping badges.
3. **Full test suite green:** `node --test tests/*.test.mjs` (including live `srt`).
