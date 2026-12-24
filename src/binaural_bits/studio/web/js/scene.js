// Draws the landscape and the three traces on 2D canvases.

import { PITCHES, ROWS } from "./analysis.js";

const POINTS = 180;
const WIDEST_DELAY = 2e-3;

export const COLOURS = { ground: "#0a0c12", left: "#3f8cff", right: "#f6c91c", middle: "#f3f6ff" };

/** Match the drawing buffer to the size on screen. */
export function fit(canvas, limit = 2) {
  const ratio = Math.min(limit, globalThis.devicePixelRatio || 1);
  const width = Math.round(canvas.clientWidth * ratio);
  const height = Math.round(canvas.clientHeight * ratio);
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
  return { context: canvas.getContext("2d"), width, height, ratio };
}

const small = document.createElement("canvas");

/** Soft light around the bright parts: a small copy of the picture, laid over it twice. */
function bloom(canvas, context) {
  for (const [scale, strength] of [[8, 0.5], [24, 0.45]]) {
    small.width = Math.ceil(canvas.width / scale);
    small.height = Math.ceil(canvas.height / scale);
    const copy = small.getContext("2d");
    copy.imageSmoothingQuality = "high";
    copy.drawImage(canvas, 0, 0, small.width, small.height);
    context.globalCompositeOperation = "lighter";
    context.globalAlpha = strength;
    context.imageSmoothingQuality = "high";
    context.drawImage(small, 0, 0, canvas.width, canvas.height);
    context.globalAlpha = 1;
    context.globalCompositeOperation = "source-over";
  }
}

const edge = Float32Array.from({ length: POINTS }, (_, i) => {
  const x = Math.abs((2 * i) / (POINTS - 1) - 1);
  return Math.cos((Math.PI / 2) * Math.min(1, x) ** 3) ** 1.5;
});

/**
 * One line per pitch, high notes at the back. Across a line runs the delay between the
 * ears, and its height is how well the ears match at that delay. A sound that reaches both
 * ears at once stands in the middle.
 */
export function drawLandscape(canvas, comparison, phase, sway = 0) {
  const { context, width, height, ratio } = fit(canvas);
  context.clearRect(0, 0, width, height);

  const narrow = width / height < 1;
  const horizon = height * (narrow ? 0.24 : 0.43);
  const floor = height * (narrow ? 0.93 : 0.95);
  context.lineJoin = "round";

  for (let row = 0; row < ROWS; row++) {
    const near = row / (ROWS - 1);
    const depth = near ** 1.7;
    const base = horizon + (floor - horizon) * depth;
    const half = width * (narrow ? 0.34 + 0.2 * depth : 0.17 + 0.3 * depth);
    const middle = width / 2 + sway * width * 0.05 * (1 - depth);
    const lift = height * (0.11 + 0.2 * depth);
    const strength = (comparison.level[row] / comparison.loudest) ** 0.6;
    const angle = Math.atan2(comparison.turnIm[row], comparison.turnRe[row]) + phase;
    const agreement = Math.min(1, Math.hypot(comparison.turnRe[row], comparison.turnIm[row]));
    const spread = 2 * Math.PI * PITCHES[row] * WIDEST_DELAY;

    const line = new Path2D();
    for (let i = 0; i < POINTS; i++) {
      const across = (2 * i) / (POINTS - 1) - 1;
      const match = 0.5 + 0.5 * agreement * Math.cos(angle - spread * across);
      const y = base - lift * strength * edge[i] * match ** 2.6;
      if (i === 0) line.moveTo(middle - half, y);
      else line.lineTo(middle + half * across, y);
    }

    // The fill hides the lines behind, which gives the landscape its depth.
    const body = new Path2D(line);
    body.lineTo(middle + half, base + 2);
    body.lineTo(middle - half, base + 2);
    const shade = context.createLinearGradient(middle - half, 0, middle + half, 0);
    const glow = Math.round(14 + 20 * near);
    shade.addColorStop(0, "#0a0c12");
    shade.addColorStop(0.3, `rgb(10 ${12 + glow / 2} ${20 + glow * 1.6})`);
    shade.addColorStop(0.5, `rgb(${12 + glow / 2} ${15 + glow / 2} ${22 + glow / 2})`);
    shade.addColorStop(0.7, `rgb(${14 + glow * 1.1} ${12 + glow * 0.8} 14)`);
    shade.addColorStop(1, "#0a0c12");
    context.fillStyle = shade;
    context.fill(body);

    const ink = context.createLinearGradient(middle - half, 0, middle + half, 0);
    const alpha = 0.35 + 0.65 * near;
    ink.addColorStop(0, `rgb(63 140 255 / ${alpha * 0.25})`);
    ink.addColorStop(0.22, `rgb(63 140 255 / ${alpha})`);
    ink.addColorStop(0.5, `rgb(243 246 255 / ${alpha})`);
    ink.addColorStop(0.78, `rgb(246 201 28 / ${alpha})`);
    ink.addColorStop(1, `rgb(246 201 28 / ${alpha * 0.25})`);
    context.strokeStyle = ink;
    context.lineWidth = ratio * (0.7 + 1.3 * near);
    context.stroke(line);
  }
  bloom(canvas, context);
}

/** One trace. `low` and `high` give the range of the values. */
export function drawTrace(canvas, values, colour, low, high) {
  const { context, width, height, ratio } = fit(canvas);
  context.clearRect(0, 0, width, height);
  const inset = 3 * ratio;
  context.strokeStyle = colour;
  context.lineWidth = 2 * ratio;
  context.lineJoin = "round";
  context.beginPath();
  let drawing = false;
  values.forEach((value, i) => {
    if (Number.isNaN(value)) {
      drawing = false;
      return;
    }
    const x = (i / (values.length - 1)) * width;
    const share = Math.min(1, Math.max(0, (value - low) / (high - low)));
    const y = height - inset - share * (height - 2 * inset);
    if (drawing) context.lineTo(x, y);
    else context.moveTo(x, y);
    drawing = true;
  });
  context.stroke();
}
