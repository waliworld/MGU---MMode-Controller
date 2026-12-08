# What MGU Styles knows about the M buttons

*How an iDrive 7 (MGU) head unit hands the M setup and the M buttons to apps: what the MGU Styles project has learned, written for TBW M Setup, which helps M cars whose steering-wheel M buttons are broken. Facts as of MGU Styles 3.17.4.*

> **MGU Styles only reads.** It has never sent, set or activated an M mode or any other vehicle setting. It contains no code that writes to these services. Everything below about *reading* comes from MGU Styles' code, its changelog and photos from cars. Everything about *activating* an M mode is **unknown** to us.

Labels used below:
- **[CAR]** seen on a real car running MGU Styles (user reports or photographs).
- **[3RD]** a fact from a public third-party project's notes; not verified by us.
- **[ASSUMED]** our reading or inference; not verified.

## 0. How this fits TBW M Setup

TBW M Setup works on iDrive 8 through raw SOME/IP (service `0xB51F`, notifications `0x8018` and `0x8001`, through
`hmictl`). MGU Styles works on iDrive 7 MGU units through BMW's app framework, which names services and fields
instead of numbering them. The two views meet like this:

- **Same direction of travel.** Everything MGU Styles has seen agrees with this repository's README: the head unit
  is *told* the M setup, it does not *make* it. The fields are named `controlDisplay…` and `dataDisplay…`, the
  steering-wheel press arrives as an event after the fact, and the Driving Experience message (FES) does not follow
  M1/M2 at all on an M car (section 2.3). Nothing seen so far is a control path.
- **Probably the same service** [ASSUMED]. iDrive 7's `de.bmw.infotainment.misc.MDrive` is very likely the service
  iDrive 8 tools see as `0xB51F`. Its field `controlDisplayMSystems` (section 2.1) behaves like the `0x8001` frames
  in the README: one message per M-button action, not a state. Nobody has matched them byte for byte.
- **A safe lead for the activation command.** On an iDrive 7 unit the catalog
  `/etc/oap/someip/someip-interfaces.json` lists, for each named interface, its fields with their access flags
  (`r` getter, `s` notifier, `w` setter), its methods and its events (section 4). Reading that file is harmless. A
  setter (`w`) or a method on `de.bmw.infotainment.misc.MDrive`, or a related interface, is the first thing to look
  for, before any call is tried on a car. Where iDrive 8 keeps its catalog is not known to us.
- **A status fallback for cars without `0x8018`.** On an X5 M (F95) no M Setup message MGU Styles recognises
  arrived, but the engine mode reported SPORT / SPORT_PLUS with the M setups and naming M1/M2 from that matched the
  car (sections 2.3 and 3). On a G80 M3 the same rule failed once, because an M1 set up with Sport Plus reads as
  M2. Use it only as a hint, and say so on the page.
- **An iDrive 7 port** could read the setup with the app framework's own subscribe (section 1) instead of
  `hmictl`, and needs no root for reading. Sending would still need whatever the activation turns out to be.

---

## 1. The platform and how an app reads vehicle data

- On the MGU the vehicle data comes as **SOME/IP services**, reached from Node through the native module `someip` (`require('someip')`). Node on the unit is version 8.
- An app lists the services and fields it wants in its manifest (`proxies`). At install, BMW's own generator, run from MainApp's AppManagement bundle, turns that list into per-app interface configs (`oap_<uid>/someipInterfaces/<iface>.json`). It checks them against the unit's master catalog, **`/etc/oap/someip/someip-interfaces.json`**.
- **The installer refuses the whole app** if a single requested field, access, method, event or instance is missing from that unit's catalog. MGU Styles' build therefore removes what the unit lacks and drops interfaces marked optional (`kit/tools/build.py` `fit_to_unit`, lines 381-478).
- **Access flags per field:**

  | Flag | Means | Needed for |
  |---|---|---|
  | `r` | getter | `getValue` |
  | `s` | notifier | `subscribe`: the car tells changes |
  | `w` | setter | `setValue` |

  MGU Styles only ever asks for `r` and `s`. See `kit/tools/build.py` lines 302-319 (manifest) and 441-449 (access check).
