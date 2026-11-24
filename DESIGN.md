---
name: "Pippali Studio"
description: "轻奢创意工作台 · light frosted creative workspace"
colors:
  background: "#f2f4f7"
  foreground: "#2b3445"
  card: "#ffffffb8"
  primary: "#456be1"
  primary-foreground: "#fff"
  secondary: "#fff"
  muted: "#e9edf3"
  muted-foreground: "#617086"
  accent: "#edf1fd"
  border: "#e0e6f0"
  input: "#c7d2e3"
  ring: "#456be1"
  success: "#35634d"
  success-muted: "#e8f1ec"
  pending: "#7d684f"
  pending-muted: "#f4ede4"
  destructive: "#ad493c"
  error-muted: "#f9ece8"
  preview-background: "#e9edf1"
  glass-edge: "#ffffffdf"
  media-edge: "#ffffffad"
  media-ink: "#30424f"
  nav-track: "#e8ecf17d"
  shape-blue: "#dce5f7"
  shape-peach: "#eee1d8"
  asset-ground: "#eeede8"
  dark-background: "#1c232e"
  dark-foreground: "#ecf0f7"
  dark-card: "#293341d9"
  dark-primary: "#a6baff"
  dark-primary-foreground: "#1a2d61"
  dark-secondary: "#36445b"
  dark-muted: "#303c50"
  dark-muted-foreground: "#b8c3d5"
  dark-accent: "#334462"
  dark-border: "#44516a"
  dark-input: "#65738d"
  dark-ring: "#a6baff"
  dark-success: "#acd4bb"
  dark-success-muted: "#2c4138"
  dark-pending: "#e4c09c"
  dark-pending-muted: "#4a3c31"
  dark-destructive: "#ffb5a5"
  dark-error-muted: "#4d322c"
  dark-preview-background: "#18212d"
  dark-glass-edge: "#6a7a973d"
  dark-nav-track: "#19233166"
  dark-shape-blue: "#2b3b5a"
  dark-shape-peach: "#423831"
  dark-asset-ground: "#303633"
typography:
  headline:
    fontFamily: "Manrope, \"PingFang SC\", -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "30px"
    fontWeight: 600
    lineHeight: 1.45
    letterSpacing: "-0.8px"
  route-title:
    fontFamily: "Manrope, \"PingFang SC\", -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "29px"
    fontWeight: 600
    lineHeight: 1.45
    letterSpacing: "-0.8px"
  title:
    fontFamily: "Manrope, \"PingFang SC\", -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "16px"
    fontWeight: 550
  body:
    fontFamily: "Manrope, \"PingFang SC\", -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "14px"
    lineHeight: 1.65
  label:
    fontFamily: "Manrope, \"PingFang SC\", -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "12px"
  metadata:
    fontFamily: "Manrope, \"PingFang SC\", -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "11px"
  wordmark:
    fontFamily: "Manrope, \"PingFang SC\", -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "27px"
    fontWeight: 650
    letterSpacing: "-1px"
rounded:
  sm: "8px"
  field: "10px"
  control: "12px"
  control-xl: "16px"
  media: "17px"
  asset-visual: "19px"
  navigation: "22px"
  surface: "28px"
  badge: "32px"
  circle: "50%"
