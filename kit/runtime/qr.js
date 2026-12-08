'use strict';
/**
 * qr.js - a QR code (ISO/IEC 18004) for a text: byte mode, error correction M (or L), versions 1-20.
 * By default versions 1-4 at M (up to 62 bytes: a URL to scan); opts.maxVersion lets a longer text
 * through (version 20 at M: 666 bytes; at L: 858). No dependency.
 *
 *   encode(text, { mask, level: 'M'|'L', maxVersion }) -> rows of booleans (true = dark), size 21..97,
 *   no quiet zone; the mask (0-7) is chosen by the standard's penalty rules unless given (tests).
 *   draw(cv, text, x, y, mod, opts) -> the code on a white square with its 4-module quiet zone, mod px a
 *   module, each row's dark runs one rect (works on every canvas: fillRect only). Returns the square's side.
 *   fits(text, opts) -> the version the text needs, or 0 when it does not fit.
 *   drawMatrix(cv, rows, x, y, mod) -> draw() for rows from encode().
 */

// per version 1..20 and level: the block groups [count, EC codewords per block, data codewords per block]
// (the standard's table 9, as python-qrcode 8 holds it)
const BLOCKS = {
    L: [[[1, 7, 19]], [[1, 10, 34]], [[1, 15, 55]], [[1, 20, 80]], [[1, 26, 108]], [[2, 18, 68]], [[2, 20, 78]], [[2, 24, 97]], [[2, 30, 116]],
        [[2, 18, 68], [2, 18, 69]], [[4, 20, 81]], [[2, 24, 92], [2, 24, 93]], [[4, 26, 107]], [[3, 30, 115], [1, 30, 116]], [[5, 22, 87], [1, 22, 88]],
        [[5, 24, 98], [1, 24, 99]], [[1, 28, 107], [5, 28, 108]], [[5, 30, 120], [1, 30, 121]], [[3, 28, 113], [4, 28, 114]], [[3, 28, 107], [5, 28, 108]]],
    M: [[[1, 10, 16]], [[1, 16, 28]], [[1, 26, 44]], [[2, 18, 32]], [[2, 24, 43]], [[4, 16, 27]], [[4, 18, 31]], [[2, 22, 38], [2, 22, 39]],
        [[3, 22, 36], [2, 22, 37]], [[4, 26, 43], [1, 26, 44]], [[1, 30, 50], [4, 30, 51]], [[6, 22, 36], [2, 22, 37]], [[8, 22, 37], [1, 22, 38]],
        [[4, 24, 40], [5, 24, 41]], [[5, 24, 41], [5, 24, 42]], [[7, 28, 45], [3, 28, 46]], [[10, 28, 46], [1, 28, 47]], [[9, 26, 43], [4, 26, 44]],
        [[3, 26, 44], [11, 26, 45]], [[3, 26, 41], [13, 26, 42]]],
};
// the alignment patterns' centre rows / columns per version (table E.1)
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58],
    [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90]];
const LEVEL_BITS = { L: 1, M: 0 };
const dataCap = (ver, level) => BLOCKS[level][ver - 1].reduce((a, g) => a + g[0] * g[2], 0);
const countBits = (ver) => (ver < 10 ? 8 : 16);
/** the smallest version the text fits in at the level, up to maxVersion; 0 when none */
function versionFor(len, level, maxVersion) {
    for (let v = 1; v <= Math.min(20, maxVersion || 4); v++) if (4 + countBits(v) + 8 * len <= 8 * dataCap(v, level)) return v;
    return 0;
}

function gmul(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; }
    return z;
}
// Reed-Solomon: the generator's coefficients for deg EC codewords, then a block's remainder
function rsDivisor(deg) {
    const r = new Array(deg).fill(0);
    r[deg - 1] = 1;
    let root = 1;
    for (let i = 0; i < deg; i++) {
        for (let j = 0; j < deg; j++) { r[j] = gmul(r[j], root); if (j + 1 < deg) r[j] ^= r[j + 1]; }
        root = gmul(root, 2);
    }
    return r;
}
function rsRemainder(data, div) {
    const r = div.map(() => 0);
    data.forEach((b) => {
        const f = b ^ r.shift();
        r.push(0);
        div.forEach((c, i) => { r[i] ^= gmul(c, f); });
    });
    return r;
}

