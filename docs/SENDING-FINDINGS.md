# Can the head unit send M1 / M2? What the sources say

*Written 2026-12-08 for TBW M Setup. Facts from public repositories, read but not tested on a car unless marked.*

## Short answer

No published source contains a command that activates M1 / M2, from the head unit or from a diagnostic tool. Two
things can still be tried safely, and the service now does the first one in one command (`mdrived.js propose`).

## What "sending the message we receive" means on this head unit

The M setup arrives as a SOME/IP **notification** of the M Drive service (`0xB51F`): `0x8018` (state, byte 0 =
0 none / 1 M1 / 2 M2) on newer software, `0x8001` (one frame per M button action) on older.

A client cannot send a notification back. It can only call the field's **setter**, a method with its own number.
SOME/IP does not list those numbers; the head unit's catalog (`/etc/oap/someip/someip-interfaces.json`) does.
So the test is:

1. `node mdrived.js catalog`: does the state field have a setter?
2. If yes, `node mdrived.js propose --write`: writes a test profile that calls that setter with the car's own
   last frame and byte 0 changed to 1 / 2 / 0. The profile is marked `"untested": true`, so the service sends it
   only while the car stands (a speed reading under 3 s old and under 1 km/h).
3. Press M1 on the M Setup page. The page says whether the car reported M1 afterwards.

If the field has no setter, this route is closed: the head unit is only told the M setup.

The older button frames (`0x8001`) carry the whole configuration of the setup they apply, so a request would have
to be built from a recording of a car with working buttons (README, "Finding the command"). Not proposed
automatically.

## Where the M buttons really go (emdzej/ediabasx-docs-sgbd, one of gediz/bmw-unified-db's sources)

- **The Body Domain Controller reads the buttons.** `BDC_G05` and `BDC_G11` have the data identifier `0xD26D`
  `LENKRAD_LRE_M_TASTER` with results `STAT_TASTER_M1_EIN` / `STAT_TASTER_M2_EIN` (0 not pressed, 1 pressed,
  0xFF invalid / not fitted) and a fault `STAT_M_TASTER_FEHLER` (held down, open circuit, short to ground).
- **It is read-only there.** The listed service is `22` (read). BDC_G05 describes it as "status query or control",
  but no write (`2E`) or actuator (`2F`) service is listed for it in this data.
- **The engine unit only counts.** `DME8FF` (S58) has `0x40EE` `MDRIVE2_STATISTIK`: how often M1 / M2 were
  activated. Read-only.
- **Nothing found** in the 1,915 documented units that activates an M setup by a diagnostic job.

What this is good for: a workshop check. Reading `0xD26D` from the BDC (address `0x40`) tells whether the car
sees the buttons at all, and whether it reports them as not fitted (a conversion) or faulty (broken wheel).
Not built yet.

## Other repositories looked at

- **clucraft/Boostline**: an engine logger over ENET / WiFi adapters (B58, S58 ...). Nothing about M setups.
- **rishik250809/bmwccids-to-bytes**: shows check-control texts on a bench cluster through CAN `5C0`. Nothing
  about M setups, and the head unit has no CAN interface.
- **IterioDev/car-apps**: its Comfort tool reaches other control units from the head unit, by UDS through the
  diagnostic gateway (service `0xF8A6`). So a diagnostic request from the head unit is possible in principle; what
  is missing is a job that does the activation. Its tools and `hmictl` are iDrive 8 only.

## iDrive 7

The service in this repository cannot run on iDrive 7: it speaks through `hmictl`, which exists for iDrive 8
only. An iDrive 7 version has to use BMW's app framework instead (docs/MGU-STYLES-M-BUTTON-NOTES.md, section 1):
reading needs no root there; sending needs the same thing as here, a setter or method in that unit's catalog. The
first step is the same file from an iDrive 7 M car:

```sh
scp root@<head unit>:/etc/oap/someip/someip-interfaces.json id7-catalog.json
```

## If neither route works

Then the request cannot come from the head unit, and what remains is hardware: the wheel's button module, its
wiring to the BDC, and the BDC's coding for the M buttons (conversions).
