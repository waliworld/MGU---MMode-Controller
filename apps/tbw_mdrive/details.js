'use strict';
/*
 * details.js - the Details page's report: what the app knows about this car, as short lines (pure; tested in
 * tests/app/test_details.js). The same text is on the screen, for a photo or screenshot, and in a QR code, which a
 * phone's camera turns into text to paste into a chat with Claude.
 *
 *   summary(catalogJson)  -> what the head unit's interface catalog lists for M Drive (the same reading as
 *                            native/tbw-mdrive-d/mdrived.js `catalog`; the test checks the two agree)
 *   report(input)         -> { text, lines, cut }: the most useful first, cut at MAX bytes so it fits one QR code
 *   readCatalog(file, cb) -> cb(summary or { error }): reads the catalog without blocking the page while it loads
 *
 * input = { hu: 'ID7'|'ID8', app, os, st (the service's or car7's status), catalog (summary or { error }),
 *           events (iDrive 8: the service's recorded changes), messages (iDrive 7: car7's last messages) }
 *
 * Line keys (one per line, so a pasted report reads the same for people and for Claude):
 *   TBWM 1          the report's format
 *   hu / app / svc  head unit, app version, service version (iDrive 8)
 *   link / setup    the link to the car's M Drive service, the M setup the car reports and where it came from
 *   prof / last     the commands this car's profile holds (iDrive 8) and the last request with its result
 *   fr              the last M setup frames (iDrive 8: 8018 state, 8001 button frames, as hex)
 *   cat / f / m / e the catalog's M Drive interface: fields with access (r get, s notify, w set) and their ids,
 *                   methods, events; writable fields and methods first
 *   ev / msg        recorded changes (iDrive 8) / the car's last M Setup messages (iDrive 7), newest first
 */
const fs = require('fs');

const MAX = 640;                 // bytes: one QR code at version 20, level M holds 666
const MDRIVE = 0xb51f;

/* ---- the catalog (the same reading as mdrived.js catalogOf) ---- */
function num(v) {
    if (typeof v === 'number') return v;
    if (typeof v === 'string' && /^(0x[0-9a-fA-F]{1,4}|\d{1,5})$/.test(v)) return parseInt(v, v.slice(0, 2) === '0x' ? 16 : 10);
    return NaN;
}
function entries(v) {
    if (Array.isArray(v)) return v.map((e, i) => [String(e && (e.name || e.id) || i), e]);
    if (v && typeof v === 'object') return Object.keys(v).map((k) => [k, v[k]]);
    return [];
}
function idOf(v) {
    if (v && typeof v === 'object') v = [v.id, v.methodId, v.eventId, v.method, v.event, v.value].find((x) => x !== undefined && x !== null);
    const n = typeof v === 'string' && /^0x[0-9a-fA-F]+$/.test(v) ? parseInt(v, 16) : typeof v === 'string' && /^\d+$/.test(v) ? parseInt(v, 10) : v;
    return typeof n === 'number' && isFinite(n) ? n : NaN;
}
const pick = (f, keys) => { const k = keys.find((x) => f && typeof f === 'object' && f[x] !== undefined && f[x] !== null && f[x] !== false); return k ? idOf(f[k]) : NaN; };
function accessOf(f) {
    if (typeof f === 'string') return f;
    if (!f || typeof f !== 'object') return '';
    if (typeof f.access === 'string') return f.access;
    if (typeof f.flags === 'string') return f.flags;
    const has = (k) => f[k] !== undefined && f[k] !== null && f[k] !== false;
    return (has('getter') || has('get') ? 'r' : '') + (has('notifier') || has('notify') || has('event') ? 's' : '') + (has('setter') || has('set') ? 'w' : '');
}
/** catalog JSON -> [{ name, serviceId, fields: [{ name, access, notifier, setter }], writable, methods, events }] */
function summary(json) {
    const list = entries(json && (json.interfaces || json.services) || json);
    return list.filter((e) => {
        const v = e[1] || {};
        const id = num(v.serviceId !== undefined ? v.serviceId : v.service_id !== undefined ? v.service_id : v.id);
        return /m[_-]?drive/i.test(e[0]) || /m[_-]?drive/i.test(String(v.name || '')) || id === MDRIVE;
    }).map((e) => {
        const v = e[1] || {};
        const fields = entries(v.fields || v.attributes).map((f) => ({ name: f[0], access: accessOf(f[1]),
            notifier: pick(f[1], ['notifier', 'notify', 'event', 'notifierId', 'eventId']), setter: pick(f[1], ['setter', 'set', 'setterId']) }));
        return { name: e[0], serviceId: v.serviceId !== undefined ? v.serviceId : v.service_id !== undefined ? v.service_id : v.id,
            fields, writable: fields.filter((f) => /w/.test(f.access)).map((f) => f.name),
            methods: entries(v.methods).map((m) => m[0]), events: entries(v.events || v.broadcasts).map((m) => m[0]) };
    });
}
/** read and sum up the catalog; the read does not block, the parse does (once, when asked) */
function readCatalog(file, cb) {
    fs.readFile(file, 'utf8', (err, text) => {
        if (err) return cb({ error: (err.code || 'error') + ' reading ' + file });
        setImmediate(() => {
            let json;
            try { json = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { return cb({ error: 'not JSON: ' + e.message.slice(0, 60) }); }
            const found = summary(json);
            cb(found.length ? { found, bytes: text.length } : { error: 'no M Drive interface (' + Math.round(text.length / 1024) + ' KB; keys: ' + Object.keys(json).slice(0, 6).join(',') + ')' });
        });
    });
}

/* ---- the report ---- */
const SETUP = { 0: 'none', 1: 'M1', 2: 'M2' };
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '~' : s);
const hex = (v) => (typeof v === 'number' && isFinite(v) ? '0x' + v.toString(16) : '');
const hhmmss = (t) => new Date(t).toISOString().slice(11, 19);

