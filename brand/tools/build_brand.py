#!/usr/bin/env python3
"""Builds the QSHIFT brand kit SVGs from the chosen symbol geometry.

Symbol: Higgsfield concept 4 ("displaced ring"), geometry kept as generated.
Wordmark: outlines of Inter Display SemiBold (SIL Open Font License 1.1), converted
to paths here so that no font file is shipped or needed to render the logo.

Maintainer tool. Needs matplotlib and a local copy of Inter. Run:
    python3 brand/tools/build_brand.py /path/to/InterDisplay-SemiBold.otf
"""
import sys
from pathlib import Path
from matplotlib import ft2font
from matplotlib.font_manager import FontProperties
from matplotlib.textpath import TextPath

FONT = sys.argv[1] if len(sys.argv) > 1 else "/usr/share/fonts/opentype/inter/InterDisplay-SemiBold.otf"
OUT = Path(__file__).resolve().parents[1]

VIOLET, VIOLET_ON_DARK, MINT, MINT_ON_LIGHT = "#6C4DF6", "#9B87FF", "#25D9A8", "#25D9A8"
INK, PAPER = "#15122E", "#F6F5FA"

# Symbol paths in a 784-unit box (the generated mark translated by -112,-112).
RING = "M704 352A352 352 0 1 0 352 704L352 584A232 232 0 1 1 584 352Z"
TAIL = "M784 432A352 352 0 0 1 432 784L432 664A232 232 0 0 0 664 432Z"
S = 784


def glyph_paths(text, size, tracking):
    """Returns (path d, width, cap height) for outlined text, y down, origin top-left of caps."""
    prop = FontProperties(fname=FONT)
    face = ft2font.FT2Font(FONT)
    face.set_size(size, 72)
    cap = TextPath((0, 0), "H", size=size, prop=prop).get_extents().height
    x, d = 0.0, []
    for i, ch in enumerate(text):
        if ch.isspace():
            verts, codes = [], []
        else:
            tp = TextPath((0, 0), ch, size=size, prop=prop)
            verts, codes = tp.vertices, tp.codes
        j = 0
        while j < len(codes):
            c = codes[j]
            px = lambda k: f"{verts[k][0] + x:.2f} {cap - verts[k][1]:.2f}"
            if c == 1:
                d.append(f"M{px(j)}"); j += 1
            elif c == 2:
                d.append(f"L{px(j)}"); j += 1
            elif c == 3:
                d.append(f"Q{px(j)} {px(j + 1)}"); j += 2
            elif c == 4:
                d.append(f"C{px(j)} {px(j + 1)} {px(j + 2)}"); j += 3
            elif c == 79:
                d.append("Z"); j += 1
            else:
                j += 1
        glyph = face.load_char(ord(ch), flags=ft2font.LoadFlags.NO_HINTING if hasattr(ft2font, "LoadFlags") else ft2font.LOAD_NO_HINTING)
        x += glyph.horiAdvance / 64.0 + (tracking if i < len(text) - 1 else 0)
    return "".join(d), x, cap


def svg(w, h, body, title):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:g} {h:g}" width="{w:g}" height="{h:g}" role="img" aria-labelledby="t">'
            f'<title id="t">{title}</title>{body}</svg>\n')


def symbol(ring, tail, x=0, y=0, scale=1.0):
    return (f'<g transform="translate({x:g} {y:g}) scale({scale:g})">'
            f'<path fill="{ring}" d="{RING}"/><path fill="{tail}" d="{TAIL}"/></g>')


def write(name, content):
    (OUT / name).write_text(content)
    print("wrote", name)


# --- standalone symbol (with clear space of one ring-thickness = 120 units) ---
PAD = 120
box = S + 2 * PAD
write("qshift-symbol.svg", svg(box, box, symbol(VIOLET, MINT, PAD, PAD), "QSHIFT symbol"))
write("qshift-symbol-on-dark.svg", svg(box, box, symbol(VIOLET_ON_DARK, MINT, PAD, PAD), "QSHIFT symbol for dark backgrounds"))
write("qshift-symbol-mono-ink.svg", svg(box, box, symbol(INK, INK, PAD, PAD), "QSHIFT symbol, one colour, dark"))
write("qshift-symbol-mono-white.svg", svg(box, box, symbol("#FFFFFF", "#FFFFFF", PAD, PAD), "QSHIFT symbol, one colour, white"))

