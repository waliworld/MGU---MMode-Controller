#!/usr/bin/env python3
"""
TBW M Setup - PC tool (Windows, macOS, Linux). TunedByWali / TBW Performance.

Runs the M Setup checks and the send test on a BMW head unit (iDrive 7 / 8, rooted) from a laptop, so nobody has
to type SSH commands. It needs Python 3.8+ and the OpenSSH client (built into Windows 10 and 11), root's private
SSH key for the head unit, and a route to it (the car's Wi-Fi hotspot, default 172.16.222.97, or ENET).

    Windows:  double-click run.bat        anywhere:  python tbw_msetup_pc.py

What it does:
  Test connection   what the head unit is and what is installed. Reads only.
  Scan car          copies mdrived.js to /tmp on the head unit and runs its `catalog` command: which M Drive fields
                    the head unit can write. Reads only; works without the service installed, on iDrive 7 too.
                    The result and the unit's interface catalog are saved in a report folder on the PC.
  Service status    what the installed service (tbw-mdrive-d, iDrive 8) reports.
  Show / Save / Remove test command   `mdrived.js propose` (docs/SENDING-FINDINGS.md). Save and Remove ask first.
  M1 / M2 / Off     asks the service for a setup, as the page's buttons do. The service decides: it sends only what
                    this car's profile holds, a test profile only while the car stands, and reports what the car said.
  Record M buttons  turns the service's recording on and shows what the car sent.
  iDrive 7 messages the M Setup messages the iDrive 7 app kept (it logs every one the car sends).

Nothing here talks to the car by itself: every request goes through the service's own checks.
"""
import datetime
import json
import os
import shlex
import subprocess
import sys
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
SETTINGS = os.path.join(os.path.expanduser('~'), '.tbw-msetup-pc.json')
DEFAULTS = {'host': '172.16.222.97', 'port': '22', 'user': 'root',
            'key': os.path.join(os.path.expanduser('~'), '.ssh', 'mgu_root_key'), 'options': ''}
# the TBW_TEST_* variables are for pc/test only
SERVICE = os.environ.get('TBW_TEST_SERVICE', '/var/opt/tbw-mdrive-d/current/mdrived.js')
PROFILE = os.environ.get('TBW_TEST_PROFILE', '/var/opt/tbw-mdrive/profile.json')
CATALOG = os.environ.get('TBW_TEST_CATALOG', '/etc/oap/someip/someip-interfaces.json')
EVENTS = os.environ.get('TBW_TEST_EVENTS', '/var/opt/tbw-mdrive/events.log')
# where the iDrive 7 app's data folder may be (it keeps every M Setup message the car sent in mdrive-messages.log)
FIND_ROOTS = os.environ.get('TBW_TEST_ROOTS', '/var /data /opt /home /mnt')
TMP_TOOL = '/tmp/tbw-mdrived.js'
TMP_ASK = '/tmp/tbw-ask.js'


def find_file(name):
    """mdrived.js / tbw-ask.js: beside this file (the zip) or in the repository."""
    for p in (os.path.join(HERE, name), os.path.join(HERE, '..', 'native', 'tbw-mdrive-d', name)):
        if os.path.isfile(p):
            return os.path.abspath(p)
    raise FileNotFoundError(name + ' is missing beside this program')


def load_settings():
    s = dict(DEFAULTS)
    try:
        with open(SETTINGS, encoding='utf-8') as f:
            s.update({k: str(v) for k, v in json.load(f).items() if k in DEFAULTS})
    except (OSError, ValueError):
        pass
    return s


def save_settings(s):
    try:
        with open(SETTINGS, 'w', encoding='utf-8') as f:
            json.dump({k: s[k] for k in DEFAULTS}, f, indent=1)
    except OSError:
        pass


