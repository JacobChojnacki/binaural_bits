// A camera that circles around the middle of the landscape.

const FIELD = (30 * Math.PI) / 180;
const TILT = [0.16, 1.1];
const TURN = 1.15;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => a.map((x) => x / Math.hypot(...a));

export class Camera {
  constructor() {
    this.home();
    this.eye = [0, 0, 1];
    this.matrix = new Float32Array(16);
  }

  home() {
    this.turn = 0;
    this.tilt = 0.42;
  }

  /** Turn by a movement on the screen, in pixels. */
  drag(x, y) {
    this.turn = clamp(this.turn - x * 0.005, -TURN, TURN);
    this.tilt = clamp(this.tilt + y * 0.005, ...TILT);
  }

  /**
   * @param {number} aspect Width divided by height.
   * @param {number} drift A small turn added on top, in radians.
   * @param {[number, number]} shift Where the middle lands on the screen, from -1 to 1.
   */
  update(aspect, drift, [shiftX, shiftY]) {
    // Far enough for the whole width, which on a phone means further away.
    const distance = 5.7 / Math.min(aspect, 1.9) ** 0.8;
    const [turn, tilt] = [this.turn + drift, this.tilt];
    const back = [Math.sin(turn) * Math.cos(tilt), Math.sin(tilt), Math.cos(turn) * Math.cos(tilt)];
    const target = [0, 0.16, 0];
    this.eye = back.map((x, i) => target[i] + x * distance);
    const right = unit(cross([0, 1, 0], back));
    const up = cross(back, right);

    const f = 1 / Math.tan(FIELD / 2);
    const [near, far] = [0.1, 20];
    const rows = [
      [...right, -dot(right, this.eye)],
      [...up, -dot(up, this.eye)],
      [...back, -dot(back, this.eye)],
    ];
    const m = this.matrix;
    for (let column = 0; column < 4; column++) {
      const [x, y, z] = rows.map((row) => row[column]);
      const w = column === 3 ? 1 : 0;
      m[4 * column] = (f / aspect) * x - shiftX * z;
      m[4 * column + 1] = f * y - shiftY * z;
      m[4 * column + 2] = ((far + near) * z + 2 * far * near * w) / (near - far);
      m[4 * column + 3] = -z;
    }
  }

  /** Position on the screen as shares of its width and height. */
  project([x, y, z]) {
    const m = this.matrix;
    const at = (row) => m[row] * x + m[4 + row] * y + m[8 + row] * z + m[12 + row];
    return [0.5 + at(0) / at(3) / 2, 0.5 - at(1) / at(3) / 2];
  }
}
