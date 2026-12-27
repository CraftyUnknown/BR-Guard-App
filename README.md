# BR Guard

Default Server URL: https://br-guard.onrender.com/

A companion for **British Railway** on Roblox. One person is the **guard**, one is the **train driver**, and both see the same live timetable. Not affiliated with Roblox or British Railway.

| | What you can do |
| --- | --- |
| **Guard** | Send "Depart" and messages to the driver, set delays, sell tickets, check tickets with the camera |
| **Driver** | See the next stations, times, delays and platforms, and get the guard's messages as flashing popups |
| **Passenger** | Follow the train live, without being able to change anything, with the information screen inside the train |
| **Dispatcher** | See several trains on the network map and message their crews |
| **On your PC** | Let the desktop app show the next station above the game, check tickets, send "Depart" when you press a key, or read the driver's screen |

It works on the website and in the Android app. The desktop app is an optional extra. Download both with the buttons on the website's start screen.

## Updates

The apps look for a new version when they start and every six hours while open.

| App | How it updates |
| --- | --- |
| **Android** | Loads the new version by itself and shows it the next time you open the app, or at once with **Restart now**. Rarely, the app file itself has to be installed again; the start screen then offers it |
| **Windows (Setup)** | Loads it in the background and installs it when you close the app, or at once with **Restart now** |
| **Windows (Portable), Mac** | Tells you about it and opens the download page |

Apps from before this feature have to be replaced by hand once.

**The desktop window stays black or empty?** Install the newest version first. If it still happens, the file `%APPDATA%\BR Guard Desktop\log.txt` says what went wrong. It stays on your computer unless you send it to someone.

## Playing together

1. **Create a room:** choose your role, photograph the game's Schedule panel or the timetable on the driver's screen (or pick a screenshot), check the stations and choose the service type. Names are compared with the game's stations: clear matches are filled in, and for the rest you get suggestions to tap. Platforms and separate arrival times on the driver's timetable are read too. Stations the train only passes are listed smaller and never become the next station.
2. **Share the room code:** tap it to show a QR code. Your partner scans it or types the code, and joins in the other role. Others can join as passengers.
3. **Tap a station** to add a delay, send "Depart", or set it as the next stop. A delay counts from that station on, never for earlier ones, and shows in orange. Passed stations keep theirs, for example "Arrived 2 min late, left on time".
4. **Check tickets** opens the camera. Recognised fields get red boxes, and the result shows below.
5. **Menu → Link PC** connects the desktop app: scan the code it shows. Guard and driver can each link their own computer.
6. **At the last station**, the driver (or the guard if there is no driver) is asked to scan the next train's timetable. It then updates for everyone.
7. **Next timetables:** scan them in advance with **Add the next train's timetable**. The first one starts by itself when the current train terminates.

The driver answers with **Ready**, **Wait** or **Problem** at the bottom of the screen or in the guard's popup.

**Before "Depart" is sent**, the app checks the doors, the signal ahead and the time. If something is wrong, it says what, and you choose **Wait** or **Depart anyway**.

**Menu → Trip report** appears once a train has terminated: stations, delays, tickets and crew as a picture to share or save.

## Departure board and passenger information

- **Departure board** on the start screen shows all listed trains at a station for the next two hours, with platform, expected time (orange if late) and calling points below the destination. It also works in full screen on a second monitor.
- A train is listed only if its crew ticks **Show this train on departure boards** when creating the room, or later in the menu. Room code and names are never shown there.
- **Connections for the guard:** from 5 minutes before the next station, a small board below it lists the trains passengers can change into there, with time, destination, platform and waiting time, ready to read out. Only listed trains are known; those that leave too early or call only where your train does are left out. It can be switched off in the settings.
- **Menu → Passenger information** shows the screen inside the train: destination, next station, platform and calling points.

## Shift planner

Plan trains for a day, scan their timetables and share the **shift code**. Everyone takes a place as guard or driver, and **Open room** starts the train with its timetable already in it. Two trains at one platform at the same time are pointed out. Taking part needs an account; looking at a shift does not.

## Account, friends and leaderboard

Optional: everything else works without one.

- **Create one** with a name and a password. There is no e-mail address; instead you get a **recovery code**, shown once, for a forgotten password. Do not use your Roblox password.
- **Statistics:** finished trips count while you are signed in: stations, punctuality, tickets. A trip counts if at least half of its planned time has really passed.
- **Friends** see which train you are on and can follow it as passengers. You can switch that off in the account's settings.
- **Leaderboard:** this week or all time, everyone or friends. You are on the public list only if you agree to it.
- **Delete account** in the settings removes your statistics, friends and planned shifts.