class Car:
    """The head unit over the OpenSSH client. Keys only (BatchMode): it never waits for a password."""

    def __init__(self, settings, ssh=None, scp=None, remote_env=''):
        self.s = settings
        self.ssh = ssh or os.environ.get('TBW_SSH') or 'ssh'
        self.scp = scp or os.environ.get('TBW_SCP') or 'scp'
        self.remote_env = remote_env or os.environ.get('TBW_REMOTE_ENV', '')   # tests: "A=b C=d " before each command

    def _opts(self, port_flag):
        o = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=accept-new', port_flag, str(self.s['port'])]
        if self.s.get('key'):
            o += ['-i', self.s['key']]
        for extra in shlex.split(self.s.get('options', '')):
            o += ['-o', extra]
        return o

    @property
    def target(self):
        return '%s@%s' % (self.s['user'], self.s['host'])

    def check(self):
        """Why the settings can't work, or None."""
        if not self.s['host'].strip():
            return 'Enter the head unit\'s address.'
        if not str(self.s['port']).isdigit():
            return 'The port must be a number.'
        if self.s.get('key') and not os.path.isfile(self.s['key']):
            return 'The SSH key file does not exist: ' + self.s['key']
        return None

    def _run(self, argv, timeout):
        flags = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
        try:
            p = subprocess.run(argv, capture_output=True, text=True, timeout=timeout, creationflags=flags, errors='replace')
            return p.returncode, p.stdout, p.stderr
        except FileNotFoundError:
            return 127, '', argv[0] + ' was not found. Install the OpenSSH client (Windows: Settings > Optional features).'
        except subprocess.TimeoutExpired:
            return 124, '', 'No answer within %d s.' % timeout

    def run(self, command, timeout=40):
        """Run a command on the head unit -> (exit code, stdout, stderr)."""
        return self._run([self.ssh] + self._opts('-p') + [self.target, self.remote_env + command], timeout)

    def put(self, local, remote, timeout=60):
        return self._run([self.scp] + self._opts('-P') + [local, self.target + ':' + remote], timeout)

    def get(self, remote, local, timeout=120):
        return self._run([self.scp] + self._opts('-P') + [self.target + ':' + remote, local], timeout)


def explain(code, err):
    """An SSH failure in plain words."""
    e = (err or '').strip()
    if 'UNPROTECTED PRIVATE KEY' in e or 'bad permissions' in e:
        return 'Windows refuses this key file because other users can read it. Right-click the file > Properties > Security > Advanced: disable inheritance and leave only your own user.'
    if code == 255 or 'Connection' in e or 'timed out' in e or 'Could not resolve' in e:
        if 'Permission denied' in e:
            return 'The head unit refused the key. Check the key file and the user.'
        return 'Cannot reach the head unit. Is the laptop on the car\'s Wi-Fi or ENET, and the address right?  (' + (e.splitlines()[-1] if e else 'no answer') + ')'
    return e or 'failed (exit %d)' % code


