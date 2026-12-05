# QSHIFT brand kit

<p>
  <img src="qshift-lockup.svg" alt="QSHIFT primary lockup" height="72">
</p>

**Name.** QSHIFT, always uppercase in the wordmark and in prose. Lowercase `qshift` only in package names, commands and URLs.

**Idea.** A ring whose tail is a displaced piece of itself: a Q caught in the middle of a shift. One segment has moved; the rest holds its shape. That is the product — showing exactly which part of an asset's control changes in the transition, and which does not.

## Provenance

Four vector concepts were generated with **Higgsfield** (GPT Image 2.6, native SVG output) on 5 December 2026 and are kept unmodified in [`concepts/`](concepts/):

| Concept | File | Verdict |
| --- | --- | --- |
| 1. Q with a shifting aperture | `higgsfield-concept-1-aperture-q.svg` | Reads as a magnifier at small sizes |
| 2. Curve transitioning into a geometric path | `higgsfield-concept-2-curve-to-path.svg` | Too thin and busy below 32 px |
| 3. Negative-space monogram | `higgsfield-concept-3-negative-space-monogram.svg` | Reads as a search icon |
| **4. Displaced ring** | `higgsfield-concept-4-displaced-ring.svg` | **Chosen.** Clearest silhouette, legible at 16 px, works in one colour |

The chosen mark's geometry is used exactly as generated (two paths: ring and tail). The wordmark is set in **Inter Display SemiBold** and converted to outlines by [`tools/build_brand.py`](tools/build_brand.py), so no font file is shipped and none is needed to render the logo. Inter is licensed under the SIL Open Font License 1.1.

## Files

| Use | File |
| --- | --- |
| Primary lockup, light backgrounds | `qshift-lockup.svg` |
| Primary lockup, dark backgrounds | `qshift-lockup-on-dark.svg` |
| One-colour lockups | `qshift-lockup-mono-ink.svg`, `qshift-lockup-mono-white.svg` |
| Symbol | `qshift-symbol.svg`, `qshift-symbol-on-dark.svg` |
| One-colour symbol | `qshift-symbol-mono-ink.svg`, `qshift-symbol-mono-white.svg` |
| Wordmark alone | `qshift-wordmark.svg` |
| Favicon (follows the browser colour scheme) | `favicon.svg`, `exports/favicon-16.png`, `exports/favicon-32.png` |
| App icon | `qshift-app-icon.svg`, `exports/qshift-app-icon-180.png`, `exports/qshift-app-icon-1024.png` |
| Social avatar | `qshift-avatar.svg`, `exports/qshift-avatar-400.png` |
| Banner 1500×500 | `qshift-banner.svg`, `exports/qshift-banner-1500x500.png` |
| Social preview 1280×640 | `qshift-social-preview.svg`, `exports/qshift-social-preview-1280x640.png` |

All SVGs are plain paths and can be edited in any vector tool.

## Colour

| Name | Hex | Use |
| --- | --- | --- |
| Violet | `#6C4DF6` | Ring on light backgrounds; brand accent |
| Violet on dark | `#9B87FF` | Ring on dark backgrounds |
| Mint | `#25D9A8` | The displaced tail. Sparingly elsewhere |
| Ink | `#15122E` | Text, dark backgrounds, one-colour mark |
| Paper | `#F6F5FA` | Light backgrounds |

Contrast (WCAG 2.x ratio against the background it is specified for):

| Pair | Ratio | Suitable for |
| --- | --- | --- |
| Ink on Paper | 16.7 : 1 | All text |
| White on Ink | 18.1 : 1 | All text |
| Violet `#6C4DF6` on white | 5.2 : 1 | Text and graphics |
| Violet on dark `#9B87FF` on Ink | 6.3 : 1 | Text and graphics |
| Mint `#25D9A8` on Ink | 10.0 : 1 | Text and graphics |
| Mint `#25D9A8` on white | 1.8 : 1 | **Graphics in the logo only — never text.** Use `#09654C` (7.1 : 1 on white) for mint-coloured text on light backgrounds |

In the interface, mint is reserved for a state that does not exist yet (verified post-quantum authorization). Do not use it to decorate things that are merely fine.

## Clear space and minimum size

- **Clear space:** one ring-thickness (the width of the ring's stroke) on every side of the symbol or lockup. The symbol files already include it.
- **Minimum size:** symbol 16 px; lockup 80 px wide. Below 24 px use the symbol alone.
- The tail always sits at the lower right. Do not rotate or mirror the mark.

## Typography

- **Wordmark:** outlined; do not re-type it.
- **Interface and documents:** Inter if installed, otherwise the system sans-serif (`system-ui`). Addresses and hashes in the system monospace.
- Sentence case everywhere. No all-caps labels.

## Usage

Do:

- Use the on-dark files on dark backgrounds rather than recolouring.
- Use a one-colour version when colour is unavailable.

Do not:

- Combine the mark with Solana's logo, colours or name in a way that suggests affiliation. QSHIFT is independent.
- Add shields, padlocks, atoms or "quantum-safe" wording to the mark. QSHIFT certifies nothing.
- Place the mark in a badge that implies a guarantee about a token or project.
- Stretch, outline, add gradients or shadows, or change the two colours' roles.

Every public page and listing carries: *"QSHIFT is independent and is not affiliated with or endorsed by the Solana Foundation."*

## Name and trademark

**Clearance has not been done and is not guaranteed.** A quick web search on 5 December 2026 found no product named exactly QSHIFT in this field, but found similarly named companies in adjacent areas, including a technology consultancy named QuShift Solutions and an IT services firm named Qinshift. A ring-with-offset-segment mark is a common geometric idea and may resemble existing marks. Have a trademark professional search the relevant classes before public launch.

## Rebuilding

```bash
python3 brand/tools/build_brand.py /path/to/InterDisplay-SemiBold.otf
rsvg-convert -w 1500 brand/qshift-banner.svg -o brand/exports/qshift-banner-1500x500.png
```
