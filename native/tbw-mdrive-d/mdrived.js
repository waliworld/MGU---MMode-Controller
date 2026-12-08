'use strict';
/*
 * mdrived.js - tbw-mdrive-d: the root service behind the TBW "M Setup" app (iDrive 8, Node 8).
 * TunedByWali / TBW Performance (Built by Wali LLC). MIT.
 *
 * What it does
 *   - reads the M setup the car reports (none / M1 / M2) from the head unit's MDrive SOME/IP service
 *   - on the app's request, sends this car's activation command for M1, M2 or off, then waits for the car to report
 *     the setup and says whether it did
 *   - optional discovery mode: records every MDrive notification (what changed, when) to find a car's commands
 *
 * How it talks to the car
 *   The head unit has no CAN bus of its own to write to: the car's buses end at the gateway, and the head unit speaks
 *   SOME/IP to it over Ethernet. So a request goes out as a SOME/IP call, through `hmictl serve` (a vsomeip client;
 *   one line out, one line back, "ev" lines are notifications). hmictl is IterioDev's and is NOT part of this tool:
 *   it is used where the Overlays or Comfort tool installed it (HMICTL_PATHS).
 *
 * The activation command is per car and is NOT built in: nobody has published one, and a wrong SOME/IP call must
 * not go to a car's drive-dynamics service on a guess. It is read from PROFILE (root-owned, written over SSH):
 *   { "version": 1, "note": "G82 2023, found 2026-..", "commands": {
 *       "m1":  [ { "svc": "0xb51f", "inst": 1, "method": 0, "major": 1, "hex": "" } ],
 *       "m2":  [ ... ], "off": [ ... ] } }
 *   Each entry is a list of calls sent in order ("waitMs": a pause after one, at most 2000). Without an entry for a
 *   setup the app shows it as not set up, and nothing is sent. README.md, "Finding the command".
 *
 * The apps' control socket CTL (0666, JSON lines) only takes: status, activate (a setup the profile has), discovery
 * on / off, events. It never takes a raw call: any app on the head unit can open it.
 *
 *   node mdrived.js            the service
 *   node mdrived.js --test     the self-check (no car needed)
 *   node mdrived.js status     what the running service says (over CTL), for SSH
 *   node mdrived.js propose    a test profile for this car, from that catalog and the car's last M setup frame;
 *                              --write saves it. A profile marked "untested" is sent only while the car stands.
 *   node mdrived.js catalog    what the head unit's interface catalog says about M Drive: which fields can be
 *                              written and which methods exist. Reads a file, sends nothing. Saved to CATALOG_OUT.
 */
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');

const DATA_DIR = process.env.TBW_MDRIVE_DATA || '/var/opt/tbw-mdrive';
const PROFILE = path.join(DATA_DIR, 'profile.json');
const EVENTS = path.join(DATA_DIR, 'events.log');
const CTL = process.env.TBW_MDRIVE_CTL || '/run/tbw-mdrive/ctl.sock';
const HMICTL_PATHS = (process.env.TBW_HMICTL ? [process.env.TBW_HMICTL] : [])
    .concat(['/var/opt/iteriodev-overlays/current/hmictl', '/var/opt/iteriodev-comfort/current/hmictl']);
const CATALOG = process.env.TBW_MDRIVE_CATALOG || '/etc/oap/someip/someip-interfaces.json';
const CATALOG_OUT = path.join(DATA_DIR, 'mdrive-catalog.json');
const VERSION = '0.2.0';

// The head unit's MDrive service and what it notifies (ids as the iDrive 8 HMI uses them; seen on G8x cars):
//   0x8018 statusMConfigurationMDrive, byte 0: 0 no M setup, 1 M1, 2 M2, 3 not filled in. A state.
//   0x8001 statusMDriveTwo (older cars), byte 0: 1 = a configuration is being applied, byte 1: 1 = by the M buttons.
//          Not a state: one such frame per button action, so it toggles between "an M setup" and none.
const MDRIVE = 0xb51f;
const EV_SETUP = 0x8018, EV_LEGACY = 0x8001;
const SUB_CORE = 'sub 0xb51f 1 1 1 0x8018 0x8001';
// discovery: the rest of the service's first 48 notifications, on the same event group
const SUB_WIDE = 'sub 0xb51f 1 1 1 ' + range(0x8002, 0x8030).filter((e) => e !== EV_SETUP).map((e) => '0x' + e.toString(16)).join(' ');
// the car switched off ends an M setup: VehicleCondition 0x1531, event 0x8002, byte 5 (1, 2 parked; 3, 5 standing
// functions / residing; 10 driving)
const VCOND = 0x1531, EV_VCOND = 0x8002, SUB_VCOND = 'sub 0x1531 1 1 2 0x8002';

