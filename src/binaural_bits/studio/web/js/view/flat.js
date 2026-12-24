// The landscape for browsers without WebGL 2: the same lines, drawn one over another.

import { PITCHES, ROWS } from "../audio/analysis.js";
import { fit } from "./colours.js";

const POINTS = 120;
const WIDEST_DELAY = 2e-3;

const across = Float32Array.from({ length: POINTS }, (_, i) => (2 * i) / (POINTS - 1) - 1);
const edge = across.map((x) => Math.cos((Math.PI / 2) * Math.abs(x) ** 3) ** 1.5);

export class FlatLandscape {
  camera = undefined; // it is always seen from the front

  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
  }

  simplify() {
    return false;
  }

  draw(comparison, { phase, shift = [0, 0] }) {
    const { context } = this;
    const { width, height } = fit(this.canvas, 1);
    context.clearRect(0, 0, width, height);
    const horizon = height * (0.34 - shift[1] / 3);
    const floor = height * 0.88;
    const { re, im } = comparison.pose(phase);

    for (let row = 0; row < ROWS; row++) {
      const near = row / (ROWS - 1);
      const depth = near ** 1.7;
      const base = horizon + (floor - horizon) * depth;
      const half = width * (0.24 + 0.22 * depth);
      const lift = height * (0.11 + 0.2 * depth) * (comparison.level[row] / comparison.loudest) ** 0.6;
      const angle = Math.atan2(im[row], re[row]);
      const agreement = Math.min(1, Math.hypot(re[row], im[row]));
      const spread = 2 * Math.PI * PITCHES[row] * WIDEST_DELAY;

      const line = new Path2D();
      for (let i = 0; i < POINTS; i++) {
        const match = 0.5 + 0.5 * agreement * Math.cos(angle - spread * across[i]);
        line.lineTo(width / 2 + half * across[i], base - lift * edge[i] * match ** 2.6);
      }
      // The fill hides the lines behind, which gives the landscape its depth.
      const body = new Path2D(line);
      body.lineTo(width / 2 + half, base + 2);
      body.lineTo(width / 2 - half, base + 2);
      context.fillStyle = "#0a0c12";
      context.fill(body);

      const ink = context.createLinearGradient(width / 2 - half, 0, width / 2 + half, 0);
      ink.addColorStop(0, "rgb(63 140 255 / 0.2)");
      ink.addColorStop(0.22, "#3f8cff");
      ink.addColorStop(0.5, "#f3f6ff");
      ink.addColorStop(0.78, "#f6c91c");
      ink.addColorStop(1, "rgb(246 201 28 / 0.2)");
      context.globalAlpha = 0.35 + 0.65 * near;
      context.strokeStyle = ink;
      context.lineWidth = 0.7 + 1.1 * near;
      context.stroke(line);
    }
    context.globalAlpha = 1;
  }
}