spacing:
  step-4: "4px"
  step-8: "8px"
  step-9: "9px"
  step-10: "10px"
  step-12: "12px"
  step-14: "14px"
  step-16: "16px"
  step-18: "18px"
  step-20: "20px"
  step-22: "22px"
  step-24: "24px"
  step-28: "28px"
  step-32: "32px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.control-xl}"
    height: "40px"
    padding: "0 10px"
  button-outline:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.control-xl}"
    height: "40px"
    padding: "0 10px"
  button-secondary:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.control-xl}"
    height: "40px"
    padding: "0 10px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.foreground}"
    rounded: "{rounded.control-xl}"
    height: "40px"
    padding: "0 10px"
  button-destructive:
    backgroundColor: "color-mix(in oklab, #ad493c 10%, transparent)"
    textColor: "{colors.destructive}"
    rounded: "{rounded.control-xl}"
    height: "40px"
    padding: "0 10px"
  button-link:
    backgroundColor: "transparent"
    textColor: "{colors.primary}"
    rounded: "{rounded.control-xl}"
    height: "40px"
    padding: "0 10px"
  button-media:
    textColor: "{colors.media-ink}"
    rounded: "{rounded.circle}"
    height: "46px"
    width: "46px"
  field:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.field}"
  navigation-item:
    textColor: "{colors.foreground}"
    rounded: "{rounded.field}"
    padding: "0 10px"
  badge-pending:
    backgroundColor: "{colors.pending-muted}"
    textColor: "{colors.pending}"
    rounded: "{rounded.badge}"
    height: "20px"
    padding: "2px 8px"
  card:
    textColor: "{colors.foreground}"
    rounded: "{rounded.surface}"
---

# Design System: Pippali Studio

## Overview

**Creative North Star: "The light frosted creative desk — 轻奢创意工作台"**

A quiet creative workspace built from a light mineral canvas, translucent milky surfaces and soft layered shadows. A floating navigation bar, generous rounded cards and small blue actions give real work room to breathe. The approved soft-glass direction replaces the former editorial identity.

Media stays truthful: previews use actual user files and shot thumbnails are captured from the current video in the browser. The same material language frames production, review and delivery; light is the default and the existing dark theme remains an explicit choice.

**Key Characteristics:**

- Light canvas, subtle gradients and restrained brand blue.
- Translucent rounded surfaces with a gentle ambient shadow.
- Floating three-entry navigation with a complete six-route menu.
- Real media, adjacent review decisions and small purposeful motion.

This records the implemented soft-glass system, refreshed after the user's approval of `pippali-soft-glass.html`. Frontmatter owns primitives; the sidecar holds materials, depth, motion and component specimens. Evidence: the active theme and surface rules in `web/app/workbench.css`, `studio-shell.tsx`, `studio-home.tsx`, `studio-media.tsx`, `review-timeline.tsx`, shared Button/Card/Badge and `video/page.tsx`. Product facts belong in [PRODUCT.md](PRODUCT.md); composition belongs in [surface-brief.md](design-system/pippali-studio/surface-brief.md).

## Colors

### Primary

- **Studio blue** (`primary`, `ring`): primary creation and approval actions, links and focus. The primary button has a tiny blue gradient; the navigation stays pale.
- **On-blue white** (`primary-foreground`): primary-button text and icons.

### Secondary

- **Sage status** (`success`, `success-muted`), **sand status** (`pending`, `pending-muted`) and **clay error** (`destructive`, `error-muted`): semantic feedback with explicit words.

### Neutral

- **Mineral canvas** (`background`), **milky card** (`card`), **soft white** (`secondary`), **quiet gray** (`muted`), **pale blue selection** (`accent`): page and component layers.
- **Slate ink** (`foreground`) and **secondary ink** (`muted-foreground`): hierarchy without black-heavy contrast.
- **Fine edge** (`border`), **field edge** (`input`), **luminous glass edge** (`glass-edge`): different boundaries for structure, inputs and translucent surfaces.
- **Media surround** (`preview-background`), **media edge/ink** (`media-edge`, `media-ink`), **navigation track** (`nav-track`) and **asset ground** (`asset-ground`): local functional surfaces.
- **Blue/peach shapes** (`shape-blue`, `shape-peach`): the two quiet CSS geometric accents behind the workspace.

`dark-*` primitives correspond to explicit `.dark` overrides. Materials also switch in dark mode; media-control colors and primary-button shadows currently inherit their light values. Compatibility aliases (`base`, `panel`, `surface`, `line`, `text`, `green`) resolve to the current semantic palette. They do not define another identity. Sidecar tonal strips are synthesized preview aids, not extra application colors.

**The Quiet Accent Rule.** Use brand blue for primary actions and links; state colors retain their own meanings. Approval shares the blue action treatment.