## Selling tickets

The guard taps **Sell ticket** and chooses the stations, single or return, class and number of passengers. There are no prices. The ticket gets a QR code that can be shown, photographed or printed.

- **Checking:** **Check tickets** recognises these codes as well as the game's own tickets. Date, stations and direction must fit the train. A ticket already used on another train shows **Check**, and a made-up or changed code shows **Invalid**.
- **Passengers** can scan the code with their own phone to see the ticket.
- **Singles** are valid on the day they are sold, **returns** also for the way back within 30 days.
- **Tickets sold** in the sale window or under **Your shift** shows and prints earlier tickets again.

**Printing on a 58 mm Bluetooth receipt printer**

| Device | How |
| --- | --- |
| **Android app** | Pair the printer in the phone's Bluetooth settings (the code is often 0000 or 1234). Tap **Print on Bluetooth printer** and choose it once |
| **Chrome on Android or a computer** | Works with printers that support Bluetooth Low Energy |
| **Printer installed on the computer** | Use **Print another way** with 58 mm paper |
| **iPhone** | Browsers there cannot reach Bluetooth printers |

The printer must understand ESC/POS, as nearly all small receipt printers do. Tickets are for the game only.

## Your shift

**Menu → Your shift** shows trains, stations, punctuality and, for the guard, checked tickets with the most common faults and a history. It includes tickets checked by the linked computer. Everything stays on your device until you start a new shift.

## Settings for this device

| Setting | What it does |
| --- | --- |
| **Notifications in the background** | Alerts arrive while another app is open or the phone is locked. The Android app shows a lasting notification with the next station while you are in a room. On an iPhone, first add the website to the Home Screen and open it from there |
| **Read aloud** | Speaks the next station, platform, delays and messages |
| **Departure countdown** | Tells the guard 30 seconds before departure (on by default) |

## Dispatcher

Choose **Dispatcher** on the start screen and add trains by their room code or QR code. Drag and zoom the map, and tap a train for its next station, delay and crew. Messages go to one train or to all of them, and guard and driver each get a full-screen alert.

Guard and driver write back with **Message dispatcher**. The message appears at the top of the dispatcher's list with a sound, to reply or confirm. If nobody dispatches the train yet, it waits until someone does.

**Conflict warning:** if two of your trains need the same platform at the same time within the next hour, including their delays, a warning appears at the top of the list with a sound, and both trains get a red ring on the map.

Positions are estimated from the timetable, the delay and the next station; they are not read from the game. The crew sees "Dispatcher watching", and the dispatcher does not see messages between guard and driver.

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
- **Skip to next station by time** (on by default) moves on once a station's departure minute, including its delay, is over. A station you set as next by hand stays until someone moves on. If a new delay puts a skipped station's departure ahead again, it becomes the next station again. Stations left with **Depart**, by hand or by the driver's PC stay behind.
- **Clock:** if the game's clock differs from UK time, tap the clock at the top and enter the game's time.

## Driver's computer

With the driver's PC linked, the "Stop at …" panel sets the next station, its arrival time, delay (from the red "Expt." time, in whole minutes, so 1¾ counts as 2), platform and clock, and skipping by time pauses. While the train stands at a station, the panel's "Depart" part gives the departure time and delay, and corrects a departure that was misread from the timetable. Stations the train only passes ("Pass") give their delay and platform the same way. "Terminate at" and "Then terminate at" are read for the last station. The panel can be anywhere on the screen. Changes you make by hand stay until the panel shows something new. A station the timetable lacks is added with its time and platform; switch that off with "Add missing stations to the timetable".

Above the stations, everyone in the room sees **Doors open** or **Doors closed**. This comes from the door button at the bottom of the driver's screen, or from the "Doors open" and "Close doors" notices while that button is not visible. Next to it, the guard always sees the **next signal** as a symbol: green, double yellow, yellow or red. Its lamps are dark while the signal is not known.

**Platform changes:** when the panel shows another platform than before, the old one is crossed out for everyone, and guard and passengers are told.

## Speed, signals and braking hint

The desktop app also reads the speed, the limit below it, the next signal and the distance to the stop from the driver's screen. They appear on the driver's phone, in the desktop app and in the overlay; the guard and dispatcher see the signal.

