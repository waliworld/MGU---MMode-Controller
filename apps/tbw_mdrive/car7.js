'use strict';
/*
 * car7.js - the car side on iDrive 7, where the service (tbw-mdrive-d, which speaks through an iDrive 8 program)
 * cannot run: the app reads the M setup itself, through BMW's app framework (the kit's signals).
 *
 *   create(signals, log, dataDir) -> { status(), onChange(fn), ask(setup) -> Promise<result> }
 * status() has the shape of the service's status, so model.js and screen.js are the same on both head units.
 *
 * What is read (docs/MGU-STYLES-M-BUTTON-NOTES.md): de.bmw.infotainment.misc.MDrive, field controlDisplayMSystems,
 * notify only: the car sends it when an M setup changes, never on request. A member of it names the M button
 * action: M1_AKTIV / M1_NICHT_AKTIV / M2_AKTIV / M2_NICHT_AKTIV (wire numbers 5..8, from a G82's frames; the
 * member's name is not confirmed, a G80 M3 showed one called CID). So: a value by its NAME counts in any member, a
 * bare number 5..8 only in a member whose name ends in CID. Not seen on a car by us: every message is logged whole
 * (the app's log and <dataDir>/mdrive-messages.log) so the first car settles it.
 *
 * Sending: not possible yet. It needs a setter or a method in this unit's interface catalog (the PC tool's
 * "Scan car"), then "w" for it in app.json and SEND below.
 */
const fs = require('fs');
const path = require('path');

const IFACE = 'de.bmw.infotainment.misc.MDrive', FIELD = 'controlDisplayMSystems';
const PANEL = { 5: [1, true], 6: [1, false], 7: [2, true], 8: [2, false] };     // wire number -> [setup, on]
/** ask the car for a setup (0, 1, 2) once a car's catalog shows how: async (signals, proxy, setup) => ... */
const SEND = null;

/** an enum as the binding hands it over (its name, its number, or { name, value }) -> [name or '', number or null] */
function enumOf(v) {
    if (v && typeof v === 'object') return [typeof v.name === 'string' ? v.name : '', typeof v.value === 'number' ? v.value : null];
    return [typeof v === 'string' ? v : '', typeof v === 'number' ? v : null];
}
/** one M Setup message -> [setup 1|2, on] for the M button action it names, or null: not about the buttons */
function panelOf(msg) {
    let hit = null;
    const walk = (o, depth) => {
        if (!o || typeof o !== 'object' || depth > 3) return;
        Object.keys(o).forEach((k) => {
            const e = enumOf(o[k]), m = /^M([12])_(NICHT_)?AKTIV$/.exec(e[0]);
            if (m) hit = [Number(m[1]), !m[2]];
            else if (!hit && !e[0] && /CID$/i.test(k) && PANEL[e[1]]) hit = PANEL[e[1]];
            else if (o[k] && typeof o[k] === 'object' && typeof o[k].name !== 'string') walk(o[k], depth + 1);
        });
    };
    walk(msg, 0);
    return hit;
}
/** the setup after a button action: "M1 not active" ends M1 only (with M2 on it changes nothing) */
function next(setup, p) {
    if (p[1]) return p[0];
    return setup === p[0] ? 0 : setup;
}

function create(signals, log, dataDir) {
    const st = { version: 'app', direct: true, link: 'starting', linkDetail: '', setup: null, setupSource: null, setupAt: 0,
        profile: { m1: false, m2: false, off: false, note: '', errors: [], missing: true }, busy: null, last: null, messages: 0,
        recent: [] };       // the last messages, newest first: { at, text } (the Details page)
    const listeners = [];
    const changed = () => listeners.forEach((fn) => { try { fn(); } catch (e) { log.warn('listener: ' + e); } });
    let sub = null;
    function keep(text) {
        if (!dataDir) return;
        try {
            const f = path.join(dataDir, 'mdrive-messages.log');
            let size = 0;
            try { size = fs.statSync(f).size; } catch (e) { /* new */ }
            if (size > 256 * 1024) fs.renameSync(f, f + '.1');
            fs.appendFileSync(f, new Date().toISOString() + ' ' + text + '\n');
        } catch (e) { /* best effort */ }
    }
    function onMessage(msg) {
        let text;
        try { text = JSON.stringify(msg); } catch (e) { text = String(msg); }
        st.messages++;
        st.recent.unshift({ at: Date.now(), text: text });
        st.recent.length = Math.min(st.recent.length, 5);
        log.info('M Setup message: ' + text);
        keep(text);
        const p = panelOf(msg);
        if (p) {
            const s = next(st.setup, p);
            if (s !== null && s !== undefined) { st.setup = s; st.setupSource = 'state'; st.setupAt = Date.now(); log.info('M setup: ' + (s ? 'M' + s : 'none')); }
        }
        changed();
    }
    async function start() {
        try {
            sub = await signals.watch(IFACE, '1', { [FIELD]: onMessage }, log);
        } catch (e) { sub = { error: String(e) }; }
        const tick = () => {
            const link = sub.error ? 'no-service' : sub.available ? 'up' : 'starting';
            const detail = sub.error ? String(sub.error).slice(0, 120) : '';
            if (link !== st.link || detail !== st.linkDetail) { st.link = link; st.linkDetail = detail; log.info('M Drive: ' + link + (detail ? ' (' + detail + ')' : '')); changed(); }
        };
        tick();
        setInterval(tick, 1000).unref();
    }
    function ask(setup) {
        const r = { ok: false, code: 'not-set-up', text: 'this head unit has no way to ask for an M setup yet' };
        if (!SEND) return Promise.resolve(r);
        return Promise.resolve(r);          // wired with SEND, once a car's catalog shows a setter or a method
    }
    return { status: () => st, onChange: (fn) => listeners.push(fn), ask: ask, start: start };
}

module.exports = { create, panelOf, next, enumOf, IFACE, FIELD };
