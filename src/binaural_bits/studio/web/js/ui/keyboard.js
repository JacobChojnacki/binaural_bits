// Keyboard shortcuts that leave the controls their own keys.

const SPACE = " ";

/** After a click a button keeps the focus, although nobody is using the keyboard on it. */
let clicked;
addEventListener("pointerdown", ({ target }) => {
  clicked = target instanceof Element ? target.closest("button") : undefined;
});

/** Does the focused element need this key itself? */
function needs(element, key) {
  if (element.matches("input[type=range], input[type=radio]")) return key !== SPACE && key.length > 1; // arrows
  if (element.matches("input[type=checkbox]")) return key === SPACE;
  if (element.matches("button")) return key === SPACE && element !== clicked;
  return false;
}

/**
 * @param {Record<string, () => void>} shortcuts By the name of the key. Letters in lower case.
 * @param {() => boolean} active
 */
export function useShortcuts(shortcuts, active) {
  let handled;
  addEventListener("keydown", (event) => {
    if (event.key === "Tab") clicked = undefined;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const action = shortcuts[key];
    if (!action || !active() || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target instanceof Element && needs(event.target, key)) return;
    event.preventDefault();
    handled = event.key;
    if (key !== SPACE || !event.repeat) action();
  });
  // Some browsers press a focused button only when the space bar is let go.
  addEventListener("keyup", (event) => {
    if (event.key === handled) event.preventDefault();
    handled = undefined;
  });
}