// the car's speed, for profiles marked "untested": Vehicle2 0xB519, notifier 0x8008 / getter 8, first two bytes
// big-endian in 1/64 km/h, ffff not filled in (as IterioDev's Comfort tool reads it)
const SUB_SPEED = 'sub 0xb519 1 1 1 0x8008', GET_SPEED = 'call 0xb519 1 8 1', SPEED_FRESH_MS = 3000, STAND_RAW = 64;
const CONFIRM_MS = 4000;        // how long the car has to report the setup after a command
const LEGACY_PULSE_MS = 1000;   // 0x8001 frames closer than this are one button action
const SETUPS = { m1: 1, m2: 2, off: 0 };
const NAMES = ['off', 'm1', 'm2'];

function range(a, b) { const r = []; for (let i = a; i <= b; i++) r.push(i); return r; }
const log = (m) => console.log(m);

/* ---------------- the profile (pure; --test) ---------------- */

const isInt = (v, lo, hi) => typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= lo && v <= hi;
function num(v) {
    if (typeof v === 'number') return v;
    if (typeof v === 'string' && /^(0x[0-9a-fA-F]{1,4}|\d{1,5})$/.test(v)) return parseInt(v, v.slice(0, 2) === '0x' ? 16 : 10);
    return NaN;
}
/** one call of a profile -> { line (for hmictl), waitMs } or throws why not */
function callOf(c) {
    if (!c || typeof c !== 'object') throw new Error('a call must be an object');
    const svc = num(c.svc), inst = num(c.inst === undefined ? 1 : c.inst), method = num(c.method), major = num(c.major === undefined ? 1 : c.major);
    if (!isInt(svc, 1, 0xfffe)) throw new Error('svc must be 0x0001-0xfffe');
    if (!isInt(inst, 1, 0xfffe)) throw new Error('inst must be 1-0xfffe');
    if (!isInt(method, 1, 0x7fff)) throw new Error('method must be 0x0001-0x7fff (a method, not an event)');
    if (!isInt(major, 0, 255)) throw new Error('major must be 0-255');
    const hex = c.hex === undefined ? '' : c.hex;
    if (typeof hex !== 'string' || !/^([0-9a-fA-F]{2}){0,64}$/.test(hex)) throw new Error('hex must be at most 64 bytes of hex');
    const waitMs = c.waitMs === undefined ? 0 : c.waitMs;
    if (!isInt(waitMs, 0, 2000)) throw new Error('waitMs must be 0-2000');
    return { line: ('call 0x' + svc.toString(16) + ' ' + inst + ' ' + method + ' ' + major + ' ' + hex.toLowerCase()).trim(), waitMs: waitMs };
}
/** profile JSON text -> { commands: { m1?, m2?, off?: [{line, waitMs}] }, note, errors: [] }. Bad entries are left out. */
function parseProfile(text) {
    const out = { commands: {}, note: '', errors: [] };
    let p;
    try { p = JSON.parse(text); } catch (e) { out.errors.push('profile.json is not JSON: ' + e.message); return out; }
    if (!p || typeof p !== 'object' || p.version !== 1) { out.errors.push('profile.json: "version": 1 expected'); return out; }
    if (typeof p.note === 'string') out.note = p.note.slice(0, 120);
    // "untested": true - commands nobody has seen work on this car: sent only while the car stands
    if (p.untested === true) out.untested = true;
    const cmds = p.commands && typeof p.commands === 'object' ? p.commands : {};
    Object.keys(SETUPS).forEach((k) => {
        if (cmds[k] === undefined) return;
        try {
            if (!Array.isArray(cmds[k]) || !cmds[k].length || cmds[k].length > 8) throw new Error('a list of 1-8 calls expected');
            out.commands[k] = cmds[k].map(callOf);
        } catch (e) { out.errors.push(k + ': ' + e.message); }
    });
    return out;
}
function loadProfile(file) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return { commands: {}, note: '', errors: [], missing: true }; }
    // the profile decides what is sent to the car: only root may be able to write it
    try {
        const st = fs.statSync(file);
        if (st.uid !== 0 && !process.env.TBW_MDRIVE_DATA) return { commands: {}, note: '', errors: ['profile.json is not owned by root: ignored'] };
        if ((st.mode & 0o022) && !process.env.TBW_MDRIVE_DATA) return { commands: {}, note: '', errors: ['profile.json is writable by others: ignored (chmod 600)'] };
    } catch (e) { /* read above */ }
    return parseProfile(text);
}

/* ---------------- the M setup the car reports (pure; --test) ---------------- */