- **Reading, as MGU Styles' kit does it** (`kit/runtime/signals.js`):
  1. `someip.buildProxy(cfg, '1')` then `.init()`.
  2. `proxy.subscribeToAvailability(fn)`.
  3. `proxy.subscribe({ name: field, onReceive: fn })`.
  4. `proxy.getValue(field, 3000)`, only for fields with a getter.

  The kit also has `setValue(field, value)` and `callMethod(method, params)`, the latter used only for the read-only diagnostic link.
- **Call the native binding one call at a time**, each from a fresh `setImmediate` tick. Inline calls next to the SDK's own traffic deadlock the main thread (`kit/runtime/signals.js` lines 24-54).
- **Value shapes:** a field arrives as a JS object of named members. An enum can come as its **name** (`"SPORT_PLUS"`), its **wire number** (`3`), or **`{ name, value }`**. Handle all three.

## 2. The services and fields that carry the drive mode and M mode

All use instance `"1"`.

### 2.1 `de.bmw.infotainment.misc.MDrive`, field `controlDisplayMSystems` (the M Setup message)

MGU Styles asks for it with `s` only: notify, no getter. It arrives only when the car changes something. Until the first change after start nothing is known, and MGU Styles' page shows "not said yet - press M1 or M2".

| Member / content | Values | Status |
|---|---|---|
| `controlDisplayEngineMode` | `KOMFORT`/1, `SPORT`/2, `SPORT_PLUS`/3 | Read by public apps [3RD]. Seen by name as "EngineMode" on a 2022 G80 M3 [CAR]. |
| M-button panel: the **sixth member** of the message | 5 `M1_AKTIV`, 6 `M1_NICHT_AKTIV` (M1 not active), 7 `M2_AKTIV`, 8 `M2_NICHT_AKTIV`; "nothing again a moment later", i.e. momentary, back to a rest value | From notes of a **G82**'s frames in a public project [3RD]. **Never seen by MGU Styles on a car.** The member's real name is unknown. |
| Members seen on a 2022 G80 M3 (RWD), photographed from MGU Styles' page with the `controlDisplay` prefix stripped | ASRMode, DrivingMode, ListDrivingMode, CID, EPASMode, ElectronicDamperControlMode, EngineMode | [CAR]. Values not recorded except ASRMode = `SIGNAL_UNBEFUELLT` (unfilled) while DSC was on. Nothing about xDrive on a RWD car. The page showed "the M modes (ASR, dampers, steering, engine), not the button". |
| Drive (4WD / 4WD SPORT / 2WD) | Searched for by words in any member | [ASSUMED]. Never confirmed. |

Two consequences:
- The "sixth member" is a position in the object as the binding hands it over. On the G80 member list above, the sixth would be ElectronicDamperControlMode. So **do not rely on position**. Log the whole message with its key order.
- The panel is an **event**: it says which button turned on or off. It is not a state.

### 2.2 `de.bmw.infotainment.misc.MDrive`, field `dataDisplayGearbox`

- Flag `s`. Member `displayProgramGearbox`: 0 `DUNKELSCHALTUNG` (D), 1 `S_MINUS_PROGRAMM` (S), 2 `M_MINUS_PROGRAMM` (M).
- Source: [3RD], a public app that reads it.

### 2.3 `de.bmw.infotainment.drivingexcitement.FES` (Driving Experience)