class Actions:
    """Every button. say(text) writes to the log; each returns a one-line verdict for the status bar."""

    def __init__(self, car, say, reports=None):
        self.car, self.say = car, say
        self.reports = reports or os.path.join(os.path.expanduser('~'), 'TBW-MSetup-reports')
        self.folder = None

    def report(self, name, text=None):
        """A file in this session's report folder; with text, written."""
        if not self.folder:
            self.folder = os.path.join(self.reports, datetime.datetime.now().strftime('%Y-%m-%d_%H%M%S'))
            os.makedirs(self.folder, exist_ok=True)
        p = os.path.join(self.folder, name)
        if text is not None:
            with open(p, 'w', encoding='utf-8') as f:
                f.write(text)
        return p

    def _remote(self, title, command, timeout=40, ok_codes=(0,)):
        self.say('> ' + title)
        code, out, err = self.car.run(command, timeout)
        if out.strip():
            self.say(out.rstrip())
        if code not in ok_codes:
            self.say('! ' + explain(code, err))
        return code, out, err

    def test(self):
        code, out, _ = self._remote('Test connection', 'uname -srm; echo node $(node -v 2>&1); '
            'for f in %s %s /var/opt/iteriodev-overlays/current/hmictl %s; do [ -e $f ] && echo found: $f || echo missing: $f; done'
            % (CATALOG, SERVICE, PROFILE))
        if code != 0:
            return 'Not connected.'
        self.report('connection.txt', out)
        if 'missing: ' + CATALOG in out:
            return 'Connected, but this unit has no interface catalog at the usual place.'
        return 'Connected.' + ('' if 'found: ' + SERVICE in out else ' The M Setup service is not installed (Scan car still works).')

    def scan(self):
        self.say('> Scan car (reads only)')
        code, _, err = self.car.put(find_file('mdrived.js'), TMP_TOOL)
        if code != 0:
            self.say('! ' + explain(code, err))
            return 'Scan failed: could not copy the tool to the head unit.'
        code, out, err = self._remote('What the head unit lists for M Drive', 'TBW_MDRIVE_DATA=/tmp node %s catalog' % TMP_TOOL, ok_codes=(0, 2))
        self.report('catalog-scan.txt', out + ('\n' + err if err.strip() else ''))
        for remote, name in ((CATALOG, 'someip-interfaces.json'), ('/tmp/mdrive-catalog.json', 'mdrive-catalog.json')):
            c, _, _ = self.car.get(remote, self.report(name))
            if c != 0:
                try:
                    os.remove(self.report(name))
                except OSError:
                    pass
        self.say('Saved on this PC: ' + self.folder)
        if code == 2:
            return 'No M Drive interface found in this unit\'s catalog. Send the report folder.'
        if code != 0:
            return 'Scan failed.'
        if 'can write' in out:
            return 'The head unit CAN write something on M Drive. Send the report folder before trying anything.'
        return 'M Drive only reports on this unit: nothing can be written from the head unit.'

    def status(self):
        code, out, _ = self._remote('Service status', 'node %s status' % SERVICE)
        if code != 0:
            return 'No answer from the M Setup service (installed and running?).'
        self.report('status.json', out)
        try:
            st = json.loads(out)
            setup = {None: 'not reported yet', 0: 'none', 1: 'M1', 2: 'M2'}.get(st.get('setup'), str(st.get('setup')))
            p = st.get('profile') or {}
            cmds = ', '.join(k.upper() for k in ('m1', 'm2', 'off') if p.get(k)) or 'none'
            return 'Link: %s. M setup: %s. Commands in the profile: %s%s.' % (st.get('link'), setup, cmds, ' (TEST profile)' if p.get('untested') else '')
        except ValueError:
            return 'The service answered, but not as expected.'

    def propose(self, write=False):
        code, out, _ = self._remote('Save test command' if write else 'Show test command',
                                    'node %s propose%s' % (SERVICE, ' --write' if write else ''), ok_codes=(0, 2, 3))
        self.report('propose%s.txt' % ('-write' if write else ''), out)
        if code == 2:
            return 'No test command for this car: ' + (out.strip().splitlines()[-1] if out.strip() else 'see the log')
        if code == 3:
            return 'This car already has a profile: not overwritten. Remove it first.'
        if code != 0:
            return 'Failed (is the service 0.2.0 or newer installed?).'
        return 'Test command saved. It is sent only while the car stands.' if write else 'This is what would be saved. Nothing was sent.'

    def remove(self):
        code, _, _ = self._remote('Remove this car\'s profile', 'rm -f %s && echo removed' % PROFILE)
        return 'Profile removed: the buttons are off again.' if code == 0 else 'Could not remove the profile.'

    def _ask(self, title, args, timeout=40):
        code, _, err = self.car.put(find_file('tbw-ask.js'), TMP_ASK)
        if code != 0:
            self.say('! ' + explain(code, err))
            return None
        code, out, _ = self._remote(title, 'node %s %s' % (TMP_ASK, args), timeout, ok_codes=(0, 1))
        try:
            return json.loads(out.strip().splitlines()[-1])
        except (ValueError, IndexError):
            return None

    def activate(self, setup):
        r = self._ask('Ask the car for ' + setup.upper(), 'activate ' + setup)
        if r is None:
            return 'No answer from the M Setup service.'
        self.report('activate-%s.json' % setup, json.dumps(r, indent=1))
        return ('OK: ' if r.get('ok') else 'NOT done: ') + str(r.get('text', r.get('code', '')))

    def messages7(self):
        code, out, _ = self._remote('iDrive 7: the M Setup messages the app kept',
            'n=0; for f in $(find %s -name mdrive-messages.log 2>/dev/null | head -n 3); do n=1; echo == $f; tail -n 80 $f; done; [ $n = 1 ] || echo none' % FIND_ROOTS, timeout=90)
        if code != 0:
            return 'Could not look for the messages.'
        self.report('id7-messages.txt', out)
        if out.strip() == 'none':
            return 'No messages kept yet: install M Setup (iDrive 7), open it once, then change the M setup on the car.'
        return 'Saved in the report folder: send it, it shows how this car names M1 / M2.'

    def record(self):
        r = self._ask('Record what the car sends on M Drive', 'discovery on')
        if not r or not r.get('ok'):
            return 'Could not turn the recording on.'
        code, out, _ = self._remote('The last changes', 'tail -n 40 %s 2>/dev/null || echo nothing recorded yet' % EVENTS)
        self.report('events.txt', out)
        return 'Recording is on. Press the M buttons (if any work), then press Record again to see the changes.'


# ------------------------------------------------------------------ the window