const MASKS = [
    (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
    (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0,
];

// the codewords: mode 0100, 8-bit count, the bytes, terminator, pad; then EC per block, interleaved
function codewords(bytes, ver, level) {
    const groups = BLOCKS[level][ver - 1], cap = dataCap(ver, level), ne = groups[0][1];
    const bits = [];
    const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
    put(4, 4); put(bytes.length, countBits(ver));
    bytes.forEach((b) => put(b, 8));
    put(0, Math.min(4, cap * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
    for (let p = 0xec; data.length < cap; p ^= 0xec ^ 0x11) data.push(p);
    const div = rsDivisor(ne), blocks = [];
    let at = 0;
    groups.forEach(([count, , nd]) => {
        for (let b = 0; b < count; b++) { const d = data.slice(at, at + nd); at += nd; blocks.push({ d, e: rsRemainder(d, div) }); }
    });
    const out = [], longest = Math.max.apply(null, blocks.map((b) => b.d.length));
    for (let i = 0; i < longest; i++) blocks.forEach((b) => { if (i < b.d.length) out.push(b.d[i]); });
    for (let i = 0; i < ne; i++) blocks.forEach((b) => out.push(b.e[i]));
    return out;
}

function penalty(m) {
    const n = m.length;
    let p = 0, dark = 0;
    const line = (get) => {
        for (let i = 0; i < n; i++) {
            let run = 1;
            for (let j = 1; j <= n; j++) {
                if (j < n && get(i, j) === get(i, j - 1)) { run++; continue; }
                if (run >= 5) p += run - 2;
                run = 1;
            }
            for (let j = 0; j + 11 <= n; j++) {          // 1:1:3:1:1 with 4 light on a side
                const s = Array.from({ length: 11 }, (_, k) => (get(i, j + k) ? 1 : 0)).join('');
                if (s === '10111010000' || s === '00001011101') p += 40;
            }
        }
    };
    line((i, j) => m[i][j]);
    line((i, j) => m[j][i]);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        if (m[y][x]) dark++;
        if (x + 1 < n && y + 1 < n && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) p += 3;
    }
    return p + 10 * Math.floor(Math.abs(dark * 100 / (n * n) - 50) / 5);
}

function encode(text, opts) {
    const bytes = Array.from(Buffer.from(String(text), 'utf8'));
    const level = (opts && opts.level) || 'M', maxV = (opts && opts.maxVersion) || 4;
    if (!BLOCKS[level]) throw new Error('qr: level ' + level + ' not supported (M or L)');
    const ver = versionFor(bytes.length, level, maxV);
    if (!ver) {
        let most = 0;
        while (versionFor(most + 1, level, maxV)) most++;
        throw new Error('qr: text too long (' + bytes.length + ' bytes, at most ' + most + ')');
    }
    const n = 17 + 4 * ver;
    const m = [], fn = [];
    for (let y = 0; y < n; y++) { m.push(new Array(n).fill(false)); fn.push(new Array(n).fill(false)); }
    const set = (x, y, v) => { if (x >= 0 && y >= 0 && x < n && y < n) { m[y][x] = v; fn[y][x] = true; } };
    // finders with their separators, timing, alignment, the dark module; the format areas reserved
    [[3, 3], [n - 4, 3], [3, n - 4]].forEach(([cx, cy]) => {
        for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
            const d = Math.max(Math.abs(dx), Math.abs(dy));
            set(cx + dx, cy + dy, d !== 2 && d !== 4);
        }
    });
    for (let i = 8; i < n - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    const al = ALIGN[ver - 1];
    al.forEach((ay) => al.forEach((ax) => {
        if ((ax === 6 && ay === 6) || (ax === 6 && ay === n - 7) || (ax === n - 7 && ay === 6)) return;   // the finders' corners
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
    if (ver >= 7) {                                     // the version information, two 6 x 3 blocks
        let r = ver;
        for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
        const bits = (ver << 12) | r;
        for (let i = 0; i < 18; i++) {
            const v = ((bits >>> i) & 1) === 1, a = Math.floor(i / 3), b = n - 11 + (i % 3);
            set(b, a, v); set(a, b, v);
        }
    }
    const format = (mask) => {
        const d = (LEVEL_BITS[level] << 3) | mask;      // level M = 00, L = 01
        let r = d;
        for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
        const bits = ((d << 10) | r) ^ 0x5412, b = (i) => ((bits >>> i) & 1) === 1;
        for (let i = 0; i <= 5; i++) set(8, i, b(i));
        set(8, 7, b(6)); set(8, 8, b(7)); set(7, 8, b(8));
        for (let i = 9; i < 15; i++) set(14 - i, 8, b(i));
        for (let i = 0; i < 8; i++) set(n - 1 - i, 8, b(i));
        for (let i = 8; i < 15; i++) set(8, n - 15 + i, b(i));
        set(8, n - 8, true);
    };
    format(0);
    // the data, in two-column zigzags from the bottom right
    const cw = codewords(bytes, ver, level);
    let k = 0;
    for (let right = n - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let v = 0; v < n; v++) for (let j = 0; j < 2; j++) {
            const x = right - j, y = ((right + 1) & 2) === 0 ? n - 1 - v : v;
            if (!fn[y][x] && k < cw.length * 8) { m[y][x] = ((cw[k >>> 3] >>> (7 - (k & 7))) & 1) === 1; k++; }
        }
    }
    const masked = (mask) => {
        const out = m.map((row, y) => row.map((v, x) => (!fn[y][x] && MASKS[mask](x, y) ? !v : v)));
        const keep = m.map((r) => r.slice());
        m.forEach((r, y) => r.forEach((_, x) => { m[y][x] = out[y][x]; }));
        format(mask);
        const res = m.map((r) => r.slice());
        keep.forEach((r, y) => r.forEach((v, x) => { m[y][x] = v; }));
        return res;
    };
    if (opts && opts.mask != null) return masked(opts.mask);
    let best = null, bestP = Infinity;
    for (let mask = 0; mask < 8; mask++) { const c = masked(mask), p = penalty(c); if (p < bestP) { best = c; bestP = p; } }
    return best;
}

function draw(cv, text, x, y, mod, opts) {
    return drawMatrix(cv, encode(text, opts), x, y, mod);
}
/** draw() for a matrix from encode(): a page that redraws often keeps the matrix rather than encoding each frame */
function drawMatrix(cv, q, x, y, mod) {
    const side = (q.length + 8) * mod;
    cv.fillRect(x, y, side, side, '#ffffff');
    q.forEach((row, r) => {
        for (let c = 0; c < row.length;) {
            if (!row[c]) { c++; continue; }
            let e = c;
            while (e < row.length && row[e]) e++;
            cv.fillRect(x + (4 + c) * mod, y + (4 + r) * mod, (e - c) * mod, mod, '#000000');
            c = e;
        }
    });
    return side;
}

function fits(text, opts) {
    return versionFor(Buffer.byteLength(String(text), 'utf8'), (opts && opts.level) || 'M', (opts && opts.maxVersion) || 4);
}

module.exports = { encode, draw, drawMatrix, fits };