function catalogLines(cat) {
    if (!cat) return ['cat not read yet (tap Refresh)'];
    if (cat.error) return ['cat ' + clip(cat.error, 110)];
    const out = [];
    cat.found.forEach((i) => {
        out.push('cat ' + i.name + (i.serviceId !== undefined ? ' ' + i.serviceId : '') + ' w=' + i.writable.length + ' m=' + i.methods.length);
        // writable fields and methods first: they decide whether the head unit can ask for M1 / M2
        const f = (x) => 'f ' + x.name + ' ' + (x.access || '?') + (hex(x.notifier) ? ' n' + hex(x.notifier) : '') + (hex(x.setter) ? ' set' + hex(x.setter) : '');
        i.fields.filter((x) => /w/.test(x.access)).forEach((x) => out.push(f(x)));
        i.methods.forEach((m) => out.push('m ' + m));
        i.fields.filter((x) => !/w/.test(x.access)).forEach((x) => out.push(f(x)));
        i.events.forEach((m) => out.push('e ' + m));
    });
    return out;
}

function report(input) {
    const st = input.st || {}, p = st.profile || {};
    const head = ['TBWM 1', 'hu ' + input.hu + ' app ' + (input.app || '?') + (st.version && st.version !== 'app' ? ' svc ' + st.version : '') + (input.os ? ' os ' + input.os : '')];
    if (!input.st) head.push('link no service (not installed or not running)');
    else {
        head.push('link ' + st.link + (st.linkDetail ? ' ' + clip(st.linkDetail, 60) : ''));
        head.push('setup ' + (SETUP[st.setup] || 'unknown') + (st.setupSource ? ' ' + st.setupSource : '') + (st.messages !== undefined ? ' msgs ' + st.messages : ''));
        if (!st.direct) {
            const k = ['m1', 'm2', 'off'].filter((x) => p[x]);
            head.push('prof ' + (k.join(',') || 'none') + (p.untested ? ' untested' : '') + (p.errors && p.errors.length ? ' err ' + clip(p.errors[0], 50) : ''));
        }
        if (st.last) head.push('last ' + st.last.setup + ' ' + (st.last.ok ? 'ok' : 'fail') + ' ' + clip(String(st.last.text || st.last.code || ''), 60));
        const fr = Object.keys(st.frames || {}).map((k) => k + '=' + st.frames[k]);
        if (fr.length) head.push('fr ' + fr.join(' '));
    }
    const rest = catalogLines(input.catalog)
        .concat((input.events || []).slice(-6).reverse().map((l) => 'ev ' + clip(String(l).replace(/^\d{4}-\d\d-\d\dT(\d\d:\d\d:\d\d)\.\d+Z/, '$1'), 90)))
        .concat((input.messages || []).slice(0, 3).map((m) => 'msg ' + hhmmss(m.at) + ' ' + clip(m.text, 150)));
    // all of it when it fits; else as much as fits with room kept for the line saying how much was left out
    const all = head.concat(rest), bytes = (l) => Buffer.byteLength(l, 'utf8') + 1;
    const total = all.reduce((a, l) => a + bytes(l), 0);
    const budget = total <= MAX ? MAX : MAX - 24;
    const lines = [];
    let size = 0, cut = 0;
    all.forEach((l) => {
        if (size + bytes(l) > budget) { cut++; return; }
        lines.push(l); size += bytes(l);
    });
    if (cut) lines.push('cut ' + cut + ' more lines');
    return { lines, text: lines.join('\n'), cut };
}

module.exports = { summary, report, readCatalog, MAX };