**Start braking** and **Brake now** are worked out from speed and distance, for the next stop and for red signals. Choose early, normal or late in the desktop app, or switch it all off. The hint is an estimate and does not know your train's brakes or gradients.

**Red signal ahead:** a large flashing warning such as "Signal FT214 - Danger (0.40 mi.)" appears above the game and on the driver's phone. The distance counts down, and it stops flashing once the train stands still. For a signal that shows only its name, the warning comes without a distance and there is no braking hint.

## Overlay

Switch it on in the desktop app to see the next station, time, delay and new alerts in a small box above the game. Clicks go through it to the game, and you can choose its place. It works while Roblox runs in a window or in its normal full screen.

## Guard's signal key

With the guard's PC linked, pressing **Z** or **Y** sends the driver "Depart" for the current station. It only counts while the Roblox window is in front and not while typing in the chat (opened with `/`). A second press within 30 seconds is ignored. The game still receives the key, and no other keys are recorded.

## How tickets are judged

1. **Scan the ticket.** If something on it is wrong, it is declined at once.
2. **Scan the fourthcard**, if the ticket lists one. The app remembers the ticket meanwhile. If the passenger has none, tap **No Fourthcard**: the ticket is declined, and with *Reject invalid tickets* switched on the computer clicks the fourthcard on the ticket as the reason.
3. **First class:** for a first class ticket ("1st") a popup asks whether the passenger is sitting in first class. **No** declines the ticket and marks the class on it.

Walking through first class, tap **First class** at the top of the scanner. While it is on, every ticket that is not for first class is declined because of its class, on the phone and on the linked computer, and first class tickets are accepted without the question. It stays on until you tap it again or the next train starts.

With *Reject invalid tickets* switched on, the computer clicks the wrong item and then **Reject Ticket** at the bottom. If the game says that a passenger does not have a ticket, it clicks **Kick Passenger off Train**.

While the guard's phone is still asking for a fourthcard or about first class, the computer waits. With the scanner open, it gives the phone up to 8 seconds to check a ticket that needs a fourthcard.

**Left for you:** if the computer is not certain about a ticket, or phone and screen disagree, a popup on the guard's phone asks. Accept the ticket, or tap what to decline it for, and the computer clicks that item and the button. Only what is switched on under *Click for me* is offered.

Ticket types follow the clock, unless the game's info panel shows otherwise: *Off-Peak* before 06:00 and from 09:30, *Super Off-Peak* 10:00 to 15:30 and 19:30 to 04:30, both all day at weekends, *Anytime* always, and *Advance* at any time but only on its date.

**Menu → Scan history** lists the checked tickets with the camera's pictures, all details and the reason. Everything read is outlined on the picture, and what is wrong is filled and named, as in the live scan. It stays on your device; starting a new shift clears it.

On paper tickets the small words above the date decide: *Date of Travel* is the day it is for, *Valid until* the last day. If they cannot be read, the app asks instead of declining.

A smartcard's *Ticket Details* can be scanned from close up; they need not be in view as a whole with the card, only their row names.

If the ticket and the fourthcard are in view together, both are checked in one go.

| Result | Meaning |
| --- | --- |
| **Valid** | Every field was read and is fine |
| **Invalid** | Type not allowed now, wrong or expired date, stop not on this train, already passed or still ahead, wrong direction, expired, wrong or missing fourthcard |
| **Fourthcard** | The ticket is read; its fourthcard comes next |
| **Check** | A person should look: smartcard not scanned, return dated before today, or a station name that is nearly right |
| **Scanning** | Something has not been read yet; it is never called valid in this state |

Allowed ticket types and today's date come from the info panel at the bottom right of the game when the camera sees it. You can also tap the ticket types at the top of the scanner.

It cannot tell whether the photo on a fourthcard matches the passenger. The rules were worked out from screenshots, not from official documentation.

## Automatic clicking

Off by default and off again after every start. It only clicks when the green *Accept Ticket* button is on screen, the result is certain, and the ticket has not changed since it was read. Every ticket that opens on the screen is checked and answered by itself; the phone is only needed for what the computer cannot know, such as *No Fourthcard*. If you prefer, choose *Only when the phone has checked a ticket*. **F8** stops it at once.

> Roblox and the game may treat automated clicks as cheating. Using this can get your account banned. That risk is yours.