/** a notification -> the setup now (0, 1, 2) or null: not about it. m: { state: bool (0x8018 seen), legacy: 0|1, pulseAt } */
function setupOf(m, ev, hex, now) {
    const b0 = parseInt((hex || '').slice(0, 2), 16);
    if (ev === EV_SETUP) {
        if (!(b0 >= 0 && b0 <= 2)) return null;          // 3: not filled in
        m.state = true;
        return b0;
    }
    if (ev !== EV_LEGACY || m.state) return null;        // the state wins once the car has sent it
    if (b0 !== 1 || parseInt((hex || '').slice(2, 4), 16) !== 1) return null;   // not applied by the M buttons
    if (m.pulseAt !== undefined && now - m.pulseAt < LEGACY_PULSE_MS) return null;
    m.pulseAt = now;
    m.legacy = m.legacy ? 0 : 1;
    return m.legacy;                                      // 1 = an M setup (which of the two the car doesn't say)
}
const carOff = (hex) => [1, 2, 3, 5].indexOf(parseInt((hex || '').slice(10, 12), 16)) >= 0;

/* ---------------- the service ---------------- */

function findHmictl() {
    for (let i = 0; i < HMICTL_PATHS.length; i++) {
        try { fs.accessSync(HMICTL_PATHS[i], fs.constants.X_OK); return HMICTL_PATHS[i]; } catch (e) { /* next */ }
    }
    return null;
}

