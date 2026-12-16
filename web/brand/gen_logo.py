upm, adv, B = open('/tmp/bglyph.txt').read().split('\n', 2)
upm, adv = int(upm), int(adv)
V='#05070d'; C='#f2efe8'; G='#f0b90b'; R='#e5483c'

def striped_b(cx, base, S, split, uid):
    k=S/upm
    p=8*S/112; h=4.6*S/112
    rects=''.join(f'<rect x="0" y="{y:.2f}" width="120" height="{h:.2f}"/>' for y in [split+i*p for i in range(12)] if y<120)
    return (f'<clipPath id="{uid}"><path transform="translate({cx-adv*k/2:.2f} {base}) scale({k:.4f} {-k:.4f})" d="{B}"/></clipPath>'
            f'<g clip-path="url(#{uid})" fill="{V}"><rect x="0" y="0" width="120" height="{split}"/>{rects}</g>')

def g2(outline):
    return (f'<g transform="rotate(-14 60 60)"><rect x="20" y="16" width="68" height="96" rx="12" fill="none" stroke="{outline}" stroke-width="4"/></g>'
            f'<g transform="rotate(8 60 60)"><rect x="34" y="12" width="68" height="96" rx="12" fill="{G}"/>'
            f'{striped_b(64,84,66,62,"bluffB2")}<rect x="84" y="76" width="8" height="8" fill="{R}"/></g>')

def g3(outline):
    return (f'<g transform="rotate(-9 60 60)"><rect x="22" y="14" width="70" height="98" rx="13" fill="none" stroke="{outline}" stroke-width="5"/></g>'
            f'<g transform="rotate(5 60 60)"><rect x="32" y="10" width="70" height="98" rx="13" fill="{G}"/>'
            f'{striped_b(64,86,72,60,"bluffB3")}<rect x="86" y="77" width="9" height="9" fill="{R}"/></g>')

def tile(inner, rounded):
    r = ' rx="26"' if rounded else ''
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120"{r} fill="{V}"/>'
            f'<g transform="translate(60 60) scale(.86) translate(-60 -60)">{inner}</g></svg>')

open('/home/claude/bluff/web/src/app/icon.svg','w').write(tile(g3(C), True))
open('/tmp/apple.svg','w').write(tile(g3(C), False))
# React logo (G2), outline in chalk for the dark site
open('/tmp/g2inner.txt','w').write(g2('currentColor'))
