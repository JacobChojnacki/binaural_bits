import { fit, pixelRatio } from "./colours.js";

/** A curve, like on an oscilloscope. `low` and `high` give the range of the values. */
export function drawTrace(canvas, values, colour, low, high) {
  const ratio = pixelRatio(2);
  const { width, height } = fit(canvas, ratio);
  const context = canvas.getContext("2d");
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

/** The outline of a whole song. The part that has been played is bright. */
export function drawWaveform(canvas, peaks, played) {
  const ratio = pixelRatio(2);
  const { width, height } = fit(canvas, ratio);
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, width, height);
  const step = 4 * ratio;
  const count = Math.max(1, Math.floor(width / step));
  const done = context.createLinearGradient(0, 0, width, 0);
  done.addColorStop(0, "#3f8cff");
  done.addColorStop(0.5, "#f3f6ff");
  done.addColorStop(1, "#f6c91c");
  for (let bar = 0; bar < count; bar++) {
    let peak = 0;
    const from = Math.floor((bar * peaks.length) / count);
    const to = Math.max(from + 1, Math.floor(((bar + 1) * peaks.length) / count));
    for (let i = from; i < to; i++) peak = Math.max(peak, peaks[i] ?? 0);
    const tall = Math.max(2 * ratio, peak * height * 0.94);
    context.fillStyle = (bar + 0.5) / count <= played ? done : "#3a4359";
    context.fillRect(bar * step, (height - tall) / 2, 2.5 * ratio, tall);
  }
}
