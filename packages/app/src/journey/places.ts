// Naming and finding places. Names and flags come from the browser's own region data; shapes come from world.json.

/** Places too small for the 1:110m map. They still count and show as a pin, just without an outline. */
export const SMALL_PLACES: readonly (readonly [string, number, number])[] = [
  ['SG', 103.8, 1.35], ['HK', 114.17, 22.32], ['MO', 113.55, 22.2], ['MT', 14.4, 35.9], ['MU', 57.55, -20.3],
  ['BH', 50.55, 26.05], ['CV', -23.6, 15.1], ['MV', 73.5, 3.2], ['LI', 9.55, 47.15], ['MC', 7.4, 43.74],
  ['AD', 1.55, 42.55], ['SM', 12.45, 43.94], ['VA', 12.45, 41.9], ['BB', -59.55, 13.2], ['LC', -61, 13.9],
  ['GD', -61.7, 12.1], ['AG', -61.8, 17.1], ['KN', -62.75, 17.35], ['VC', -61.2, 13.25], ['DM', -61.35, 15.4],
  ['FM', 158.2, 6.9], ['PW', 134.5, 7.5], ['MH', 171, 7.1], ['WS', -172.1, -13.8], ['TO', -175.2, -21.2],
  ['KI', 173, 1.4], ['TV', 179.2, -8.5], ['NR', 166.9, -0.5], ['SC', 55.5, -4.65], ['KM', 43.35, -11.7],
  ['ST', 6.6, 0.3], ['FO', -6.9, 62], ['GI', -5.35, 36.14], ['AW', -70, 12.5], ['CW', -69, 12.2],
  ['PF', -149.4, -17.7], ['GU', 144.8, 13.45], ['BM', -64.75, 32.3], ['KY', -81.25, 19.3], ['JE', -2.13, 49.2],
  ['IM', -4.55, 54.2], ['GG', -2.58, 49.45], ['VI', -64.9, 18.35],
];

let names: Intl.DisplayNames | null | undefined;

/** The country's name in the person's language. Falls back to the code. */
export function placeName(code: string): string {
  if (names === undefined) {
    try {
      names = new Intl.DisplayNames(undefined, { type: 'region' });
    } catch {
      names = null;
    }
  }
  try {
    return names?.of(code) ?? code;
  } catch {
    return code;
  }
}

/** The flag for a country code, or a globe where there is none. */
export function flagOf(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return '🌍';
  return String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}
