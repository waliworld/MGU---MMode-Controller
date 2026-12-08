#!/usr/bin/env python3
"""Reads the QR code off each Details preview (dist/preview/*-details.png) with an independent decoder (zxing-cpp)
and compares it with the report's text beside it; also at half size, as a phone photo of the screen would be
smaller.   pip install zxing-cpp pillow; python3 tests/app/decode_qr.py [preview dir]"""
import glob, os, sys
import zxingcpp
from PIL import Image
d = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', '..', 'dist', 'preview')
pngs = sorted(glob.glob(os.path.join(d, '*-details.png')))
assert pngs, 'no Details previews in ' + d
for png in pngs:
    want = open(png[:-4] + '.txt', encoding='utf-8').read()
    img = Image.open(png).convert('L')
    for scale in (1, 0.5):
        im = img if scale == 1 else img.resize((int(img.width * scale), int(img.height * scale)), Image.LANCZOS)
        got = [r.text for r in zxingcpp.read_barcodes(im) if r.format == zxingcpp.BarcodeFormat.QRCode]
        assert got == [want], '%s at %s: %r' % (os.path.basename(png), scale, got[:1])
    print('ok   %s: the code reads back as the report (full and half size)' % os.path.basename(png))
