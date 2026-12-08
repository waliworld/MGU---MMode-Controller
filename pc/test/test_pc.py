#!/usr/bin/env python3
"""The PC tool's actions against the real service, a stand-in car (native/tbw-mdrive-d/test/fake_hmictl.js) and
stand-ins for ssh / scp.   python3 pc/test/test_pc.py"""
import json, os, subprocess, sys, tempfile, time
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
d = tempfile.mkdtemp(prefix='tbwpc-')
svc = os.path.join(ROOT, 'native', 'tbw-mdrive-d', 'mdrived.js')
cat = os.path.join(d, 'someip-interfaces.json')
car_env = {'TBW_MDRIVE_DATA': d, 'TBW_MDRIVE_CTL': os.path.join(d, 'ctl.sock'), 'TBW_MDRIVE_CATALOG': cat,
           'TBW_HMICTL': os.path.join(ROOT, 'native', 'tbw-mdrive-d', 'test', 'fake_hmictl.js'), 'FAKE_CAR': 'ok', 'FAKE_SPEED': '0000'}
os.environ.update({'TBW_TEST_SERVICE': svc, 'TBW_TEST_PROFILE': os.path.join(d, 'profile.json'), 'TBW_TEST_CATALOG': cat,
                   'TBW_TEST_EVENTS': os.path.join(d, 'events.log'), 'TBW_TEST_ROOTS': d})
sys.path.insert(0, os.path.join(ROOT, 'pc'))
import tbw_msetup_pc as pc

def catalog(setter):
    f = {'notifier': '0x8018'}
    if setter: f['setter'] = 30   # the method the stand-in car takes
    json.dump({'interfaces': {'de.bmw.infotainment.misc.MDrive': {'fields': {'statusMConfigurationMDrive': f}}}}, open(cat, 'w'))

log = []
renv = ' '.join('%s=%s' % kv for kv in car_env.items()) + ' '
car = pc.Car(dict(pc.DEFAULTS, key=''), ssh=os.path.join(HERE, 'fake_ssh.py'), scp=os.path.join(HERE, 'fake_scp.py'), remote_env=renv)
act = pc.Actions(car, log.append, reports=os.path.join(d, 'reports'))
daemon = subprocess.Popen(['node', svc], env=dict(os.environ, **car_env), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    time.sleep(1.0)
    assert pc.Car(dict(pc.DEFAULTS, key='/no/such/key')).check().startswith('The SSH key file does not exist')
    assert 'no interface catalog' in act.test(), log
    # a unit whose M Drive only reports
    catalog(False)
    assert act.test().startswith('Connected.'), log
    v = act.scan()
    assert 'only reports' in v, (v, log)
    assert os.path.isfile(os.path.join(act.folder, 'someip-interfaces.json')) and os.path.isfile(os.path.join(act.folder, 'mdrive-catalog.json'))
    assert act.propose().startswith('No test command'), log
    assert 'NOT done' in act.activate('m1') and 'Commands in the profile: none' in act.status()
    # a unit with a setter: scan says so, the test command is shown, saved, used, kept, removed
    catalog(True)
    assert 'CAN write' in act.scan()
    assert act.propose().startswith('This is what would be saved') and not os.path.exists(os.environ['TBW_TEST_PROFILE'])
    assert act.propose(True).startswith('Test command saved'), log
    time.sleep(6.5)                      # the service reads a new profile within 5 s, then reads the speed
    st = act.status()
    assert 'M1, M2, OFF (TEST profile)' in st, st
    r = act.activate('m1')
    assert r.startswith('OK: M1 is on'), (r, log[-6:])
    assert 'M setup: M1' in act.status()
    assert act.propose(True).startswith('This car already has a profile')
    assert act.activate('off').startswith('OK')
    assert act.record().startswith('Recording is on')
    assert act.remove().startswith('Profile removed') and not os.path.exists(os.environ['TBW_TEST_PROFILE'])
    # iDrive 7: the messages the app kept, wherever its data folder is
    os.makedirs(os.path.join(d, 'oap_7', 'data'))
    assert act.messages7().startswith('No messages kept yet')
    open(os.path.join(d, 'oap_7', 'data', 'mdrive-messages.log'), 'w').write('2026-12-08T00:00:00Z {"controlDisplayCID":"M1_AKTIV"}\n')
    assert act.messages7().startswith('Saved') and 'M1_AKTIV' in open(os.path.join(act.folder, 'id7-messages.txt')).read()
    # unreachable: said in plain words, nothing thrown
    os.environ['FAKE_SSH_DOWN'] = '1'
    assert act.test() == 'Not connected.' and any('Cannot reach the head unit' in l for l in log)
    print('pc: all ok')
finally:
    daemon.kill()
