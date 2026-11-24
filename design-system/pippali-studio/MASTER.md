# Pippali Studio — current design system

The approved identity is **轻奢创意工作台 / light frosted creative desk**: light mineral canvas, subtle translucent gradients, 28px cards, diffuse layered shadows, floating top navigation and restrained brand blue. The user approved `pippali-soft-glass.html` with 「可以，就要这个吧」. This replaces the former editorial direction.

The authoritative implemented system is [root DESIGN.md](../../DESIGN.md), whose frontmatter owns primitives. The extension sidecar [.impeccable/design.json](../../.impeccable/design.json) contains materials, shadows, motion, breakpoints and standalone component specimens. Its synthesized tonal strips are preview aids, not application palette tokens. The approved composition contract is [surface-brief.md](surface-brief.md); product truth remains in [PRODUCT.md](../../PRODUCT.md).

New screens follow the active semantic variables in `web/app/workbench.css`, shared Button/Card components, a 1180px content cap and a 1020px floating navigation bar. Light is default; stored dark preference remains supported. Three primary links sit in the top bar, while its always-available menu contains all six routes. On phones navigation wraps, production/review columns stack and quick actions remain visible. Task shortcuts also reveal on keyboard focus; reduced motion removes asset lift and transitions.

## Implementation evidence

- Current theme, glass materials and responsive behavior: `web/app/workbench.css` (active block after `@theme inline`; earlier legacy styling is not the new surface authority).
- Floating shell, three primary entries, complete Sheet menu, theme and new-production dialog: `web/app/components/studio-shell.tsx`.
- Live local featured work, review queue, recent assets and archive disclosure: `web/app/components/studio-home.tsx`.
- Shared video play overlay and native controls after playback starts: `web/app/components/studio-media.tsx`.
- Actual frame seeking and browser-captured 160×90 JPEG shot thumbnails: `web/app/components/review-timeline.tsx`.
- Version preview, blue approval, rework and history: `web/app/video/page.tsx`.
- Shared variants and material: `web/app/components/ui/button.tsx`, `badge.tsx`, `card.tsx`.
- Self-hosted font and OFL license: `web/public/fonts/manrope-variable.ttf`, `OFL-manrope.txt`.

Real user media and generated shot captures supply imagery. The folder and background accents are CSS geometry; no concept imagery or new shipping raster is part of this system. The current two-asset dataset is runtime content, not a fixed layout requirement. Unavailable frames retain an icon instead of a fabricated picture. Quotation confirmation, immutable versions and human approval before export remain native product behavior.

The former cobalt masthead, warm editorial paper, serif accents, vermilion approval, 1344px page cap and square-card doctrine are superseded. Residual legacy declarations and narrow touch-target exceptions are not new design rules. Verification results and pending browser findings belong in the finish review, not in this system pointer.