## Typography

Use self-hosted variable Manrope (200–800, normal, `font-display: swap`) with PingFang SC, Apple system, Segoe UI and sans-serif fallbacks. The font and OFL license ship together in `web/public/fonts/`.

- **Headline:** overview heading uses the headline role; at ≤600px it becomes 27px. Route headings use the slightly smaller route-title role, also 27px on phones.
- **Title:** section headings use the title role; featured work uses 17px / 550 / 1.6 (16px at ≤800px, 15px at ≤600px). The review inspector uses 18px / 1.6, falling to 16px at ≤1050px.
- **Body:** the shell uses the body role; general Buttons use 14px / 500. Supporting prose commonly uses 12px / 1.8 or 1.9.
- **Label / metadata:** 12px and 11px respectively. Tabular figures support task dates and shot numbers. Primary navigation is 12px. The wordmark shrinks to 25px on phones.

**The Single Interface Voice Rule.** Manrope and the Chinese fallback carry headings, labels and body copy. The former italic serif accent is superseded.

## Layout

The floating header has a 1020px maximum width, 68px minimum height, 12px × 20px inner padding and 22px gaps. It sits 30px below the top of the shell, with 32px outer gutters. The page and breadcrumb cap at 1180px; desktop main padding is 32px. There is no default desktop sidebar. Main navigation has three entries; the menu button remains available at all sizes for all six routes.

The creation area is a 1.65:1 grid with a 300px minimum secondary column and 24px gap. Recent assets use three columns with 20px gaps, including the library entry. The review workspace is a 1.75:1 grid, with a 280px minimum inspector and 24px gap. The inspector is sticky at 24px; preview and shot metadata remain in normal flow. Native video is 16:9. Shot controls auto-fit from 130px and show 16:9 real frames.

- **≤1050px:** main padding becomes 28px × 24px; creation and review gaps become 18px, with narrower side columns.
- **≤800px:** creation and review stack; inspector becomes static with two-column facts. Project entries become two columns.
- **≤600px:** header wraps and the three-entry navigation fills its own row; main uses 27px × 17px padding. Assets become two columns and the library entry spans both. Projects and inspector facts stack. Shot minimum width becomes 115px. The overview preview uses a 1.4 aspect ratio with `object-fit: contain`; review remains 16:9.
- **Coarse pointers:** ordinary buttons and menu entries receive a 44px minimum baseline; task shortcut buttons are 44px squares. Small asset-open affordances remain an observed 36px exception, not the baseline for future controls.

Spacing is a predominantly 4px rhythm with optical adjustments (9, 10, 14, 18 and 22px). Reuse the actual component spacing rather than forcing every dimension onto one grid.

## Elevation & Depth

Cards and panels share a three-part shadow: tiny contact, diffuse ambient and a pale inset highlight. Their surface gradient has an 8px backdrop blur; floating navigation uses 12px. Asset hover/focus uses the lifted shadow and a 3px rise. Soft buttons use a small contact shadow and inset highlight; blue actions gain a slightly deeper shadow on hover. Exact light and dark materials and shadows live in the sidecar and the stylesheet.

**The Light Material Rule.** Use translucent surfaces, fine luminous edges and diffuse layered shadows together; keep the gradient and blur subtle.

## Shapes

Large work surfaces use the surface radius. Floating navigation is gently tighter, media and asset interiors tighter again. Fields and compact navigation tabs use the field radius. Default/large Buttons use the generated extra-large radius (16px from a 12px base); small Buttons use 10px, extra-small 10px, and icon-small 10px. Native legacy primary submits use 12px corners. Status badges use 32px corners; avatar and play control are circular. The media play button is a 46px circle. Thin white glass edges define surface silhouettes without strong rules.

A CSS-only folder object and two rotated, rounded color blocks provide the small geometric accents. They are not raster assets or a separate illustration system.

## Components

### Buttons

