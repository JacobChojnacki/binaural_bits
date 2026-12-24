// Small helpers for the page.

/**
 * An element that is known to be in `index.html`.
 * @returns {any}
 */
export const $ = (id) => document.getElementById(id);

/** A line under the player: progress, results and problems. */
export function report(message, isProblem = false) {
  $("message").textContent = message;
  $("message").classList.toggle("problem", isProblem);
}

const PAUSE = 700; // milliseconds without a change before something is read out
let waiting = 0;

/** Tell screen readers, once a slider has come to rest. */
export function announce(message) {
  clearTimeout(waiting);
  waiting = setTimeout(() => ($("announcer").textContent = message), PAUSE);
}

/** Connect every control of one kind, such as `[name=mode]`. */
export function listen(selector, event, action) {
  for (const element of document.querySelectorAll(selector)) element.addEventListener(event, () => action(element));
}
