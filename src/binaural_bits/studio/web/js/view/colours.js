export const COLOURS = { ground: "#0a0c12", left: "#3f8cff", right: "#f6c91c", middle: "#f3f6ff" };

/** Match the drawing buffer to the size on screen. */
export function fit(canvas, ratio) {
  const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
  const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
  return { width, height };
}

export const pixelRatio = (limit) => Math.min(limit, globalThis.devicePixelRatio || 1);
