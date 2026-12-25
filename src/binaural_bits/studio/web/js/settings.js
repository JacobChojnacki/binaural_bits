// What the studio remembers between visits. Songs are never stored.

const KEY = "binaural-bits";

/** The first value of every setting, and what else it may be: a range or a list. */
export const SETTINGS = {
  beat: { first: 4, from: 1, to: 30 },
  method: { first: "shift", oneOf: ["shift", "tone"] },
  shared: { first: false, oneOf: [false, true] },
  toneBalance: { first: 0, from: -20, to: 15 },
  volume: { first: 0.6, from: 0, to: 1 },
};

/**
 * @typedef {object} Settings
 * @property {number} beat
 * @property {"shift" | "tone"} method
 * @property {boolean} shared
 * @property {number} toneBalance How far the quiet tone lies above the song around its pitch, in decibels.
 * @property {number} volume
 */

function allows(rule, value) {
  if (rule.oneOf) return rule.oneOf.includes(value);
  return typeof value === "number" && value >= rule.from && value <= rule.to;
}

/**
 * Take only known settings with possible values, whatever is stored.
 * @param {any} stored
 * @returns {Settings}
 */
export function checked(stored) {
  const pairs = Object.entries(SETTINGS).map(([name, rule]) => {
    const value = stored?.[name];
    return [name, allows(rule, value) ? value : rule.first];
  });
  return Object.fromEntries(pairs);
}

export function recall() {
  try {
    return checked(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return checked(null); // storage can be switched off
  }
}

/** @param {Settings} settings */
export function remember(settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(checked(settings)));
  } catch {
    // Without storage the studio simply starts with the first values next time.
  }
}
