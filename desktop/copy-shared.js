import { copyFileSync } from 'node:fs';

// The packaged app only holds this folder, so the part main.js shares is copied into it.
copyFileSync(new URL('../shared/signal.js', import.meta.url), new URL('./build/signal.js', import.meta.url));
