#!/usr/bin/env python3
"""Copies dd-cart-engine.js into shop-banner.html and home-finds.html (between the DDCART-ENGINE markers)."""
import pathlib, re
here = pathlib.Path(__file__).parent
engine = (here / 'dd-cart-engine.js').read_text().rstrip('\n') + '\n'
for name in ('shop-banner.html', 'home-finds.html'):
    f = here / name
    s = f.read_text()
    new, n = re.subn(r'  /\* DDCART-ENGINE-START.*?/\* DDCART-ENGINE-END \*/\n', lambda m: engine, s, flags=re.S)
    if n != 1:
        raise SystemExit(f'{name}: markers not found ({n})')
    f.write_text(new)
    print('updated', name)