def main():
    import tkinter as tk
    from tkinter import filedialog, messagebox, scrolledtext, ttk

    root = tk.Tk()
    root.title('TBW M Setup - PC tool')
    root.minsize(860, 560)
    s = load_settings()
    vars_ = {k: tk.StringVar(value=s[k]) for k in DEFAULTS}
    busy = {'on': False}

    top = ttk.LabelFrame(root, text='Head unit (root SSH)')
    top.pack(fill='x', padx=10, pady=(10, 4))
    for i, (key, label, width) in enumerate((('host', 'Address', 18), ('port', 'Port', 6), ('user', 'User', 8))):
        ttk.Label(top, text=label).grid(row=0, column=2 * i, padx=(8, 2), pady=6, sticky='e')
        ttk.Entry(top, textvariable=vars_[key], width=width).grid(row=0, column=2 * i + 1, padx=2, pady=6, sticky='w')
    ttk.Label(top, text='Key file').grid(row=1, column=0, padx=(8, 2), pady=(0, 6), sticky='e')
    ttk.Entry(top, textvariable=vars_['key'], width=58).grid(row=1, column=1, columnspan=4, padx=2, pady=(0, 6), sticky='we')
    ttk.Button(top, text='Browse', command=lambda: vars_['key'].set(filedialog.askopenfilename(title='Root\'s private SSH key') or vars_['key'].get())).grid(row=1, column=5, padx=4, pady=(0, 6))
    ttk.Label(top, text='Extra ssh options').grid(row=2, column=0, padx=(8, 2), pady=(0, 8), sticky='e')
    ttk.Entry(top, textvariable=vars_['options'], width=58).grid(row=2, column=1, columnspan=4, padx=2, pady=(0, 8), sticky='we')

    log = scrolledtext.ScrolledText(root, height=18, font=('Consolas', 10), state='disabled', wrap='word')
    status = tk.StringVar(value='Connect the laptop to the car (Wi-Fi hotspot or ENET), then Test connection.')

    def say(text):
        def put():
            log.configure(state='normal'); log.insert('end', text + '\n'); log.see('end'); log.configure(state='disabled')
        root.after(0, put)

    actions = {'a': None}

    def current():
        cur = {k: v.get().strip() for k, v in vars_.items()}
        save_settings(cur)
        car = Car(cur)
        if actions['a'] is None:
            actions['a'] = Actions(car, say)
        actions['a'].car = car
        return car, actions['a']

    buttons = []

    def do(name, confirm=None, *args):
        def click():
            if busy['on']:
                return
            car, act = current()
            why = car.check()
            if why:
                messagebox.showwarning('TBW M Setup', why)
                return
            if confirm and not messagebox.askokcancel('TBW M Setup', confirm, icon='warning', default='cancel'):
                return
            busy['on'] = True
            for b in buttons:
                b.state(['disabled'])
            status.set('Working ...')

            def work():
                try:
                    verdict = getattr(act, name)(*args)
                except Exception as e:  # shown, never swallowed
                    verdict = 'Error: %s' % e
                    say('! ' + verdict)

                def finish():
                    busy['on'] = False
                    for b in buttons:
                        b.state(['!disabled'])
                    status.set(verdict)
                    say('= ' + verdict + '\n')
                root.after(0, finish)
            threading.Thread(target=work, daemon=True).start()
        return click

    SEND = ('This asks the car for %s through the M Setup service.\n\nAn M setup can switch the stability control off. '
            'Only with the car parked, in P, and nobody near it.\n\nContinue?')
    rows = (
        ('Check (reads only)', (('Test connection', do('test')), ('Scan car', do('scan')), ('Service status', do('status')), ('Record M buttons', do('record')), ('iDrive 7 messages', do('messages7')))),
        ('Send test', (('Show test command', do('propose')),
                       ('Save test command', do('propose', 'This saves a test command as this car\'s profile.\n\nIt has NOT been seen to work on a car. '
                                                'The service sends it only while the car stands.\n\nSave it?', True)),
                       ('Remove profile', do('remove', 'Remove this car\'s profile? The M1 / M2 / Off buttons go off again.')))),
        ('Ask the car', (('M1', do('activate', SEND % 'M1', 'm1')), ('M2', do('activate', SEND % 'M2', 'm2')), ('Off', do('activate', SEND % 'the M setup off', 'off')))),
    )
    for title, items in rows:
        f = ttk.LabelFrame(root, text=title)
        f.pack(fill='x', padx=10, pady=4)
        for text, cmd in items:
            b = ttk.Button(f, text=text, command=cmd, width=18)
            b.pack(side='left', padx=6, pady=6)
            buttons.append(b)

    def open_reports():
        _, act = current()
        path = act.folder or act.reports
        os.makedirs(path, exist_ok=True)
        if sys.platform == 'win32':
            os.startfile(path)  # noqa
        else:
            subprocess.Popen(['open' if sys.platform == 'darwin' else 'xdg-open', path])

    bottom = ttk.Frame(root)
    bottom.pack(fill='x', side='bottom', padx=10, pady=(4, 10))
    ttk.Button(bottom, text='Open report folder', command=open_reports).pack(side='right')
    ttk.Label(bottom, textvariable=status, wraplength=640, justify='left').pack(side='left')
    log.pack(fill='both', expand=True, padx=10, pady=4)
    root.mainloop()


if __name__ == '__main__':
    main()
