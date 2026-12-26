# Hosting, building and development

## Put the website online

The website and the rooms run on one small Node server. All parts need its address. Live camera scanning needs **https**, which a host like Render provides.

- **Render (free plan):** New → Blueprint → choose this repository. It reads `render.yaml`. The free plan sleeps when unused, so the first visit can take a minute, and rooms are lost when it restarts.
- **Docker:** `docker build -t br-guard . && docker run -p 8080:8080 -v brguard:/data br-guard`
- **Your own computer:** `npm ci && npm run build && npm start`, then open <http://localhost:8080>

## Download buttons

The website offers the Android and Windows apps from the latest GitHub release. While the repository is private, the server needs an environment variable `GITHUB_TOKEN`: a fine-grained personal access token for this repository only, with **Contents: read-only**. Visitors never see it. Without a release or token, the buttons say "Not available yet".

## Notifications

Browsers get background notifications through their maker's push service. This needs **https** and a key pair, which the server makes by itself and keeps next to its room data. On hosts that lose their files at a restart, such as Render's free plan, set `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` to keep it (`npx web-push generate-vapid-keys` prints a pair). Otherwise browsers register again when they next open their room. The Android app needs none of this: it keeps its own connection open.

## Sold tickets

The server signs every ticket guards sell. Set `TICKET_SECRET` to a long random text, so that tickets stay valid when the server loses its files, as on Render's free plan. `render.yaml` creates it for services set up as a Blueprint. Without it, the server makes up a secret and keeps it next to its room data. Which tickets were already used is kept there too.

## Build the apps

Every push builds them: **Actions → Build apps → latest run → Artifacts**. For a release, open **Releases → Draft a new release** on GitHub, enter a new tag such as `v1.0.0` on `main` and publish it. The apps, including the Mac version, are attached once they are built. To add or replace the apps of an existing release, open **Actions → Build apps → Run workflow** and enter its tag.

Under **Settings → Secrets and variables → Actions → Variables**, add `SERVER_URL` (for example `https://br-guard.onrender.com`) to build the address into the apps. Without it, each app asks for the address on first start.

- **APK:** allow installing from unknown sources. It is signed with a temporary debug key, so uninstall the old version before installing a new one.
- **Windows / Mac:** the apps are not code-signed, so the system warns on first start. On a Mac, allow *Screen Recording* and *Accessibility*.

## Development

```
npm ci && npm run assets
npm run dev                    # website on :5173, rooms on :8080
npm test
cd desktop && npm ci && npm start
npm run android:sync           # then open android/ in Android Studio
```

`shared/` holds the logic used everywhere: reading timetables, tickets and the driver's panel, judging tickets, choosing a click. `test/fixtures` is text-reader output captured from real game screens.
