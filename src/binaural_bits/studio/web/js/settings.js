// What the studio remembers between visits. Songs are never stored.

const KEY = "binaural-bits";

/** Take only known settings of the right kind, whatever is stored. */
export function merge(defaults, stored) {
  return Object.fromEntries(
    Object.entries(defaults).map(([name, value]) => [name, typeof stored?.[name] === typeof value ? stored[name] : value]),
  );
}

export function recall(defaults) {
  try {
    return merge(defaults, JSON.parse(localStorage.getItem(KEY)));
  } catch {
    return { ...defaults }; // storage can be switched off
  }
}

export function remember(settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Without storage the studio simply starts with the defaults next time.
  }
}
