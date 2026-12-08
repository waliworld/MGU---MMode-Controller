# TBW M Setup (BETA)

M1 / M2 from the iDrive 7 or 8 screen, for M cars whose steering wheel buttons are damaged. An app for the
[MGU Store](https://github.com/robertnisipeanu/mgu-store) by Waliworld.

![The page](docs/screen.png)

> **Status: not car-tested, and the activation command is not included.** The app, its service, the Store packages
> and the status display are built and tested on a computer. What is missing is the one thing nobody has published:
> the SOME/IP call that makes a G8x car enter M1 / M2. Until a car's profile has it, the page shows the live M
> setup and its buttons stay off ("not set up"). See "Finding the command".

## What is in here

| Part | Id | What it does |
|---|---|---|
| App, iDrive 8 | `tbw_mdrive8` | One page: the M setup the car reports (none / M1 / M2) and three buttons, M1, M2, Off. A button is pressed twice (the second press within 5 s confirms). Drawn through `mgu-render`. |
| Service, iDrive 8 | `tbw-mdrive-d` | Root tool. Reads the car's M setup, sends this car's command when the app asks, then waits 4 s for the car to report the setup and says whether it did. |
| App, iDrive 7 | `tbw_mdrive` | The same page, reading the car itself through BMW's app framework (no service, no root). It shows the M setup once the car has changed it, and keeps every M Setup message the car sends. **Its buttons are off: nothing can be sent on iDrive 7 yet.** |
| PC tool | `pc/` | A window for a laptop that runs the checks and the send test over SSH. |

The page always shows what the car reports, never what was asked for: a command the car ignores reads as
"sent, but the car did not report M1".

## Details for support (no computer needed)

Both apps have a **Details** tab: what the app knows about this car as text and as a QR code. Scan the code with a
phone camera (or take a photo of the page) and paste the text into a chat with Claude to build on it.

It shows the link to the car, the M setup and where it came from, the last request and its result, the M setup
frames (iDrive 8) or the car's last M Setup messages (iDrive 7), and what the head unit's interface catalog lists
for M Drive: which fields can be written and which methods exist. That last part decides whether M1 / M2 can be
sent from the head unit. **Refresh** reads the catalog again; on iDrive 8 **Record M buttons** turns the service's
recording on, and the changes it records appear on the page. The text is cut to 640 bytes so it fits one code;
the page says when lines were left out. Line keys are listed at the top of `apps/tbw_mdrive/details.js`.

## iDrive 7

The service cannot run on iDrive 7: it speaks through IterioDev's `hmictl`, which exists for iDrive 8 only. So the
iDrive 7 app reads `de.bmw.infotainment.misc.MDrive` / `controlDisplayMSystems` itself (the message MGU Styles reads
on a G80 M3). What it does with it is **not car-tested**:

- The car sends that message only when an M setup changes, so the page says "waiting" until then.
- M1 / M2 is read from the M button action in it (`M1_AKTIV`, `M1_NICHT_AKTIV`, `M2_AKTIV`, `M2_NICHT_AKTIV`), a
  fact from a G82's frames that nobody has confirmed on iDrive 7. Every message is kept whole in the app's data
  folder (`mdrive-messages.log`; the PC tool's "iDrive 7 messages" fetches it) so the first car settles it.
- Sending needs a setter or a method in the unit's interface catalog (the PC tool's "Scan car"). Until one is
  found the buttons stay off.

The Store leaves an interface out of the app when an iDrive 7 unit does not have it, so the app installs on a car
without M Drive and says the car has no M Drive service.

## Why not a CAN frame

The head unit's application processor has no CAN interface to write to. The car's buses end at the gateway (BDC),
and the head unit talks to the car over Ethernet with SOME/IP. The steering wheel's M buttons go the other way
round: wheel -> steering column switch cluster -> bus -> the unit that owns the M setups; the head unit only gets
the result. So the request has to be a SOME/IP call to the head unit's M Drive service (`0xB51F`), the service
its own M Setup menu uses. Sending a raw frame would need hardware on the bus itself.

What is known about that service (from IterioDev's Overlays tool, which reads it on G8x cars):

- notification `0x8018` byte 0: `0` no M setup, `1` M1, `2` M2 (a state)
- notification `0x8001` (older cars): one frame per M button action, byte 1 = `1` when the M buttons caused it

What is not known: a method that activates a setup. It may not exist. If it doesn't, the fallback is to apply the
same settings M1 holds one by one, as the HMI's Setup page does (engine, chassis, steering, brake, xDrive); DSC,
the gearbox's Drivelogic and the M Mode have their own buttons on the console and are unaffected by a broken wheel.

## Install

1. Root SSH on the head unit and the MGU Store installed (its README). Back up the coding first.
2. In the Store, add the source `IterioDev/car-apps` (channel Tags): the service uses the `hmictl` program its
   **Overlays** tool installs, and the Store installs Overlays with it. `hmictl` is IterioDev's (PolyForm Strict):
   it is not in this repository and not redistributed.
3. Add this repository as a source and pick **Releases**; install **M Setup**. Restart the head unit.

## From a laptop (Windows)

`pc/` is a small window that does the steps below over SSH, so nobody types commands: test the connection, scan
the car, show / save / remove a test command, ask for M1 / M2 / Off, and save a report folder. It needs Python 3
and the OpenSSH client; `tools/release.sh` packs it as `dist/TBW-MSetup-PC.zip` (unzip, double-click `run.bat`).
Its **Scan car** works without the service installed and on iDrive 7. See `pc/README.txt`.

## Finding the command

What MGU Styles has learned about the M setup messages on iDrive 7, and what is still unknown, is in
[docs/MGU-STYLES-M-BUTTON-NOTES.md](docs/MGU-STYLES-M-BUTTON-NOTES.md).

Start by reading what the head unit itself lists for M Drive. This reads one file and sends nothing to the car:

```sh
node /var/opt/tbw-mdrive-d/current/mdrived.js catalog
```

It prints every M Drive field with its access (`r` read, `s` notify, `w` write) and every method, and saves the full
entry to `/var/opt/tbw-mdrive/mdrive-catalog.json`. A `w` field or a method is a candidate for the command; if there
is none, the head unit cannot ask for an M setup through this service. The catalog's layout on iDrive 8 has not
been seen yet, so the command also says when it finds nothing and which top-level keys the file has.

If the catalog shows a setter on the M setup state, the service can build a test profile from it:

```sh
node /var/opt/tbw-mdrive-d/current/mdrived.js propose            # shows it
node /var/opt/tbw-mdrive-d/current/mdrived.js propose --write    # saves it as this car's profile
```

A test profile is marked `"untested": true`: the service sends it only while the car stands, and the page says so.
Try it parked, in P, with nobody near the car, then press M1 on the page. `rm /var/opt/tbw-mdrive/profile.json`
undoes it. What the public sources say about sending, the control units behind the buttons and iDrive 7 is in
[docs/SENDING-FINDINGS.md](docs/SENDING-FINDINGS.md).

Then, on a car with **working** M buttons (parked, engine running, wheels on the ground, nobody near it):

1. Record what the service tells the head unit. Over SSH as root:
   ```sh
   echo '{"op":"discovery","on":true}' | socat - UNIX-CONNECT:/run/tbw-mdrive/ctl.sock
   tail -f /var/opt/tbw-mdrive/events.log
   ```
   Press M1, M2, leave; change single settings in the Setup menu. Each line is a notification that changed, with
   its bytes before and after. This shows which notifications carry the setup and the individual settings.
2. A notification `0x80NN` has a getter, method `0xNN` (Overlays reads `0x807C` with method 124). Setters and plain
   methods have their own ids, which SOME/IP does not list. They come from the HMI's generated interface code on the
   head unit (the M Drive proxy library the HMI loads); read the method ids there rather than trying ids on a car.
3. Try one call by hand, with the car reporting on the page:
   ```sh
   /var/opt/iteriodev-overlays/current/hmictl call 0xb51f 1 <method> 1 <hex payload>
   ```
4. When a call makes the car report M1, write it to `/var/opt/tbw-mdrive/profile.json`
   (`profile.example.json` beside the service shows the shape; root-owned, `chmod 600`):
   ```json
   { "version": 1, "note": "G82 2023", "commands": {
       "m1":  [ { "svc": "0xb51f", "inst": 1, "method": 30, "major": 1, "hex": "01" } ],
       "m2":  [ { "svc": "0xb51f", "inst": 1, "method": 30, "major": 1, "hex": "02" } ],
       "off": [ { "svc": "0xb51f", "inst": 1, "method": 30, "major": 1, "hex": "00" } ] } }
   ```
   (The numbers above are placeholders.) The service reads the file again within 5 s and the buttons light up.

**Do not scan method ids on a car.** A call nobody understands, sent to the drive-dynamics service, can change
stability, steering or brake settings. M1 can hold "DSC off".

## Safety and access

- The profile decides what is sent to the car, so only root can write it; the service ignores one that is not
  root-owned or is writable by others. Entries are checked (numbers and hex only, at most 8 calls of 64 bytes).
- The apps' socket (`/run/tbw-mdrive/ctl.sock`) is open to every app on the head unit and takes only: status,
  activate a setup the profile has, discovery on / off. It takes no raw calls.
- A setup the car already reports is not asked for again.
- Every request is in the journal: `journalctl -u tbw-mdrive-d`. Status: `node /var/opt/tbw-mdrive-d/current/mdrived.js status`.

## Build and test

```sh
MGU_STORE=<a clone of github.com/robertnisipeanu/mgu-store> tools/release.sh    # -> dist/release/
```

Runs the checks (the service against a stand-in for `hmictl`, the page's states, the app started against a fake
iDrive 8 HMI and renderer), builds the app and packs the catalog. Upload every file of `dist/release/` to a GitHub
release tagged `catalog`. `REPO=owner/name` sets where the catalog's download links point (default
`waliworld/MGU---MMode-Controller`). Page previews land in `dist/preview/`.

## Credits and licence

MIT ([LICENSE](LICENSE)). The app kit in `kit/` is the MGU App Kit from cauliflowermossgrape's idrive7-apps with the
iDrive 8 additions of JustAnotherPU's RideTube port (MIT, [kit/LICENSE](kit/LICENSE)). The M Drive notification
ids were first documented by IterioDev's Overlays tool. Not made or endorsed by BMW. Use at your own risk.
