"""Validate optimized EPUBs and compare them with a reference (e.g. optimize.py output).

usage: python3 -I test/validate.py <out.epub> [reference.epub]
Checks: mimetype first + stored, zip CRCs, every XHTML/OPF/NCX parses, no fonts or
font-family left, images within 480x800 (or 800x480), grayscale, no progressive JPEGs,
manifest hrefs all present. With a reference: same file list, same text files, and per-image
size + mean pixel difference.
"""
import io, re, sys, zipfile, posixpath
from lxml import etree
from PIL import Image, ImageChops, ImageStat

def check(path):
    z = zipfile.ZipFile(path)
    errs = []
    first = z.infolist()[0]
    if first.filename != 'mimetype' or first.compress_type != zipfile.ZIP_STORED:
        errs.append('mimetype not first/stored')
    if z.testzip() is not None:
        errs.append('bad CRC')
    names = set(z.namelist())
    for n in names:
        low = n.lower()
        data = z.read(n)
        if low.endswith(('.htm', '.html', '.xhtml', '.opf', '.ncx')):
            try:
                etree.fromstring(data)
            except Exception as e:
                errs.append(f'parse {n}: {e}')
        if low.endswith(('.ttf', '.otf', '.woff', '.woff2', '.eot')):
            errs.append(f'font left {n}')
        if low.endswith(('.css', '.htm', '.html', '.xhtml')) and re.search(rb'font-family|@font-face|<(tt|code|kbd|samp)[ >]', data):
            errs.append(f'font/mono markup left {n}')
        if low.endswith(('.jpg', '.jpeg', '.png')):
            im = Image.open(io.BytesIO(data))
            w, h = im.size
            if not ((w <= 480 and h <= 800) or (w <= 800 and h <= 480)):
                errs.append(f'too big {n} {im.size}')
            if im.info.get('progressive'):
                errs.append(f'progressive {n}')
            if im.mode not in ('L', '1', 'P', 'LA') and ImageStat.Stat(im.convert('RGB')).stddev and len(set(ImageStat.Stat(im.convert('RGB')).mean)) > 1:
                rgb = im.convert('RGB')
                r, g, b = rgb.split()
                if max(ImageChops.difference(r, g).getextrema()[1], ImageChops.difference(g, b).getextrema()[1]) > 8:
                    errs.append(f'not grayscale {n}')
    opf = next(n for n in names if n.endswith('.opf'))
    root = etree.fromstring(z.read(opf))
    for item in root.iter('{http://www.idpf.org/2007/opf}item'):
        href = posixpath.normpath(posixpath.join(posixpath.dirname(opf), item.get('href')))
        from urllib.parse import unquote
        if unquote(href) not in names:
            errs.append(f'manifest href missing {href}')
    return z, errs

def compare(z, ref):
    r = zipfile.ZipFile(ref)
    a, b = set(z.namelist()), set(r.namelist())
    out = []
    if a != b:
        out.append(f'file list differs: only-js={sorted(a - b)[:5]} only-ref={sorted(b - a)[:5]}')
    text_diff = [n for n in a & b if n.lower().endswith(('.css', '.htm', '.html', '.xhtml', '.opf', '.ncx')) and z.read(n) != r.read(n)]
    out.append(f'text files differing from reference: {len(text_diff)} {text_diff[:3]}')
    for n in sorted(a & b):
        if not n.lower().endswith(('.jpg', '.jpeg', '.png')):
            continue
        x, y = Image.open(io.BytesIO(z.read(n))), Image.open(io.BytesIO(r.read(n)))
        note = ''
        if x.size == y.size:
            d = ImageStat.Stat(ImageChops.difference(x.convert('L'), y.convert('L'))).mean[0]
            note = f'meandiff={d:.1f}'
        out.append(f'  {n[-42:]:42} js {x.size} {len(z.read(n)) / 1e3:7.1f}KB  ref {y.size} {len(r.read(n)) / 1e3:7.1f}KB  {note}')
    return out

z, errs = check(sys.argv[1])
print('OK' if not errs else 'ERRORS:\n  ' + '\n  '.join(errs))
if len(sys.argv) > 2:
    print('\n'.join(compare(z, sys.argv[2])))