function service() {
    const m = { state: false, legacy: 0 };
    const st = {
        version: VERSION, link: 'starting', linkDetail: '', setup: null, setupSource: null, setupAt: 0,
        frames: {},                  // the last payload of the M setup notifications ('8018', '8001'): `propose` builds on them
        profile: { m1: false, m2: false, off: false, note: '', errors: [], missing: true }, discovery: false, busy: null, last: null,
    };
    let profile = { commands: {}, note: '', errors: [], missing: true };
    const clients = [];
    const waiters = [];              // activations waiting for the car's report: { want, done }
    const lastHex = {};              // discovery: event -> its last payload
    const car = { speed: null, speedAt: 0 };
    /** the car stands: a speed reading under 3 s old and under 1 km/h. No fresh reading: not standing. */
    const standing = () => car.speedAt > 0 && Date.now() - car.speedAt < SPEED_FRESH_MS && car.speed < STAND_RAW;
    function speed(hex) {
        const v = parseInt((hex || '').slice(0, 4), 16);
        if (v >= 0 && v !== 0xffff) { car.speed = v; car.speedAt = Date.now(); }
    }
    const recent = [];               // discovery: the last 60 changes, for the app

    const publicState = () => JSON.stringify({ type: 'status', status: st }) + '\n';
    function push() { const s = publicState(); clients.forEach((c) => { try { c.write(s); } catch (e) { /* gone */ } }); }

    function reloadProfile() {
        profile = loadProfile(PROFILE);
        st.profile = { m1: !!profile.commands.m1, m2: !!profile.commands.m2, off: !!profile.commands.off,
            note: profile.note, errors: profile.errors, missing: !!profile.missing, untested: !!profile.untested };
        log('profile: ' + (profile.missing ? 'none (' + PROFILE + ')' : NAMES.filter((k) => profile.commands[k]).join(', ') || 'no commands')
            + (profile.errors.length ? ' - ' + profile.errors.join('; ') : ''));
    }

    /* hmictl serve: one line out, one line back, in order */
    let child = null, out = '', busy = null, busyTimer = null, hmictl = null, retry = null;
    const queue = [];
    function hmi(line) { return new Promise((res) => { queue.push({ line: line, res: res }); pump(); }); }
    function setLink(link, detail) {
        if (st.link === link && st.linkDetail === (detail || '')) return;
        st.link = link; st.linkDetail = detail || '';
        log('link: ' + link + (detail ? ' (' + detail + ')' : ''));
        push();
    }
    function start() {
        retry = null;
        hmictl = findHmictl();
        if (!hmictl) {
            setLink('no-hmictl', 'install the Overlays or Comfort tool from IterioDev/car-apps');
            retry = setTimeout(start, 30000);
            return;
        }
        subscribe();
    }
    function pump() {
        if (busy || !queue.length) return;
        if (!hmictl) { const q = queue.shift(); q.res('error no hmictl'); return pump(); }
        if (!child) {
            child = spawn(hmictl, ['serve'], { stdio: ['pipe', 'pipe', 'inherit'] });
            child.on('error', (e) => log('hmictl: ' + e.message));
            child.stdin.on('error', (e) => log('hmictl: ' + e.message));
            child.stdout.on('data', (d) => {
                out += d;
                for (let n = out.indexOf('\n'); n >= 0; n = out.indexOf('\n')) {
                    const line = out.slice(0, n);
                    out = out.slice(n + 1);
                    if (line.slice(0, 3) === 'ev ') onEvent(line); else if (/^(ok|error)\b/.test(line)) done(line);
                }
            });
            child.on('exit', (c) => {
                log('hmictl exited ' + c);
                child = null; out = '';
                if (busy) done('error hmictl exited');
                setLink('down', 'hmictl exited');
                if (!retry) retry = setTimeout(start, 3000);     // a new hmictl has no subscriptions
            });
        }
        busy = queue.shift();
        busyTimer = setTimeout(() => { if (child) child.kill(); }, 10000);
        try { child.stdin.write(busy.line + '\n'); } catch (e) { done('error ' + e.message); }
    }
    function done(line) {
        clearTimeout(busyTimer);
        const b = busy; busy = null;
        if (b) b.res(line);
        pump();
    }
    function subscribe() {
        hmi(SUB_CORE).then((r) => {
            if (/^ok\b/.test(r)) setLink('up'); else setLink('no-service', r.replace(/^error\s*/, ''));
            if (!/^ok\b/.test(r) && !retry) retry = setTimeout(start, 15000);    // the car may still be starting
            return hmi(SUB_VCOND);
        }).then(() => hmi(SUB_SPEED)).then(() => (st.discovery ? hmi(SUB_WIDE) : null)).then((r) => { if (r && !/^ok\b/.test(r)) log('discovery: ' + r); });
    }

    function setSetup(v, source) {
        if (st.setup !== v || st.setupSource !== source) log('M setup: ' + (v === null ? 'unknown' : NAMES[v]) + ' (' + source + ')');
        st.setup = v; st.setupSource = source; st.setupAt = Date.now();
        for (let i = waiters.length - 1; i >= 0; i--) {
            // an older car says only "an M setup" / none: that confirms M1 and M2 alike
            const w = waiters[i], hit = source === 'state' ? w.want === v : (w.want === 0) === (v === 0);
            if (hit) { waiters.splice(i, 1); w.done(true); }
        }
        push();
    }
    function record(ev, hex) {
        const key = ev.toString(16);
        if (lastHex[key] === hex) return;
        const line = new Date().toISOString() + ' 0x' + key + ' ' + (lastHex[key] === undefined ? '(first)' : lastHex[key]) + ' -> ' + hex;
        lastHex[key] = hex;
        recent.push(line);
        if (recent.length > 60) recent.shift();
        try {
            let size = 0;
            try { size = fs.statSync(EVENTS).size; } catch (e) { /* new */ }
            if (size > 512 * 1024) fs.renameSync(EVENTS, EVENTS + '.1');
            fs.appendFileSync(EVENTS, line + '\n');
        } catch (e) { /* the log is best effort */ }
    }
    function onEvent(line) {
        const w = line.split(' '), svc = parseInt(w[1], 16), ev = parseInt(w[2], 16), hex = w[3] || '';
        if (svc === 0xb519 && ev === 0x8008) return speed(hex);
        if (svc === MDRIVE) {
            if (st.discovery) record(ev, hex);
            if (ev === EV_SETUP || ev === EV_LEGACY) st.frames[ev.toString(16)] = hex;
            const s = setupOf(m, ev, hex, Date.now());
            if (s !== null) setSetup(s, m.state ? 'state' : 'buttons');
        } else if (svc === VCOND && ev === EV_VCOND && carOff(hex) && !m.state && m.legacy) {
            m.legacy = 0;
            setSetup(0, 'car off');
        }
    }

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    /** send the profile's calls for a setup, then wait for the car to report it */
    function activate(name) {
        const want = SETUPS[name];
        if (want === undefined) return Promise.resolve({ ok: false, code: 'bad-setup', text: 'unknown setup' });
        const calls = profile.commands[name];
        if (!calls) return Promise.resolve({ ok: false, code: 'not-set-up', text: 'no command for ' + name.toUpperCase() + ' in this car\'s profile' });
        if (st.link !== 'up') return Promise.resolve({ ok: false, code: 'no-link', text: 'no link to the car (' + st.link + ')' });
        if (st.busy) return Promise.resolve({ ok: false, code: 'busy', text: 'another request is running' });
        if (profile.untested && !standing()) {
            const r = { ok: false, code: 'moving', text: 'test command: only while the car stands' + (car.speedAt ? '' : ' (no speed reading yet)') };
            st.last = { setup: name, at: Date.now(), ok: false, code: r.code, text: r.text }; push();
            return Promise.resolve(r);
        }
        st.busy = name; push();
        let chain = Promise.resolve(null);
        calls.forEach((c) => {
            chain = chain.then((err) => (err ? err : hmi(c.line).then((r) => {
                log('activate ' + name + ': ' + c.line + ' -> ' + r);
                if (!/^ok\b/.test(r)) return r.replace(/^error\s*/, '') || 'refused';
                return c.waitMs ? sleep(c.waitMs).then(() => null) : null;
            })));
        });
        return chain.then((err) => {
            if (err) return { ok: false, code: 'refused', text: 'the car refused the command: ' + err };
            if (st.setup === want && st.setupSource === 'state') return { ok: true, confirmed: true, text: name.toUpperCase() + ' is on' };
            return new Promise((res) => {
                const w = { want: want, done: (hit) => { clearTimeout(t); res(hit); } };
                const t = setTimeout(() => { const i = waiters.indexOf(w); if (i >= 0) waiters.splice(i, 1); res(false); }, CONFIRM_MS);
                waiters.push(w);
            }).then((hit) => (hit
                ? { ok: true, confirmed: true, text: name === 'off' ? 'M setup is off' : name.toUpperCase() + ' is on' }
                : { ok: false, code: 'not-confirmed', text: 'sent, but the car did not report ' + (name === 'off' ? 'the M setup off' : name.toUpperCase()) }));
        }).then((r) => { st.busy = null; st.last = { setup: name, at: Date.now(), ok: r.ok, code: r.code || null, text: r.text }; push(); return r; });
    }

    function onRequest(c, req) {
        const reply = (o) => { try { c.write(JSON.stringify(Object.assign({ type: 'result', id: req.id === undefined ? null : req.id }, o)) + '\n'); } catch (e) { /* gone */ } };
        if (!req || typeof req !== 'object') return;
        if (req.op === 'status') c.write(publicState());
        else if (req.op === 'activate') activate(String(req.setup)).then(reply);
        else if (req.op === 'reload') { reloadProfile(); push(); reply({ ok: true }); }
        else if (req.op === 'discovery') {
            st.discovery = !!req.on;
            log('discovery ' + (st.discovery ? 'on' : 'off'));
            if (st.discovery && st.link === 'up') hmi(SUB_WIDE).then((r) => { if (!/^ok\b/.test(r)) log('discovery: ' + r); });
            push(); reply({ ok: true });
        } else if (req.op === 'events') reply({ ok: true, events: recent.slice() });
        else reply({ ok: false, code: 'bad-op', text: 'unknown request' });
    }

    try { fs.mkdirSync(DATA_DIR); } catch (e) { if (e.code !== 'EEXIST') log('data dir: ' + e.message); }
    reloadProfile();
    try { fs.watchFile(PROFILE, { interval: 5000 }, () => { reloadProfile(); push(); }); } catch (e) { /* reload by request */ }
    try { fs.unlinkSync(CTL); } catch (e) { /* none */ }
    const srv = net.createServer((c) => {
        let buf = '';
        clients.push(c);
        c.on('error', () => {});
        c.on('close', () => { const i = clients.indexOf(c); if (i >= 0) clients.splice(i, 1); });
        c.on('data', (d) => {
            buf += d;
            if (buf.length > 65536) { c.destroy(); return; }
            for (let n = buf.indexOf('\n'); n >= 0; n = buf.indexOf('\n')) {
                const line = buf.slice(0, n);
                buf = buf.slice(n + 1);
                let req = null;
                try { req = JSON.parse(line); } catch (e) { /* not ours */ }
                onRequest(c, req);
            }
        });
        c.write(publicState());
    });
    srv.listen(CTL, () => { try { fs.chmodSync(CTL, 0o666); } catch (e) { log('control socket: ' + e.message); } });
    // the speed is also asked for while a test profile is loaded: its notifier may be quiet in a standing car
    setInterval(() => {
        if (profile.untested && st.link === 'up' && !queue.length) hmi(GET_SPEED).then((r) => { if (/^ok /.test(r)) speed(r.slice(3)); });
    }, 1000);
    log('tbw-mdrive-d ' + VERSION + ', control socket ' + CTL);
    start();
    const stop = () => { try { if (child) child.kill(); } catch (e) { /* gone */ } try { fs.unlinkSync(CTL); } catch (e) { /* gone */ } process.exit(0); };
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
}

