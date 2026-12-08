'use strict';
// kit/runtime/qr.js, versions 5-20 at levels M and L, against matrices from an independent encoder (python-qrcode 8,
// byte mode, the mask given, no border: kit/tools/qr-ref.json), then the limits.   node kit/tools/test_qr_big.js
const assert = require('assert');
const { encode, fits } = require('../runtime/qr');
const ref = require('./qr-ref.json');
ref.forEach((r) => {
    const m = encode(r.text, { mask: r.mask, level: r.level, maxVersion: 20 });
    assert.strictEqual(m.length, 17 + 4 * r.version, 'v' + r.version + r.level + ': size');
    m.forEach((row, y) => assert.strictEqual(row.map((b) => (b ? '1' : '0')).join(''), r.rows[y], 'v' + r.version + r.level + ' mask ' + r.mask + ': row ' + y));
});
assert.strictEqual(fits('x'.repeat(666), { maxVersion: 20 }), 20);
assert.strictEqual(fits('x'.repeat(667), { maxVersion: 20 }), 0);
assert.strictEqual(fits('x'.repeat(858), { level: 'L', maxVersion: 20 }), 20);
assert.strictEqual(fits('x'.repeat(63)), 0, 'the default stays versions 1-4');
assert.throws(() => encode('x'.repeat(667), { maxVersion: 20 }), /at most 666/);
console.log('ok   qr: versions 5-20 at M and L match the reference (' + ref.length + ' codes), limits');
