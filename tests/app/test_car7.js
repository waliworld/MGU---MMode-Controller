'use strict';
// iDrive 7: reading the M setup out of the car's M Setup message (apps/tbw_mdrive/car7.js), and the built iDrive 7
// app started on a stubbed head unit.   python3 kit/tools/build.py tbw_mdrive && node tests/app/test_car7.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const car7 = require('../../apps/tbw_mdrive/car7');
const { view } = require('../../apps/tbw_mdrive/model');

// the M button action, however the binding spells the enum; a bare number only in a member called ...CID
assert.deepStrictEqual(car7.panelOf({ controlDisplayEngineMode: 'SPORT', controlDisplayCID: 'M1_AKTIV' }), [1, true]);
assert.deepStrictEqual(car7.panelOf({ a: 3, whatever: { name: 'M2_NICHT_AKTIV', value: 8 } }), [2, false]);
assert.deepStrictEqual(car7.panelOf({ controlDisplayCID: 7 }), [2, true]);
assert.deepStrictEqual(car7.panelOf({ controlDisplayCID: { value: 6 } }), [1, false]);
assert.strictEqual(car7.panelOf({ controlDisplayEngineMode: 5, controlDisplayASRMode: 7 }), null, 'a 5 elsewhere is not a button');
assert.strictEqual(car7.panelOf({ controlDisplayCID: 0, controlDisplayEngineMode: 'SPORT_PLUS' }), null);
assert.strictEqual(car7.panelOf(null), null);
// "M1 not active" ends M1 only
assert.deepStrictEqual([car7.next(null, [1, true]), car7.next(1, [1, false]), car7.next(2, [1, false]), car7.next(1, [2, true]), car7.next(null, [2, false])], [1, 0, 2, 2, null]);

(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tbw7-'));
    const logs = [], log = { info: (m) => logs.push(m), warn: (m) => logs.push('W ' + m) };
    let handler = null;
    const sub = { available: false, proxy: {} };
    const car = car7.create({ watch: async (iface, inst, h) => { assert.strictEqual(iface, car7.IFACE); handler = h[car7.FIELD]; return sub; } }, log, dir);
    let changes = 0;
    car.onChange(() => changes++);
    await car.start();
    assert.strictEqual(view(true, car.status()).headline, 'Connecting to the car');
    sub.available = true;
    await new Promise((r) => setTimeout(r, 1100));
    let v = view(true, car.status());
    assert.strictEqual(v.headline, 'Waiting for the car');
    assert.ok(/iDrive 7/.test(v.notice.text) && v.buttons.every((b) => !b.enabled), 'no button can be pressed on iDrive 7');
    handler({ controlDisplayEngineMode: 'SPORT_PLUS', controlDisplayCID: 'M2_AKTIV' });
    v = view(true, car.status());
    assert.strictEqual(v.headline, 'M2 active');
    handler({ controlDisplayCID: 'M1_NICHT_AKTIV' });
    assert.strictEqual(car.status().setup, 2);
    handler({ controlDisplayCID: 'M2_NICHT_AKTIV' });
    assert.strictEqual(view(true, car.status()).headline, 'No M setup active');
    assert.ok(changes >= 4);
    // every message is kept whole, in the order the car gave its members
    const kept = fs.readFileSync(path.join(dir, 'mdrive-messages.log'), 'utf8').trim().split('\n');
    assert.strictEqual(kept.length, 3);
    assert.ok(/\{"controlDisplayEngineMode":"SPORT_PLUS","controlDisplayCID":"M2_AKTIV"\}$/.test(kept[0]));
    assert.strictEqual((await car.ask('m1')).code, 'not-set-up');
    // a unit without the interface: said so, nothing thrown
    const none = car7.create({ watch: async () => ({ error: 'no SOME/IP config for de.bmw.infotainment.misc.MDrive' }) }, log, dir);
    await none.start();
    assert.strictEqual(view(true, none.status()).headline, 'The car has no M Drive service');
    console.log('ok   car7: the M button action read, kept and shown; nothing can be sent');

    // the built iDrive 7 app on the stubbed head unit: it starts and draws its page
    const { headUnit } = require('../../kit/tools/hu-stub');
    const frames = [];
    const hu = headUnit(path.join(root, 'dist', 'tbw_mdrive'), { dataDir: dir, image: (name, cv) => frames.push([name, cv]), fresh: true });
    hu.start();
    await new Promise((r) => setTimeout(r, 300));
    await hu.loopFn();
    assert.ok(frames.length >= 1 && frames[frames.length - 1][0] === 'VIEW_GFX', 'a frame of the page: ' + frames.map((f) => f[0]));
    console.log('ok   the iDrive 7 app starts and draws its page');
    console.log('car7: all ok');
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
