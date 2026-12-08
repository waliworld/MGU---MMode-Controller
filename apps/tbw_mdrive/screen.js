'use strict';
/*
 * screen.js - the M Setup page, drawn on the kit's recorder (iDrive 8: 2080 x 520, iDrive 7: 1600 x 520) from model.js' view.
 *   makeScreen({ theme(), ask(setup), touch(), refresh(), record(on) }).draw(cv, view)     the M Setup tab
 *   .details(cv, d)     the Details tab: d = { lines, text, loading, recording (iDrive 8: true / false; iDrive 7: null) }
 * A button is pressed twice: the first press arms it for 5 s ("tap again to confirm"), the second asks.
 */
const G = require('./kit/gauges');
const qr = require('./kit/qr');
const TABS = ['M Setup', 'Details'];

const { PAGE } = require('./kit/display');

const W = PAGE.w, H = PAGE.h, WIDE = W >= 2000;
const RED = '#e1001a';

function makeScreen(env) {
    function draw(cv, v) {
        const t = env.theme();
        const bottom = G.pageBottom(cv), x0 = 60, colW = WIDE ? 760 : 560;
        const tone = v.tone === 'on' ? RED : v.tone === 'warn' ? t.warn : t.dim;
        // left: what the car reports
        cv.text('M SETUP', x0, 96, 20, t.dim, { font: 'bold', spacing: 3 });
        G.stripes(cv, t, x0, 108, 150);
        cv.text(v.headline, x0, 200, WIDE ? 68 : 54, v.tone === 'on' ? '#ffffff' : t.text, { font: 'bold', literal: true });
        cv.roundRect(x0, 222, 96, 6, 3, tone);
        wrap(cv, v.detail, x0, 268, colW, 24, t.dim, 32);
        if (v.notice) {
            const c = v.notice.tone === 'warn' ? t.warn : t.dim, y = 350;
            cv.roundRect(x0, y, colW, 104, 14, G.withAlpha(c, 0.12));
            wrap(cv, v.notice.text, x0 + 22, y + 38, colW - 44, 21, c, 28);
        } else if (v.last) {
            const c = v.last.ok ? t.text : t.warn;
            cv.text(v.last.ok ? 'LAST REQUEST' : 'LAST REQUEST FAILED', x0, 372, 16, t.dim, { font: 'bold', spacing: 2 });
            wrap(cv, v.last.text, x0, 406, colW, 22, c, 30);
        }
        // right: the three buttons
        const bx = WIDE ? 900 : 680, gap = WIDE ? 28 : 20, bw = Math.floor((W - 60 - bx - 2 * gap) / 3), by = 84, bh = Math.min(300, bottom - by - 110);
        v.buttons.forEach((b, i) => bigButton(cv, t, bx + i * (bw + gap), by, bw, bh, b));
        wrap(cv, 'Press a button twice to confirm. The car decides: this screen always shows what the car reports.', bx, by + bh + 46, W - 60 - bx, 19, t.dim, 26);
        cv.text('TunedByWali  /  TBW Performance', W - 60, bottom - 8, 16, G.withAlpha('#ffffff', 0.35), { align: 'right', literal: true, spacing: 1 });
        G.frame(cv, t, TABS, 0);
    }

    const memo = { text: null, rows: null };        // the code's matrix, encoded once per text
    // the Details tab: the report as text on the left (for a photo), the same text as a QR code on the right
    function details(cv, d) {
        const t = env.theme();
        const bottom = G.pageBottom(cv), x0 = 60, top = 70;
        const avail = bottom - top - 16, side = qrSide(d.text, avail);
        const qx = W - 60 - side.side, textW = qx - x0 - 40;
        cv.text('DETAILS FOR SUPPORT', x0, top + 20, 18, t.dim, { font: 'bold', spacing: 3 });
        cv.text('Scan the code with a phone camera (or take a photo of this page) and paste the text to Claude.', x0, top + 50, 17, t.dim, { literal: true });
        let y = top + 88;
        const size = WIDE ? 17 : 15, lh = size + 7, last = bottom - 70;
        const shown = d.lines.filter((l, i) => {
            if (y > last) return false;
            cv.text(fit(cv, l, textW, size), x0, y, size, i === 0 ? t.dim : t.text, { literal: true });
            y += lh;
            return true;
        }).length;
        if (shown < d.lines.length) cv.text('... ' + (d.lines.length - shown) + ' more lines: all of it is in the code.', x0, y, size, t.dim, { literal: true });
        // the buttons, along the bottom
        const by = bottom - 52, bh = 44;
        smallButton(cv, t, x0, by, 190, bh, d.loading ? 'READING ...' : 'REFRESH', d.loading ? null : env.refresh, 'refresh');
        if (d.recording !== null && d.recording !== undefined) {
            smallButton(cv, t, x0 + 210, by, 300, bh, d.recording ? 'RECORDING: ON' : 'RECORD M BUTTONS', () => env.record(!d.recording), 'record', d.recording);
        }
        // the code: as large as the page allows
        if (side.mod) {
            if (memo.text !== d.text) { memo.text = d.text; memo.rows = qr.encode(d.text, { maxVersion: 20, level: side.level }); }
            qr.drawMatrix(cv, memo.rows, qx, top + Math.floor((avail - side.side) / 2), side.mod);
        }
        else cv.text('Too long for a code: take a photo of the text.', qx, top + 60, 17, t.warn, { literal: true });
        G.frame(cv, t, TABS, 1);
    }
    function qrSide(text, avail) {
        for (const level of ['M', 'L']) {
            const v = qr.fits(text, { maxVersion: 20, level });
            if (v) { const n = 17 + 4 * v + 8, mod = Math.max(2, Math.floor(avail / n)); return { mod, side: n * mod, level }; }
        }
        return { mod: 0, side: 420, level: 'M' };
    }
    function fit(cv, s, w, size) {
        if (cv.textWidth(s, size, { literal: true }) <= w) return s;
        let lo = 0, hi = s.length;
        while (lo < hi) { const m = (lo + hi + 1) >> 1; if (cv.textWidth(s.slice(0, m) + '...', size, { literal: true }) <= w) lo = m; else hi = m - 1; }
        return s.slice(0, lo) + '...';
    }
    function smallButton(cv, t, x, y, w, h, label, run, key, on) {
        cv.card(x, y, w, h, 12, [[0, t.panelTop], [1, t.panelBottom]]);
        cv.strokeRoundRect(x, y, w, h, 12, 2, on ? RED : run ? G.withAlpha('#ffffff', 0.35) : G.withAlpha('#ffffff', 0.12));
        cv.text(label, x + w / 2, y + h / 2 + 7, 18, run ? '#ffffff' : t.dim, { align: 'center', font: 'bold', spacing: 1.5, literal: true });
        if (run) cv.target(x, y, w, h, () => { run(); env.touch(); }, 'btn-' + key, 12);
    }
    // one big button: the setup's name, its state under it. Armed (pressed once) it reads CONFIRM for 5 s.
    const armed = {};
    function bigButton(cv, t, x, y, w, h, b) {
        const live = armed[b.key] && Date.now() - armed[b.key] < 5000 && b.enabled;
        const edge = b.active ? RED : live ? t.warn : b.enabled ? G.withAlpha('#ffffff', 0.35) : G.withAlpha('#ffffff', 0.12);
        cv.card(x, y, w, h, 26, b.active ? [[0, '#3a0008'], [1, '#16070a']] : [[0, t.panelTop], [1, t.panelBottom]]);
        cv.strokeRoundRect(x, y, w, h, 26, b.active || live ? 4 : 2, edge);
        cv.text(b.label.toUpperCase(), x + w / 2, y + h * 0.5, Math.min(WIDE ? 110 : 84, h * 0.36), b.enabled || b.active ? '#ffffff' : G.withAlpha('#ffffff', 0.3), { align: 'center', font: 'bold', literal: true });
        const sub = live ? 'TAP AGAIN TO CONFIRM' : b.active ? 'ACTIVE' : b.enabled ? (b.key === 'off' ? 'BACK TO NORMAL' : 'ACTIVATE') : String(b.why || '').toUpperCase();
        cv.text(sub, x + w / 2, y + h * 0.5 + 60, 19, live ? t.warn : b.active ? RED : t.dim, { align: 'center', font: 'bold', spacing: 2, literal: true });
        if (!b.enabled) return;
        cv.target(x, y, w, h, () => {
            if (live) { delete armed[b.key]; env.ask(b.key); } else {
                Object.keys(armed).forEach((k) => delete armed[k]);
                armed[b.key] = Date.now();
                setTimeout(env.touch, 5050);
            }
            env.touch();
        }, 'btn-' + b.key, 26);
    }
    function wrap(cv, text, x, y, w, size, c, lh) {
        const words = String(text || '').split(' ');
        let line = '';
        words.forEach((wd) => {
            const next = line ? line + ' ' + wd : wd;
            if (line && cv.textWidth(next, size, { literal: true }) > w) { cv.text(line, x, y, size, c, { literal: true }); y += lh; line = wd; } else line = next;
        });
        if (line) cv.text(line, x, y, size, c, { literal: true });
    }
    return { draw: draw, details: details, armed: armed };
}

module.exports = { makeScreen, W, H, TABS };
