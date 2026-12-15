// The app's own version, as opposed to the firmware version the garden
// reports. app.json is what the builds take their version from.
import config from '../app.json';

export const APP_VERSION = config.expo.version;
