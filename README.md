# BR Guard

A companion for **British Railway** on Roblox. One person joins a room as **guard**, one as **train driver**, and both see the same live timetable. Not affiliated with Roblox or British Railway.

| Part | What it does | Where |
| --- | --- | --- |
| Website | Everything for guard and driver, on any phone or computer | `web/`, served by `server/` |
| Android app (APK) | The same, with faster on-device text reading (ML Kit) | `android/` |
| Desktop companion | Links to the guard's phone by QR code, checks the ticket on screen and can click for you | `desktop/` |

## 1. Put the website online

The website and the rooms run on one small Node server. All parts need its address. Live camera scanning needs **https**, which a host like Render provides.

- **Render (free plan):** New → Blueprint → choose this repository. It reads `render.yaml`. The free plan sleeps when unused, so the first visit can take a minute, and rooms are lost when it restarts.
- **Docker:** `docker build -t br-guard . && docker run -p 8080:8080 -v brguard:/data br-guard`
- **Your own computer:** `npm ci && npm run build && npm start`, then open <http://localhost:8080>

## 2. Get the apps

Every push builds them: **Actions → Build apps → latest run → Artifacts**. Pushing a tag such as `v1.0.0` also creates a release, including the Mac version.

Under **Settings → Secrets and variables → Actions → Variables**, add `SERVER_URL` (for example `https://br-guard.onrender.com`) to build the address into the apps. Without it, each app asks for the address on first start.

- **APK:** allow installing from unknown sources. It is signed with a temporary debug key, so uninstall the old version before installing a new one.
- **Windows / Mac:** the apps are not code-signed, so the system warns on first start. On a Mac, allow *Screen Recording* and *Accessibility*.

## 3. Use it

1. **Create a room:** choose your role, photograph the Schedule panel (or pick a screenshot), check the stations, choose the service type.
2. **Share the room code** with your partner.
3. **Tap a station** to add delay (−5, −1, +1, +5 or custom), send "Depart", or set it as the next stop. A delay moves every remaining station and shows in orange.
4. **Check tickets** opens the camera. Fields it recognises get red boxes, and the result shows below.
5. **Link PC** scans the QR code in BR Guard Desktop.

### How tickets are judged

| Result | Meaning |
| --- | --- |
| **Valid** | Every field was read and is fine |
| **Invalid** | Type not allowed now, wrong or expired date, stop not on this train, already passed or still ahead, wrong direction, expired or wrong fourthcard |
| **Check** | A person should look: smartcard not scanned, required fourthcard not seen, return dated before today, or a station name that is nearly right |
| **Scanning** | Something has not been read yet; it is never called valid in this state |

Allowed ticket types and today's date come from the info panel at the bottom right of the game when the camera sees it. You can also tap the ticket types at the top of the scanner.

It cannot tell whether the photo on a fourthcard matches the passenger, or whether they sit in the right class. The rules were worked out from screenshots, not from official documentation. They live in `validateTicket` in `shared/ticket.js`.

### Automatic clicking

Off by default and off again after every start. It only clicks when the green *Accept Ticket* button is on screen, the result is certain, and the ticket has not changed since it was read. **F8** stops it at once.

> Roblox and the game may treat automated clicks as cheating. Using this can get your account banned. That risk is yours.

## Development

```
npm ci && npm run assets
npm run dev                    # website on :5173, rooms on :8080
npm test
cd desktop && npm ci && npm start
npm run android:sync           # then open android/ in Android Studio
```

`shared/` holds the logic used everywhere: reading timetables and tickets, judging them, choosing a click. `test/fixtures` is text-reader output captured from real game screens.
