/**
 * Build-time stub for h3-js. three-globe imports it only for the hexbin and
 * hexed-polygon layers, which Country Tracker does not use. Aliasing it here
 * removes ~1 MB of JavaScript from the offline bundle. Calling these throws so
 * any accidental use of hex layers is caught immediately.
 */
const unsupported = (name: string) => () => {
  throw new Error(`h3-js.${name} is not bundled (hex layers are not used by Country Tracker).`);
};
export const latLngToCell = unsupported('latLngToCell');
export const cellToLatLng = unsupported('cellToLatLng');
export const cellToBoundary = unsupported('cellToBoundary');
export const polygonToCells = unsupported('polygonToCells');