Primary uses the blue gradient and its shared shadow; outline uses the soft milky gradient; secondary is a quiet selected surface; ghost is transparent; destructive is a semantic tint; link underlines on hover. Media is a translucent circular play control with a subtle scale on hover. General Buttons are 40px high with 10px inline padding; large is 44px, small 36px and extra-small 28px before touch overrides. Inline icons slightly adjust edge padding. Icons are Lucide SVGs, typically 16px with light 1.65 strokes in the workspace.

Shared Buttons transition box-shadow and transform, move down 1px when active except popup triggers, and use a 3px half-opacity focus ring plus ring-colored border. Disabled suppresses interaction and halves opacity. Invalid states use destructive borders/rings. Native legacy controls retain the visible outline treatment. These states are source behavior, not an invented universal form API.

### Chips

Status Badge is 20px high, 12px / 500, with 8px inline padding. Success/pending pairs preserve readable status words. The rounded badge silhouette is shared; static badges do not acquire button behavior.

### Cards / Containers

Shared Card and panel surfaces use the glass material, luminous 1px edge and ambient shadow. Card defaults to 16px spacing, with 12px in small size; footer uses a fine top border and half-opacity muted fill. The review inspector has 24px internal spacing, 20px gaps and full-width stacked decisions. Asset cards use a 9px outer inset and 19px media corners; phone cards tighten to 7px inset, 22px outside and 16px inside.

Asset links lift on hover or focus-within over 200ms using `cubic-bezier(.2,.8,.2,1)` for movement and ease for shadow. Their open affordance fades in over 160ms; phone and touch layouts keep it visible. Reduced motion disables animations/transitions and cancels asset lift.

### Inputs / Fields

Native text inputs, selects and textareas use the canvas background, field edge, 10px corners and 14px text. Focus uses a 2px brand-colored outline at 3px offset. Video selectors have compact 6px × 8px padding and 12px text; other video inputs retain native form spacing. Keep visible labels, native selection behavior and existing disabled semantics.

### Navigation

The floating bar groups the wordmark, pale three-tab track, theme button, complete menu and local-workspace avatar. The active primary tab uses a white selected surface and soft shadow with `aria-current="page"`. Menu entries use 44px minimum heights. The left Sheet contains overview, projects/delivery, batches, video, frames and assets at every viewport. The theme persists as `pippali-theme`. A visible-on-focus skip link targets main content; Radix supplies menu/dialog focus management.

### Tasks and review media

Task rows have fine bottom dividers and separate, labeled preview/history shortcuts. Preview/history actions appear on hover or focus-within over 160ms and stay visible on phones and coarse pointers.

The video initially shows a centered glass play control and enables native controls after playback starts; pause/end restores the play overlay. Media failure has an honest unavailable state. Comparison uses a native player. Shot controls seek the actual player to known cumulative starts, expose selection with `aria-pressed`, and capture JPEG thumbnails from real video frames into a 160×90 browser canvas. Unavailable captures retain the Film icon; unknown cumulative starts disable seeking. Filenames wrap, and audio/subtitle tracks remain textual context.

Current-version approval, rework and version history remain adjacent to preview. Approval uses the shared blue large Button. Dirty parameters disable approval until a new version is made or changes are restored. Detailed production, project and ledger controls live in disclosures; this visual system does not change quotation, version or export rules.

**The Reachable Action Rule.** Task shortcuts appear on hover and keyboard focus; on phones and coarse pointers they remain visible.

## Do's and Don'ts

### Do:

- **Do** use the current semantic variables and the shared Button/Card primitives.
- **Do** preserve true media, native playback, version context and explicit status labels.
- **Do** keep task actions reachable by keyboard and visible on touch devices.
- **Do** respect reduced motion and let content wrap at narrow widths.

### Don't:

- **Don't** restore the superseded cobalt masthead, warm paper palette or vermilion approval treatment.
- **Don't** introduce heavy glass effects, showy lighting or a default desktop sidebar.
- **Don't** present concept art, fabricated thumbnails or invented records as user work.