- Fields `statusFESVehicleDynamicSwitchHMI` and `statusSwitchDriveDynamicSport2` (the latter carries boost too and is sent with every boost change). MGU Styles asks for both with `rs` and re-reads them every 500 ms.
- Member `actualValueModeDrivingExperience`. Names MGU Styles maps:
  - `SPORT_DYNAMIC`, `SPORT_EXPERT` (as Sport Plus), `SPORT_INDIVIDUAL`
  - `COMFORT`, `COMFORT_PLUS`, `COMFORT_INDIVIDUAL`
  - `ECO_PRO_EFFICIENT`, `ECO_PRO_PLUS`, `ECO_PRO_INDIVIDUAL`
  - `ADAPTIVE`, `BOOST`
  - and patterns for TRACK/RACE and TRACTION/DTC/DSC_OFF.
- **On an M car this message kept saying COMFORT while M1/M2 was active** [CAR, 0.12.7 user report: "the theme changes from comfort to sport if you click m1 but then even though in m1 or m2 it goes back to comfort on the cluster"].
- On an **X5 M (F95)** the M setups' engine modes appear to show up here as SPORT / SPORT_PLUS, and that car appears to send no M Setup message MGU Styles recognises. This is [ASSUMED from behaviour]: naming M1/M2 from the engine mode alone "work[ed] correctly" there [CAR, user report].

### 2.4 Useful companions

| Service / field | Use |
|---|---|
| `de.bmw.infrastructure.VehicleCondition` / `VehicleCondition`, member `statusConditionVehicle` | 5 WOHNEN (on, not drive-ready), 7 ignition, 8 readiness starting, **10 FAHREN (drive-ready)**, 12 readiness ending |
| `de.bmw.infotainment.vehicle.Vehicle2` / `statusCarSpeed2`, member `speedVehicleCentreOfGravity` | Speed: raw / 64 = km/h; 25601 and up invalid |
| `de.bmw.infrastructure.VehicleInformation` / `DataPowerTrain2`, member `statusGearSelectionDrive` | N 1, R 2, P 3, N-or-P 4, gears 5-13 |

## 3. What MGU Styles has seen on real cars, and what it has not

**Seen [CAR]:**
- G80 M3: the M Setup message arrives, with the members listed above.
- An M car keeps FES at COMFORT while in M1/M2.
- On a G80 M3 RWD, an M1 set up with the engine in Sport Plus had its engine mode reported as Sport Plus. This is why naming buttons from the engine mode is unreliable.
- On an X5 M, naming M1/M2 from SPORT/SPORT_PLUS matched the car.

**Not seen:**
- The M1/M2 panel values on any car.
- The order and timing of messages after a press.
- What any model sends when the active M button is pressed again (turning the M mode off). [3RD] says the panel reports `M1_NICHT_AKTIV` / `M2_NICHT_AKTIV`.
- Whether pressing M1 while in M2 also sends `M2_NICHT_AKTIV`.
- Anything from F90/F92 (M5/M8), F96 (X6 M), F97/F98 (X3 M/X4 M) or G87 (M2).

## 4. What we do NOT know (read carefully)

- **How to send or activate M1/M2.** MGU Styles never does it and has never looked.
- Whether *any* head-unit service accepts such a request.
- The fields we read are named `controlDisplay…` / `dataDisplay…`. That *suggests* [ASSUMED] the head unit and cluster are **told what to display**, and are not the control path. The steering-wheel buttons may reach the drive-dynamics units without passing through the head unit at all.
- Whether the unit catalog lists methods, setters or events on `de.bmw.infotainment.misc.MDrive` or a related service. **Read** the catalog first: `/etc/oap/someip/someip-interfaces.json` -> `interfaces["de.bmw.infotainment.misc.MDrive"]`, its fields (getter/notifier/setter), methods and events. Reading it is safe; calling or setting is not known to be.
- The latency between a press and the notification.

## 5. Where it lives in MGU Styles

For whoever has the MGU-Styles repository. Paths are relative to it; line numbers are as of 3.17.4 and drift.

**Declared signals**
- `src/car/vehicle.js` 20-82 (FES 57-63, MDrive 64-69)
- `tools/stage-app.js` 172 (copied into the manifest)