/* ---------------- the head unit's interface catalog (pure; --test) ---------------- */
/** A catalog list, keyed by name or an array of { name }: -> [[name, entry]]. */
function entries(v) {
    if (Array.isArray(v)) return v.map((e, i) => [String(e && (e.name || e.id) || i), e]);
    if (v && typeof v === 'object') return Object.keys(v).map((k) => [k, v[k]]);
    return [];
}
/** a method / event id out of a catalog value: 30, "0x1e", { id }, { methodId } ... or NaN */
function idOf(v) {
    if (v && typeof v === 'object') v = [v.id, v.methodId, v.eventId, v.method, v.event, v.value].find((x) => x !== undefined && x !== null);
    const n = typeof v === 'string' && /^0x[0-9a-fA-F]+$/.test(v) ? parseInt(v, 16) : typeof v === 'string' && /^\d+$/.test(v) ? parseInt(v, 10) : v;
    return typeof n === 'number' && isFinite(n) ? n : NaN;
}
const pick = (f, keys) => { const k = keys.find((x) => f && typeof f === 'object' && f[x] !== undefined && f[x] !== null && f[x] !== false); return k ? idOf(f[k]) : NaN; };
/** r getter, s notifier, w setter, however the catalog spells it. */
function accessOf(f) {
    if (typeof f === 'string') return f;
    if (!f || typeof f !== 'object') return '';
    if (typeof f.access === 'string') return f.access;
    if (typeof f.flags === 'string') return f.flags;
    const has = (k) => f[k] !== undefined && f[k] !== null && f[k] !== false;
    return (has('getter') || has('get') ? 'r' : '') + (has('notifier') || has('notify') || has('event') ? 's' : '') + (has('setter') || has('set') ? 'w' : '');
}
/**
 * What the catalog says about M Drive: [{ name, serviceId, fields: [{ name, access }], writable: [names],
 * methods: [names], events: [names], raw }]. An interface counts when its name says MDrive or its service is 0xB51F.
 */