# --- lockups: symbol + wordmark ---
word, word_w, cap = glyph_paths("QSHIFT", 560, 26)
GAP = 190
lock_h = box
word_y = (lock_h - cap) / 2
lock_w = PAD + S + GAP + word_w + PAD
def lockup(ring, tail, ink, bg=None):
    body = (f'<rect width="{lock_w:g}" height="{lock_h:g}" fill="{bg}"/>' if bg else "") + symbol(ring, tail, PAD, PAD) + \
        f'<path fill="{ink}" transform="translate({PAD + S + GAP:g} {word_y:g})" d="{word}"/>'
    return svg(lock_w, lock_h, body, "QSHIFT")
write("qshift-lockup.svg", lockup(VIOLET, MINT, INK))
write("qshift-lockup-on-dark.svg", lockup(VIOLET_ON_DARK, MINT, "#FFFFFF"))
write("qshift-lockup-mono-ink.svg", lockup(INK, INK, INK))
write("qshift-lockup-mono-white.svg", lockup("#FFFFFF", "#FFFFFF", "#FFFFFF"))
write("qshift-wordmark.svg", svg(word_w, cap, f'<path fill="{INK}" d="{word}"/>', "QSHIFT wordmark"))

# --- app icon / avatar: ink tile, on-dark symbol ---
T = 1024
icon_scale = 0.62
off = (T - S * icon_scale) / 2
tile = lambda r: f'<rect width="{T}" height="{T}" rx="{r}" fill="{INK}"/>' + symbol(VIOLET_ON_DARK, MINT, off, off, icon_scale)
write("qshift-app-icon.svg", svg(T, T, tile(228), "QSHIFT app icon"))
write("qshift-avatar.svg", svg(T, T, tile(0), "QSHIFT avatar"))

# --- favicon: follows the browser colour scheme ---
fav = (f'<style>.r{{fill:{VIOLET}}}.t{{fill:#12A47E}}@media (prefers-color-scheme:dark){{.r{{fill:{VIOLET_ON_DARK}}}.t{{fill:{MINT}}}}}</style>'
       f'<path class="r" d="{RING}"/><path class="t" d="{TAIL}"/>')
write("favicon.svg", f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {S} {S}">{fav}</svg>\n')

# --- banners ---
def banner(w, h, tagline_size, name):
    scale = (h * 0.34) / S
    sym_w = S * scale
    wscale = (h * 0.34 * 0.52) / cap
    total = sym_w + GAP * scale + word_w * wscale
    x0 = (w - total) / 2
    y0 = h * 0.30
    tag, tag_w, tag_cap = glyph_paths("Evidence for Solana’s post-quantum transition", tagline_size, 0)
    note, note_w, note_cap = glyph_paths("Independent. Read-only. Open core.", tagline_size * 0.62, 0)
    body = (f'<rect width="{w}" height="{h}" fill="{INK}"/>'
            f'<g opacity="0.07" transform="translate({w - h * 0.95:g} {h * 0.12:g}) scale({h * 1.25 / S:g})"><path fill="#FFFFFF" d="{RING}"/><path fill="#FFFFFF" d="{TAIL}"/></g>'
            + symbol(VIOLET_ON_DARK, MINT, x0, y0, scale) +
            f'<path fill="#FFFFFF" transform="translate({x0 + sym_w + GAP * scale:g} {y0 + (sym_w - cap * wscale) / 2:g}) scale({wscale:g})" d="{word}"/>'
            f'<path fill="#D9D5F2" transform="translate({(w - tag_w) / 2:g} {h * 0.735:g})" d="{tag}"/>'
            f'<path fill="{MINT}" transform="translate({(w - note_w) / 2:g} {h * 0.735 + tag_cap * 2.1:g})" d="{note}"/>')
    write(name, svg(w, h, body, "QSHIFT — evidence for Solana's post-quantum transition"))
banner(1500, 500, 34, "qshift-banner.svg")
banner(1280, 640, 40, "qshift-social-preview.svg")
