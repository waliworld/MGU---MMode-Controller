#!/usr/bin/env python3
# Stand-ins for ssh and scp (pc/test): "ssh ... user@host command" runs the command here; "scp ... a b" copies,
# with user@host: taken off. FAKE_SSH_DOWN=1: unreachable, as OpenSSH says it.
import os, shutil, subprocess, sys
if os.environ.get('FAKE_SSH_DOWN'):
    sys.stderr.write('ssh: connect to host 172.16.222.97 port 22: Connection timed out\n'); sys.exit(255)
a = sys.argv[1:]
if os.path.basename(sys.argv[0]).startswith('fake_scp'):
    src, dst = [x.split(':', 1)[1] if '@' in x.split(':', 1)[0] and ':' in x else x for x in a[-2:]]
    try:
        shutil.copyfile(src, dst)
    except OSError as e:
        sys.stderr.write('scp: %s\n' % e); sys.exit(1)
    sys.exit(0)
sys.exit(subprocess.call(a[-1], shell=True))
