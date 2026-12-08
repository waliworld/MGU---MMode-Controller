'use strict';
// The Details report (apps/tbw_mdrive/details.js): the catalog read the same way as the service reads it, the
// report's lines on iDrive 7 and 8, its size limit, and reading a catalog file.   node tests/app/test_details.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const D = require('../../apps/tbw_mdrive/details');
const svc = require('../../native/tbw-mdrive-d/mdrived');

// the app and the service read a catalog the same way (object and array lists, flags spelled either way)
const CATS = [
    { interfaces: { 'de.bmw.infotainment.misc.MDrive': { serviceId: '0xb51f', fields: { controlDisplayMSystems: 's', statusMConfigurationMDrive: { getter: 24, notifier: '0x8018', setter: 41 } }, methods: { requestSetup: {} }, events: { pulse: {} } },
        'de.bmw.infotainment.vehicle.Vehicle2': { fields: { statusCarSpeed2: 'rs' } } } },
    [{ name: 'x.Other', id: 0xb51f, attributes: [{ name: 'a', access: 'rs' }] }, { name: 'y.Z', id: 1 }],
    {},
];
CATS.forEach((c, i) => {
    const mine = D.summary(c), theirs = svc.catalogOf(c).map((x) => { const y = Object.assign({}, x); delete y.raw; delete y.major; return y; });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(mine)), JSON.parse(JSON.stringify(theirs)), 'catalog ' + i + ': the app and the service agree');
});

// iDrive 8: service status, frames, profile, catalog with the writable field first, recorded changes
const cat = { found: D.summary(CATS[0]) };
const st8 = { version: '0.2.0', link: 'up', linkDetail: '', setup: 1, setupSource: 'state', frames: { 8018: '0101', 8001: '0001' },
    profile: { m1: true, m2: true, off: true, untested: true, errors: [] }, last: { setup: 'm1', ok: true, text: 'M1 is on' }, discovery: true };
const r8 = D.report({ hu: 'ID8', app: '0.3.0', os: '5.4', st: st8, catalog: cat, events: ['2026-12-08T10:00:01.123Z 0x8018 00 -> 01'] });
assert.deepStrictEqual(r8.lines.slice(0, 8), [
    'TBWM 1', 'hu ID8 app 0.3.0 svc 0.2.0 os 5.4', 'link up', 'setup M1 state', 'prof m1,m2,off untested', 'last m1 ok M1 is on', 'fr 8001=0001 8018=0101',
    'cat de.bmw.infotainment.misc.MDrive 0xb51f w=1 m=1']);
assert.strictEqual(r8.lines[8], 'f statusMConfigurationMDrive rsw n0x8018 set0x29', 'the writable field first, with its ids');
assert.strictEqual(r8.lines[9], 'm requestSetup');
assert.ok(r8.lines.indexOf('ev 10:00:01 0x8018 00 -> 01') > 0, r8.text);
assert.strictEqual(r8.cut, 0);

// iDrive 7: no profile line, the last messages; no service on iDrive 8; a catalog that could not be read
const st7 = { version: 'app', direct: true, link: 'up', setup: 2, setupSource: 'state', messages: 4, profile: {}, recent: [{ at: Date.UTC(2026, 11, 8, 10, 0, 2), text: '{"controlDisplayCID":"M2_AKTIV"}' }] };
const r7 = D.report({ hu: 'ID7', app: '0.3.0', st: st7, catalog: { error: 'EACCES reading /etc/oap/someip/someip-interfaces.json' }, messages: st7.recent });
assert.deepStrictEqual(r7.lines, ['TBWM 1', 'hu ID7 app 0.3.0', 'link up', 'setup M2 state msgs 4', 'cat EACCES reading /etc/oap/someip/someip-interfaces.json',
    'msg 10:00:02 {"controlDisplayCID":"M2_AKTIV"}']);
assert.ok(D.report({ hu: 'ID8', app: '0.3.0', st: null, catalog: null }).lines.indexOf('link no service (not installed or not running)') > 0);

// a big catalog: cut to fit one code, and the report says how much was left out
const many = { interfaces: { 'de.bmw.infotainment.misc.MDrive': { fields: {} } } };
for (let i = 0; i < 80; i++) many.interfaces['de.bmw.infotainment.misc.MDrive'].fields['controlDisplaySomethingLong' + i] = 's';
const big = D.report({ hu: 'ID8', app: '0.3.0', st: st8, catalog: { found: D.summary(many) } });
assert.ok(Buffer.byteLength(big.text) <= D.MAX, 'fits: ' + Buffer.byteLength(big.text));
assert.ok(big.cut > 0 && /^cut \d+ more lines$/.test(big.lines[big.lines.length - 1]));

// reading the file: found, not found, missing, not JSON
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tbwd-'));
const f = (name, text) => { const p = path.join(dir, name); fs.writeFileSync(p, text); return p; };
const read = (file) => new Promise((res) => D.readCatalog(file, res));
(async () => {
    assert.strictEqual((await read(f('a.json', JSON.stringify(CATS[0])))).found[0].writable[0], 'statusMConfigurationMDrive');
    assert.ok(/no M Drive interface .*keys: interfaces/.test((await read(f('b.json', '{"interfaces":{"x.Y":{}}}'))).error));
    assert.ok(/^ENOENT/.test((await read(path.join(dir, 'none.json'))).error));
    assert.ok(/^not JSON/.test((await read(f('c.json', '{'))).error));
    console.log('ok   details: catalog read as the service reads it, the report on iDrive 7 and 8, cut to fit, the file read');
})().catch((e) => { console.error(e); process.exit(1); });
