'use strict';
// Asks the running M Setup service (tbw-mdrive-d) one thing over its control socket and prints the answer as JSON.
// Copied to the head unit by the PC app (pc/tbw_msetup_pc.py). Node 8.
//   node tbw-ask.js activate m1|m2|off     node tbw-ask.js discovery on|off     node tbw-ask.js events
const net = require('net');
const CTL = process.env.TBW_MDRIVE_CTL || '/run/tbw-mdrive/ctl.sock';
const op = process.argv[2], arg = process.argv[3];
const req = op === 'activate' ? { op: 'activate', setup: arg } : op === 'discovery' ? { op: 'discovery', on: arg === 'on' } : op === 'events' ? { op: 'events' } : null;
if (!req || (op === 'activate' && ['m1', 'm2', 'off'].indexOf(arg) < 0)) { console.error('usage: tbw-ask.js activate m1|m2|off | discovery on|off | events'); process.exit(64); }
req.id = 1;
const c = net.connect(CTL);
let buf = '';
const t = setTimeout(() => { console.log(JSON.stringify({ ok: false, code: 'timeout', text: 'the service did not answer in 12 s' })); process.exit(1); }, 12000);
c.on('error', (e) => { console.log(JSON.stringify({ ok: false, code: 'no-service', text: 'the M Setup service is not running: ' + e.message })); process.exit(1); });
c.on('connect', () => c.write(JSON.stringify(req) + '\n'));
c.on('data', (d) => {
    buf += d;
    for (let n = buf.indexOf('\n'); n >= 0; n = buf.indexOf('\n')) {
        let m = null;
        try { m = JSON.parse(buf.slice(0, n)); } catch (e) { /* not ours */ }
        buf = buf.slice(n + 1);
        if (m && m.type === 'result' && m.id === 1) { clearTimeout(t); console.log(JSON.stringify(m)); c.destroy(); process.exit(m.ok ? 0 : 1); }
    }
});