**Decoding**
- `src/car/vehicle.js`:
  - 151-155: name/number helpers
  - 188-208: FES mode names
  - 209-225: gearbox programme
  - 227-231: engine mode
  - 233-283: drive and DSC by member names
  - 285-309: the M panel constants and notes
  - 310-365: `wordOf`, `mChangeOf`, `mSetupOf`
  - 741-761: FES ignored once M Setup is heard
  - 776-802: `mPanel` and `mKeyNow` (button held, rest-then-change rule, 3 s settle, 1 s leave)
  - 829-834: reset when parked
  - 875-909: decode for FES and MDrive
  - 1003-1013: output
  - 1083-1094: page and log helpers

**Naming M1/M2 for display**
- `src/engine/state.js` 36-60 and 228-236
- `src/theme/palette.js` 75-78 and 576-581
- Settings in `app/app.base.json` 621-682

**"Is an M car"**
- `src/geometry/panel.js` 215-253 (profile flag)
- `src/car/autosetup.js` 69 and 109-135: VIN maker codes WBS / 5YM / 3MF plus the engine unit answering

**Subscription plumbing**
- `app/entry.js` 44-61 (poll periods) and 179-262 (subscribe)
- `kit/runtime/signals.js` 24-137
- `kit/tools/build.py` 302-319 and 381-478

**Logging and the page row**
- `src/car/main.js` 1316-1317: "M Setup says: …", logged on every change
- `src/car/main.js` 1856-1872: CLUSTER page row

**Read-only diagnostic gate**
- `kit/runtime/readonly-diag.js` 1-40: only 0x22, 22 F1 50, OBD 01/09

**Models of the M path (tests, not car data)**
- `test/track.test.js` 2707-2930
- `test/vortex.test.js` 300-345

**Car test checklists (no results recorded)**
- `docs/IN-CAR-TEST.md` rows T45, T56, M9, M10, M14

## 6. Cautions

- **M modes change real vehicle behaviour:** DSC/MDM (traction), M xDrive 2WD (allowed only with DSC off), dampers, steering, engine and gearbox response. A wrong or repeated write could change stability control while driving.
- **Read first.** For every model, log the full message, the key order and millisecond timestamps for each press, release and toggle-off. Build only on what the logs show.
- **Anything that writes** must be tested with great care:
  - on a stationary car in a safe private place, in P;
  - with a way to undo it;
  - never on a public road first;
  - rate-limited and idempotent;
  - refused while moving;
  - with clear on-screen confirmation.
  Consider warranty, legal and insurance implications.
- **Use facts only from third-party projects.** MGU Styles takes facts from public projects' notes and uses none of their code. Respect their licences.
- **Do not poll notify-only fields** with `getValue`. With no getter, each read is held open until it times out.
- **Declare optional interfaces carefully.** A field or access the unit lacks makes BMW's installer refuse the whole app.
- **Do not trust member positions**, and do not trust a value that never changes (a number that sits at 5-8 is not a press).

## 7. Sources (public, facts only)

- **IterioDev/car-apps**: notes of a G82's M-panel values.
- **cauliflowermossgrape/idrive7-apps**: the MGU App Kit; the gearbox programme field.
- **Vizualyse/idrive-apps**: vehicle-signals notes.
- **ZEKAI-Design/ID7-Cluster-Themes** and **ALMSTRA/idv7lol**: field names, invalid markers and scalings, checked by those projects against an F98 X4 M Competition's SOME/IP catalog.

MGU Styles' own `CHANGELOG.md` entries:

| Version | Content |
|---|---|
| 0.12.7, 0.13.2, 0.14.1 | Early M car reports |
| 3.7.3 | M Setup row added |
| 3.9.12, 3.9.13 | Panel reading; M1 shown as M2 on a G80 RWD |
| 3.10.18 | Never worse than the engine mode alone |
| 3.16.2, 3.16.3, 3.16.9, 3.17.0 | G80 M3 photographs and DSC |
