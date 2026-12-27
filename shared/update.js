/**
 * What an installed Android app should do about the latest release. info: { version, shell, broken }
 * of the app; latest: the release's android.json. Returns 'none', 'pages' (can update itself) or
 * 'apk' (the Android part changed too).
 */
export function updateFor(info, latest) {
  if (!Number.isInteger(latest?.version) || !/^[0-9a-f]{64}$/i.test(latest.sha256 ?? '')) return 'none';
  // Version 1 is a build from someone's own computer.
  if (info.version <= 1 || latest.version <= info.version || latest.version === info.broken) return 'none';
  return latest.shell === info.shell ? 'pages' : 'apk';
}
