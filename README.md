# BR Guard

Default Server URL: https://br-guard.onrender.com/

A companion for **British Railway** on Roblox. One person is the **guard**, one is the **train driver**, and both see the same live timetable. Not affiliated with Roblox or British Railway.

| | What you can do |
| --- | --- |
| **Guard** | Send "Depart" and messages to the driver, set delays, check tickets with the camera |
| **Driver** | See the next stations, times, delays and platforms, and get the guard's messages as flashing popups |
| **Passenger** | Follow the train live, without being able to change anything |
| **On your PC** | Let the desktop app check tickets, send "Depart" when you press a key, or read the driver's screen |

It works on the website and in the Android app. The desktop app is an optional extra. Download both with the buttons on the website's start screen.

## Playing together

1. **Create a room:** choose your role, photograph the game's Schedule panel (or pick a screenshot), check the stations and choose the service type.
2. **Share the room code** with your partner, who joins in the other role. Others can join as passengers.
3. **Tap a station** to add a delay, send "Depart", or set it as the next stop. A delay counts from that station on, never for earlier ones, and shows in orange.
4. **Check tickets** opens the camera. Recognised fields get red boxes, and the result shows below.
5. **Link PC** connects the desktop app: scan the code it shows. Guard and driver can each link their own computer.
6. **At the last station**, the driver (or the guard if there is no driver) is asked to scan the next train's timetable. It then updates for everyone.

## Server

The button on the start screen shows whether the server is online and how fast it answers. Tap it to enter another address, test it and save it on this device. Guard and driver must use the same server.

| Status | Meaning |
| --- | --- |
| **Online** | Ready to play |
| **Waking up** | The server was asleep; this can take up to a minute |
| **Online, different version** | Server and app do not match, so some things may not work |
| **Offline** | Nothing answers; check the address and your connection |

## Times and skipping stations

- **Your time zone:** the game runs on UK time. The room keeps game times, and each device shows them in its own time zone. Only the timetable editor shows them as the game does.
- **Skip to next station by time** (on by default) moves on once a station's departure minute, including its delay, is over. A station you set as next by hand stays until someone moves on.
- **Clock:** if the game's clock differs from UK time, tap the clock at the top and enter the game's time.

## Driver's computer

With the driver's PC linked, the panel at the bottom right of the game ("Stop at …") sets the next station, delay, platform and clock, and skipping by time pauses. Changes you make by hand stay until the panel shows something new. Station names must match the room's timetable.

## Guard's signal key

With the guard's PC linked, pressing **Z** or **Y** sends the driver "Depart" for the current station. It only counts while the Roblox window is in front and not while typing in the chat (opened with `/`). A second press within 30 seconds is ignored. The game still receives the key, and no other keys are recorded.

## How tickets are judged

| Result | Meaning |
| --- | --- |
| **Valid** | Every field was read and is fine |
| **Invalid** | Type not allowed now, wrong or expired date, stop not on this train, already passed or still ahead, wrong direction, expired or wrong fourthcard |
| **Check** | A person should look: smartcard not scanned, required fourthcard not seen, return dated before today, or a station name that is nearly right |
| **Scanning** | Something has not been read yet; it is never called valid in this state |

Allowed ticket types and today's date come from the info panel at the bottom right of the game when the camera sees it. You can also tap the ticket types at the top of the scanner.

It cannot tell whether the photo on a fourthcard matches the passenger, or whether they sit in the right class. The rules were worked out from screenshots, not from official documentation.

## Automatic clicking

Off by default and off again after every start. It only clicks when the green *Accept Ticket* button is on screen, the result is certain, and the ticket has not changed since it was read. **F8** stops it at once.

> Roblox and the game may treat automated clicks as cheating. Using this can get your account banned. That risk is yours.
