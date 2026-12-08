'use strict';
/*
 * M Setup (tbw_mdrive) - TunedByWali / TBW Performance. M1 / M2 from the screen, for M cars whose steering wheel
 * buttons are damaged. Drawn through mgu-render (the app kit).
 *
 * One page: what the car reports (none / M1 / M2), and three buttons. A button asks the service (tbw-mdrive-d, a
 * root tool: mdrived.js) over its control socket; the service sends this car's command and waits for the car to
 * report the setup. Each button is pressed twice (the second within 5 s: "Confirm"), as the wheel's own double
 * press for a setup with DSC off. On iDrive 8 nothing here talks to the car itself.
 *
 * iDrive 7 has no such service (it needs an iDrive 8 program): there the app reads the M setup itself (car7.js) and
 * cannot ask for one yet.
 *
 * Details tab (details.js): what the app knows about this car - the link, the M setup frames or messages, what the
 * head unit's interface catalog lists for M Drive - as text and as a QR code, for support without a computer.
 * The catalog is read when the tab is first opened and on Refresh (it is a large file).
 */
const net = require('net');
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { view } = require('./model');
const { makeScreen, W, H } = require('./screen');
const { ID8 } = require('./kit/display');
const car7 = require('./car7');
const details = require('./details');
const os = require('os');

const CTL = process.env.TBW_MDRIVE_CTL || '/run/tbw-mdrive/ctl.sock';
const CATALOG = process.env.TBW_MDRIVE_CATALOG || '/etc/oap/someip/someip-interfaces.json';

mgu.run({
    async start(ctx) {
        const { ui, log } = ctx;
        let sock = null, conn = false, status = null, dirty = true, buf = '', seq = 0;
        let tab = 0, catalog = null, loading = false, events = [];
        const pending = {};              // service requests waiting for their result: id -> fn(result)
        const touch = () => { dirty = true; };

        function connect() {
            const s = net.connect(CTL);
            sock = s; buf = '';
            s.on('connect', () => { conn = true; log.info('service connected'); touch(); });
            s.on('data', (d) => {
                buf += d;
                for (let n = buf.indexOf('\n'); n >= 0; n = buf.indexOf('\n')) {
                    let m = null;
                    try { m = JSON.parse(buf.slice(0, n)); } catch (e) { /* not ours */ }
                    buf = buf.slice(n + 1);
                    if (m && m.type === 'status') { status = m.status; touch(); }
                    else if (m && m.type === 'result' && pending[m.id]) { const fn = pending[m.id]; delete pending[m.id]; fn(m); }
                }
            });
            s.on('error', () => {});
            s.on('close', () => {
                if (sock !== s) return;
                if (conn) log.warn('service connection lost');
                conn = false; status = null; sock = null; touch();
                setTimeout(connect, 2000);
            });
        }
        /** a request to the service; fn(result) when it answers */
        const request = (req, fn) => {
            if (!sock || !conn) return false;
            const id = ++seq;
            if (fn) pending[id] = fn;
            try { sock.write(JSON.stringify(Object.assign({ id: id }, req)) + '\n'); return true; } catch (e) { delete pending[id]; log.warn('service write: ' + e.message); return false; }
        };
        /** Details: read the catalog again, and (iDrive 8) the changes the service recorded */
        function refresh() {
            if (loading) return;
            loading = true; touch();
            details.readCatalog(CATALOG, (c) => {
                catalog = c; loading = false;
                log.info('catalog: ' + (c.error || c.found.map((i) => i.name + ' w=' + i.writable.length + ' m=' + i.methods.length).join('; ')));
                touch();
            });
            request({ op: 'events' }, (r) => { if (r.ok && Array.isArray(r.events)) { events = r.events; touch(); } });
        }
        const record = (on) => request({ op: 'discovery', on: !!on }, () => setTimeout(refresh, 300));
        if (ctx.onTab) ctx.onTab((i) => {
            if (i !== 0 && i !== 1) return;
            tab = i;
            if (i === 1 && !catalog) refresh();
            touch();
        });
        const ask = (setup) => {
            if (!sock || !conn) return;
            log.info('asked for ' + setup);
            try { sock.write(JSON.stringify({ op: 'activate', setup: setup, id: ++seq }) + '\n'); } catch (e) { log.warn('service write: ' + e.message); }
        };
        let direct = null;
        if (ID8) connect();
        else {
            direct = car7.create(ctx.signals, log, ctx.dataDir);
            direct.onChange(touch);
            direct.start();
        }
        G.onConfirm(touch);
        if (ctx.onLayout) ctx.onLayout(touch);

        const screen = makeScreen({ theme: () => ctx.theme(), ask: (k) => (direct ? direct.ask(k).then(touch) : ask(k)), touch: touch,
            refresh: refresh, record: record });
        const draw = (cv) => {
            if (tab === 0) return screen.draw(cv, direct ? view(true, direct.status()) : view(conn, status));
            const st = direct ? direct.status() : conn ? status : null;
            const r = details.report({ hu: ID8 ? 'ID8' : 'ID7', app: ctx.spec.version, os: os.release(), st: st, catalog: catalog,
                events: direct ? [] : events, messages: direct ? st.recent : [] });
            screen.details(cv, { lines: r.lines, text: r.text, loading: loading, recording: direct ? null : !!(status && status.discovery) });
        };

        let last = null, lastT = 0;
        ctx.loop('VIEW', 10, () => {
            const now = Date.now();
            // drawn on a change and once a second (the renderer hides an app that says nothing for 3 s)
            if (!last || dirty || now - lastT > 1000) {
                dirty = false; lastT = now;
                last = ctx.canvas(W, H).clear(ctx.theme().bg);
                draw(last);
            }
            return ui.image('VIEW_GFX', last);
        });
        log.info('M Setup started (' + (ID8 ? 'iDrive 8, through the service' : 'iDrive 7, reading the car directly') + ')');
    },
});
