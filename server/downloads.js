/** File in the latest GitHub release -> its name on this site: /download/<key> */
const FILES = { android: 'BR-Guard.apk', windows: 'BR-Guard-Desktop-Setup.exe' };
const FRESH = 5 * 60_000;

/**
 * Hands out the apps from the latest release. The repository is private, so GitHub only gives
 * them to a server that holds a token; visitors get a short-lived link and never the token.
 */
export class Downloads {
  constructor({ repo = 'CraftyUnknown/BR-Guard-App', token = '', fetch = globalThis.fetch, now = Date.now } = {}) {
    Object.assign(this, { repo, token, fetch, now });
    this.release = { at: -Infinity, version: null, assets: {} };
    this.loading = null;
  }

  #get(url, accept) {
    return this.fetch(url, {
      headers: { accept, 'user-agent': 'br-guard', ...(this.token && { authorization: `Bearer ${this.token}` }) },
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
  }

  async #latest() {
    if (this.now() - this.release.at < FRESH) return this.release;
    this.loading ??= (async () => {
      let { version, assets } = this.release;
      try {
        const res = await this.#get(`https://api.github.com/repos/${this.repo}/releases/latest`, 'application/vnd.github+json');
        if (res.ok) {
          const data = await res.json();
          version = data.tag_name;
          assets = Object.fromEntries(Object.entries(FILES).flatMap(([key, name]) => {
            const asset = data.assets.find((a) => a.name === name);
            return asset ? [[key, asset.url]] : [];
          }));
        } else if (res.status === 404) {
          version = null; // no release yet, or no access to it
          assets = {};
        } else console.error('Could not look up the latest release:', res.status);
      } catch (err) {
        console.error('Could not look up the latest release:', err.message);
      }
      this.release = { at: this.now(), version, assets };
      this.loading = null;
      return this.release;
    })();
    return this.loading;
  }

  async list() {
    const { version, assets } = await this.#latest();
    return { version, ...Object.fromEntries(Object.keys(FILES).map((key) => [key, key in assets])) };
  }

  /** A link the visitor can download from, or null. */
  async link(key) {
    const { assets } = await this.#latest();
    if (!Object.hasOwn(assets, key)) return null;
    const res = await this.#get(assets[key], 'application/octet-stream');
    return res.headers.get('location');
  }
}
