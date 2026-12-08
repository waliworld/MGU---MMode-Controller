TBW M Setup - PC tool
TunedByWali / TBW Performance

Runs the M Setup checks and the send test on a rooted BMW head unit (iDrive 7 / 8) from a laptop.

You need
  - Python 3.8 or newer (python.org; on Windows tick "Add python.exe to PATH")
  - the OpenSSH client (built into Windows 10 and 11)
  - root's private SSH key for the head unit
  - the laptop on the car's Wi-Fi hotspot (head unit 172.16.222.97) or on ENET

Start
  Windows: double-click run.bat          Other: python3 tbw_msetup_pc.py

Buttons
  Test connection     what the head unit is and what is installed. Reads only.
  Scan car            which M Drive fields the head unit can write. Reads only. Works without the M Setup
                      service and on iDrive 7. Saves a report folder on this PC: send that folder.
  Service status      what the M Setup service reports (iDrive 8, service installed).
  Record M buttons    records what the car sends when M buttons are pressed.
  iDrive 7 messages   the M Setup messages the iDrive 7 app kept: how this car names M1 / M2.
  Show test command   what a send test would use. Sends nothing.
  Save test command   saves it as this car's profile. NOT tested on a car. Sent only while the car stands.
  Remove profile      undoes that.
  M1 / M2 / Off       asks the car through the service, like the buttons on the car's screen. Parked, in P,
                      nobody near the car: an M setup can switch the stability control off.

Reports are saved under your user folder in TBW-MSetup-reports.
Keep every file of this folder together.
