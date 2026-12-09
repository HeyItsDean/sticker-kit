// One number for every platform. `scripts/set-version.mjs` keeps the other files in step with it.
import pkg from '../package.json';

export const APP_VERSION: string = pkg.version;
