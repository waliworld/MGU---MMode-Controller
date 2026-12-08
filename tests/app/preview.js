'use strict';
// Renders the built app's page in software, as the iDrive 8 screen shows it, for each state worth a look.
//   python3 kit/tools/build.py --hmi ID8 tbw_mdrive && node tests/app/preview.js [out dir]
// Also the page's check: every state draws, and only enabled buttons can be tapped.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
// PREVIEW_HMI=ID7: the iDrive 7 build (dist/tbw_mdrive), as its 1920 x 720 screen shows it
const ID7 = process.env.PREVIEW_HMI === 'ID7';
const js = path.join(__dirname, '..', '..', 'dist', ID7 ? 'tbw_mdrive' : 'tbw_mdrive8', 'source', 'javascript');
process.env.MGU_HMI = ID7 ? 'ID7' : 'ID8';
const { Recorder } = require(path.join(js, 'kit', 'record'));
const themes = require(path.join(js, 'kit', 'themes'));
const { makeScreen, W, H } = require(path.join(js, 'screen'));
const { view } = require(path.join(js, 'model'));
const { surfaceCanvas } = require('../../kit/tools/surface');

const out = process.argv[2] || path.join(__dirname, '..', '..', 'dist', 'preview');
fs.mkdirSync(out, { recursive: true });
const P = { m1: true, m2: true, off: true, errors: [] }, NONE = { m1: false, m2: false, off: false, errors: [], missing: true };
const base = { link: 'up', setup: 0, setupSource: 'state', busy: null, last: null, profile: P };
const D7 = { direct: true, link: 'up', setup: null, setupSource: null, busy: null, last: null, profile: NONE };
const STATES = ID7 ? {
    'id7-waiting': [true, D7, null, 0],
    'id7-m2-active': [true, Object.assign({}, D7, { setup: 2, setupSource: 'state' }), null, 0],
} : {
    'm1-active': [true, Object.assign({}, base, { setup: 1 }), null, 2],
    'armed': [true, base, 'm2', 2],
    'not-set-up': [true, Object.assign({}, base, { setup: 1, profile: NONE }), null, 0],
    'not-confirmed': [true, Object.assign({}, base, { last: { setup: 'm1', ok: false, text: 'sent, but the car did not report M1', at: 1 } }), null, 2],
    'no-service': [false, null, null, 0],
};
const place = ID7 ? { x: 160, y: 100, w: 1600, h: 520, scale: 1, ox: 0, oy: 0 } : { x: 0, y: 76, w: 2880, h: 764, full: true, scale: 1.4, ox: -16, oy: 31 };
for (const name of Object.keys(STATES)) {
    const [conn, st, arm, taps] = STATES[name];
    const asked = [];
    const screen = makeScreen({ theme: () => themes.theme(), ask: (k) => asked.push(k), touch: () => {} });
    if (arm) screen.armed[arm] = Date.now();
    const cv = new Recorder(W, H);
    cv.own = true; cv.extra = Math.floor(place.h / place.scale - H - place.oy / place.scale); cv.place = place;
    cv.clear(themes.theme().bg);
    screen.draw(cv, view(conn, st));
    const btn = cv.targets.filter((t) => /^btn-/.test(t.key));
    assert.strictEqual(btn.length, taps, name + ': buttons that can be tapped');
    if (arm) { btn.find((t) => t.key === 'btn-' + arm).run(); assert.deepStrictEqual(asked, [arm], 'the second press asks'); }
    else if (btn.length) { btn[0].run(); assert.deepStrictEqual(asked, [], 'the first press only arms'); }
    fs.writeFileSync(path.join(out, name + '.png'), surfaceCanvas(cv.words(), place, ID7 ? { w: 1920, h: 720 } : { w: 2880, h: 960 }, path.join(js, 'kit')).png());
    console.log('ok   ' + name);
}
// the Details tab: the page with its code, and the report's text beside the picture (tests/app/decode_qr.py reads
// the code off the picture and compares)
const details = require(path.join(js, 'details'));
const CAT = { found: details.summary({ interfaces: { 'de.bmw.infotainment.misc.MDrive': { serviceId: '0xb51f', fields: {
    controlDisplayMSystems: 's', statusMConfigurationMDrive: { getter: 24, notifier: '0x8018', setter: 41 }, statusMDriveTwo: { notifier: '0x8001' },
    dataDisplayGearbox: 's' }, methods: {} } } }) };
const REPORTS = ID7 ? {
    'id7-details': { hu: 'ID7', app: '0.3.0', os: '4.14.98', st: { version: 'app', direct: true, link: 'up', setup: 2, setupSource: 'state', messages: 3, profile: {},
        recent: [{ at: Date.UTC(2026, 11, 8, 15, 2, 11), text: '{"controlDisplayASRMode":"SIGNAL_UNBEFUELLT","controlDisplayDrivingMode":2,"controlDisplayEngineMode":"SPORT_PLUS","controlDisplayCID":"M2_AKTIV"}' }] },
        catalog: CAT, messages: [{ at: Date.UTC(2026, 11, 8, 15, 2, 11), text: '{"controlDisplayASRMode":"SIGNAL_UNBEFUELLT","controlDisplayDrivingMode":2,"controlDisplayEngineMode":"SPORT_PLUS","controlDisplayCID":"M2_AKTIV"}' }] },
} : {
    'id8-details': { hu: 'ID8', app: '0.3.0', os: '5.4.161', st: Object.assign({}, base, { version: '0.2.0', setup: 1, frames: { 8018: '0101', 8001: '0001' },
        profile: { m1: true, m2: true, off: true, untested: true, errors: [] }, last: { setup: 'm1', ok: true, text: 'M1 is on', at: 1 } }),
        catalog: CAT, events: ['2026-12-08T15:02:11.120Z 0x8018 00 -> 01', '2026-12-08T15:02:11.110Z 0x8001 0000 -> 0101'] },
};
for (const name of Object.keys(REPORTS)) {
    const r = details.report(REPORTS[name]);
    const screen = makeScreen({ theme: () => themes.theme(), ask: () => {}, touch: () => {}, refresh: () => {}, record: () => {} });
    const cv = new Recorder(W, H);
    cv.own = true; cv.extra = Math.floor(place.h / place.scale - H - place.oy / place.scale); cv.place = place;
    cv.clear(themes.theme().bg);
    screen.details(cv, { lines: r.lines, text: r.text, loading: false, recording: ID7 ? null : true });
    assert.ok(cv.targets.some((t) => t.key === 'btn-refresh'), name + ': Refresh can be tapped');
    assert.strictEqual(cv.targets.some((t) => t.key === 'btn-record'), !ID7, name + ': Record only on iDrive 8');
    fs.writeFileSync(path.join(out, name + '.png'), surfaceCanvas(cv.words(), place, ID7 ? { w: 1920, h: 720 } : { w: 2880, h: 960 }, path.join(js, 'kit')).png());
    fs.writeFileSync(path.join(out, name + '.txt'), r.text);
    console.log('ok   ' + name + ' (' + Buffer.byteLength(r.text) + ' bytes in the code)');
}
console.log('preview: all ok -> ' + out);