function catalogOf(json) {
    const list = entries(json && (json.interfaces || json.services) || json);
    return list.filter((e) => {
        const v = e[1] || {};
        const id = num(v.serviceId !== undefined ? v.serviceId : v.service_id !== undefined ? v.service_id : v.id);
        return /m[_-]?drive/i.test(e[0]) || /m[_-]?drive/i.test(String(v.name || '')) || id === MDRIVE;
    }).map((e) => {
        const v = e[1] || {};
        const fields = entries(v.fields || v.attributes).map((f) => ({ name: f[0], access: accessOf(f[1]),
            notifier: pick(f[1], ['notifier', 'notify', 'event', 'notifierId', 'eventId']), setter: pick(f[1], ['setter', 'set', 'setterId']) }));
        return { name: e[0], major: pick(v, ['major', 'majorVersion', 'version']), serviceId: v.serviceId !== undefined ? v.serviceId : v.service_id !== undefined ? v.service_id : v.id,
            fields, writable: fields.filter((f) => /w/.test(f.access)).map((f) => f.name),
            methods: entries(v.methods).map((m) => m[0]), events: entries(v.events || v.broadcasts).map((m) => m[0]), raw: v };
    });
}
/** `node mdrived.js catalog`: print it and keep it in CATALOG_OUT. Reads only. */
function catalogCli() {
    let json;
    try { json = JSON.parse(fs.readFileSync(CATALOG, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { console.error('Cannot read ' + CATALOG + ': ' + e.message); process.exit(1); }
    const found = catalogOf(json);
    if (!found.length) { console.log('No M Drive interface in ' + CATALOG + ' (top-level keys: ' + Object.keys(json).slice(0, 12).join(', ') + ')'); process.exit(2); }
    found.forEach((i) => {
        console.log(i.name + (i.serviceId !== undefined ? '  (service ' + i.serviceId + ')' : ''));
        i.fields.forEach((f) => console.log('  field   ' + f.name + '  [' + (f.access || '?') + ']'));
        i.methods.forEach((m) => console.log('  method  ' + m));
        i.events.forEach((m) => console.log('  event   ' + m));
        console.log(i.writable.length || i.methods.length
            ? '  -> the head unit can write ' + (i.writable.join(', ') || 'no field') + ' and call ' + (i.methods.join(', ') || 'no method') + '. NOT a tested command: send this output before trying anything.'
            : '  -> nothing here can be written or called: this interface only reports.');
    });
    try { fs.writeFileSync(CATALOG_OUT, JSON.stringify(found, null, 1)); console.log('Saved: ' + CATALOG_OUT); } catch (e) { console.log('Not saved (' + e.message + '): copy the lines above.'); }
}

/**
 * A test profile out of the catalog and the car's last M setup frame, or why there is none (pure; --test).
 * Only the state field is proposed (notifier 0x8018: byte 0 = 0 none / 1 M1 / 2 M2): its setter with the frame the
 * car last sent and byte 0 changed. The older button frames (0x8001) carry the whole configuration of the setup
 * they apply, which only a recording from a car with working buttons gives: not proposed.
 * found: catalogOf(); frames: the service's status.frames -> { profile } | { why }
 */
function proposalOf(found, frames) {
    const state = (frames || {})[EV_SETUP.toString(16)];
    let field = null, iface = null;
    (found || []).forEach((i) => i.fields.forEach((f) => { if (!field && f.notifier === EV_SETUP) { field = f; iface = i; } }));
    if (!field) return { why: 'the catalog shows no M Drive field with the notifier 0x8018 (the M setup state), or its ids are spelled in a way this tool does not read: send mdrive-catalog.json' };
    if (!isInt(field.setter, 1, 0x7fff)) return { why: field.name + ' (0x8018) has no setter: the head unit is only told the M setup and cannot write it here' };
    if (!state || !/^([0-9a-f]{2})+$/i.test(state)) return { why: field.name + ' has the setter ' + field.setter + ', but the car has not sent its M setup state yet (0x8018): nothing to build the request from' };
    const major = isInt(iface.major, 0, 255) ? iface.major : 1;
    const cmd = (b) => [{ svc: '0xb51f', inst: 1, method: field.setter, major: major, hex: ('0' + b + state.slice(2)).toLowerCase() }];
    return { profile: { version: 1, untested: true, note: 'TEST: setter ' + field.setter + ' of ' + field.name + ', from the catalog',
        commands: { m1: cmd(1), m2: cmd(2), off: cmd(0) } } };
}
/** `node mdrived.js propose [--write]`: print a test profile for this car; --write saves it (never over a profile). */
function proposeCli(write) {
    let json;
    try { json = JSON.parse(fs.readFileSync(CATALOG, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { console.error('Cannot read ' + CATALOG + ': ' + e.message); process.exit(1); }
    const c = net.connect(CTL);
    let buf = '';
    c.on('error', (e) => { console.error('tbw-mdrive-d is not running: ' + e.message); process.exit(1); });
    c.on('data', (d) => {
        buf += d;
        const n = buf.indexOf('\n');
        if (n < 0) return;
        c.destroy();
        const p = proposalOf(catalogOf(json), JSON.parse(buf.slice(0, n)).status.frames);
        if (!p.profile) { console.log('No test profile: ' + p.why + '.'); process.exit(2); }
        console.log(JSON.stringify(p.profile, null, 2));
        console.log('\nNOT TESTED. It writes the M setup state back to the car\'s M Drive service. The service sends it only while the car stands.');
        if (!write) { console.log('To try it: node mdrived.js propose --write, then press M1 on the M Setup page (parked, in P, nobody near the car).'); return; }
        if (fs.existsSync(PROFILE)) { console.log(PROFILE + ' exists: not overwritten. Move it away first.'); process.exit(3); }
        fs.writeFileSync(PROFILE, JSON.stringify(p.profile, null, 2) + '\n', { mode: 0o600 });
        console.log('Saved: ' + PROFILE + '. To undo: rm ' + PROFILE);
    });
}

/* ---------------- status over SSH ---------------- */
function cli(op) {
    const c = net.connect(CTL);
    let buf = '';
    c.on('error', (e) => { console.error('tbw-mdrive-d is not running: ' + e.message); process.exit(1); });
    c.on('data', (d) => {
        buf += d;
        const n = buf.indexOf('\n');
        if (n < 0) return;
        const s = JSON.parse(buf.slice(0, n)).status;
        if (op === 'reload') c.write(JSON.stringify({ op: 'reload' }) + '\n');
        console.log(JSON.stringify(s, null, 2));
        setTimeout(() => process.exit(0), op === 'reload' ? 300 : 0);
    });
}

/* ---------------- self-check ---------------- */
function test() {
    const assert = require('assert');
    // a call line as hmictl takes it
    assert.deepStrictEqual(callOf({ svc: '0xb51f', inst: 1, method: 30, major: 1, hex: '01FF' }), { line: 'call 0xb51f 1 30 1 01ff', waitMs: 0 });
    assert.deepStrictEqual(callOf({ svc: 0xb51f, method: '0x1e', waitMs: 250 }), { line: 'call 0xb51f 1 30 1', waitMs: 250 });
    // nothing but numbers and hex can reach hmictl's line
    [{ svc: '0xb51f; rm', method: 1 }, { svc: '0xb51f', method: 0x8001 }, { svc: '0xb51f', method: 1, hex: '0g' }, { svc: '0xb51f', method: 1, hex: '012' },
        { svc: '0xb51f', method: 1, hex: '01\ncall 0x1 1 1 1' }, { svc: '0xb51f', method: 1, waitMs: 60000 }, { svc: 0, method: 1 }, { svc: '0xb51f', method: 1.5 },
        { svc: '0xb51f', method: 1, inst: '1 2' }, null, 'call'].forEach((c) => assert.throws(() => callOf(c), undefined, JSON.stringify(c)));
    // profiles: a good entry is kept beside a bad one, and says why
    const p = parseProfile(JSON.stringify({ version: 1, note: 'G82', commands: {
        m1: [{ svc: '0xb51f', method: 30, hex: '01' }], m2: [{ svc: '0xb51f', method: 0 }], off: [], track: [{ svc: '0xb51f', method: 1 }] } }));
    assert.deepStrictEqual(Object.keys(p.commands), ['m1']);
    assert.strictEqual(p.errors.length, 2);
    assert.strictEqual(p.note, 'G82');
    assert.deepStrictEqual(parseProfile('{').commands, {});
    assert.deepStrictEqual(parseProfile('{"version":2,"commands":{"m1":[{"svc":"0xb51f","method":1}]}}').commands, {});
    // the car's state: 0 none, 1 M1, 2 M2; 3 and other events are not about it
    const s = { state: false, legacy: 0 };
    assert.deepStrictEqual([setupOf(s, 0x8018, '0201', 0), setupOf(s, 0x8018, '00', 1), setupOf(s, 0x8018, '03', 2), setupOf(s, 0x8005, '01', 3), setupOf(s, 0x8018, '01', 4)],
        [2, 0, null, null, 1]);
    assert.strictEqual(setupOf(s, 0x8001, '0101', 9000), null, 'the state wins over the button frames');
    // older cars: one button frame toggles, repeats within a second and frames the car sends by itself don't
    const l = { state: false, legacy: 0 };
    assert.deepStrictEqual([setupOf(l, 0x8001, '0000', 0), setupOf(l, 0x8001, '0100', 5000), setupOf(l, 0x8001, '0101', 15000), setupOf(l, 0x8001, '0101', 15500),
        setupOf(l, 0x8001, '0101', 27000)], [null, null, 1, null, 0]);
    assert.deepStrictEqual(['00000000000502', '00000000000a02', ''].map(carOff), [true, false, false]);
    // the discovery subscription leaves out what the core one has
    assert.ok(SUB_WIDE.indexOf('0x8018') < 0 && SUB_WIDE.indexOf('0x8002') > 0 && SUB_WIDE.indexOf('0x8030') > 0);
    // the interface catalog: object or array lists, flags as a string or as getter / notifier / setter
    const cat = catalogOf({ interfaces: {
        'de.bmw.infotainment.misc.MDrive': { serviceId: '0xb51f', fields: { controlDisplayMSystems: 's', statusMDriveTwo: { getter: 1, notifier: 0x8001, setter: 30 } }, methods: { requestSetup: {} } },
        'de.bmw.infotainment.vehicle.Vehicle2': { fields: { statusCarSpeed2: 'rs' } } } });
    assert.strictEqual(cat.length, 1);
    assert.deepStrictEqual([cat[0].writable, cat[0].methods, cat[0].fields.map((f) => f.access)], [['statusMDriveTwo'], ['requestSetup'], ['s', 'rsw']]);
    const arr = catalogOf([{ name: 'x.Other', id: 0xb51f, attributes: [{ name: 'a', access: 'rs' }] }, { name: 'y.Z', id: 1 }]);
    assert.deepStrictEqual([arr.length, arr[0].writable, arr[0].fields[0].name], [1, [], 'a']);
    assert.deepStrictEqual(catalogOf({}), []);
    // a test profile: the state field's setter with the car's last frame, byte 0 changed; never without a setter or a frame
    const sp21 = catalogOf({ interfaces: { 'x.MDrive': { major: 1, fields: { statusMConfigurationMDrive: { notifier: '0x8018', getter: 24, setter: 41 }, statusMDriveTwo: { notifier: 0x8001 } } } } });
    const prop = proposalOf(sp21, { 8018: '0201' });
    assert.deepStrictEqual(prop.profile.commands.m1, [{ svc: '0xb51f', inst: 1, method: 41, major: 1, hex: '0101' }]);
    assert.deepStrictEqual([prop.profile.commands.m2[0].hex, prop.profile.commands.off[0].hex, prop.profile.untested], ['0201', '0001', true]);
    assert.strictEqual(parseProfile(JSON.stringify(prop.profile)).untested, true);
    assert.deepStrictEqual(Object.keys(parseProfile(JSON.stringify(prop.profile)).commands), ['m1', 'm2', 'off']);
    assert.ok(/not sent its M setup state/.test(proposalOf(sp21, {}).why));
    assert.ok(/no setter/.test(proposalOf(catalogOf({ interfaces: { 'x.MDrive': { fields: { s: { notifier: 0x8018 } } } } }), { 8018: '00' }).why));
    assert.ok(/no M Drive field/.test(proposalOf(cat, { 8018: '00' }).why));
    assert.strictEqual(parseProfile('{"version":1,"untested":"yes","commands":{}}').untested, undefined);
    console.log('mdrived: all ok');
}

if (require.main === module) {
    const a = process.argv[2];
    if (a === '--test') test();
    else if (a === 'status' || a === 'reload') cli(a);
    else if (a === 'catalog') catalogCli();
    else if (a === 'propose') proposeCli(process.argv[3] === '--write');
    else service();
}
module.exports = { callOf, parseProfile, setupOf, carOff, catalogOf, proposalOf, SUB_CORE, SUB_WIDE };
