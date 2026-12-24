import { PITCHES, ROWS } from "../audio/analysis.js";
import { Camera } from "./camera.js";
import { fit, pixelRatio } from "./colours.js";
import { FlatLandscape } from "./flat.js";
import { BLUR_FRAGMENT, JOIN_FRAGMENT, SCREEN_VERTEX, SURFACE_FRAGMENT, SURFACE_VERTEX } from "./shaders.js";

const COLUMNS = 200;
const LINES = 4 * (ROWS - 1);
const SIZE = [1.5, 0.62, 2.1]; // half width, height, depth
const NARROW = 4; // the light is blurred at a quarter and at a sixteenth of the size
const WIDE = 16;

/** Corners of the landscape, for the labels around it. */
export const EDGES = {
  left: [-SIZE[0] * 0.86, 0, SIZE[2] / 2],
  right: [SIZE[0] * 0.86, 0, SIZE[2] / 2],
};

/** The best landscape this computer can draw. Adding ?picture=3d to the address insists on this one. */
export function createLandscape(canvas) {
  const insist = new URLSearchParams(location.search).get("picture") === "3d";
  try {
    if (!insist && isImitated()) return new FlatLandscape(canvas);
    return new Landscape(canvas);
  } catch {
    return new FlatLandscape(canvas);
  }
}

/** Without a graphics card, some browsers imitate one, which is far slower than the flat landscape. */
function isImitated() {
  const gl = document.createElement("canvas").getContext("webgl2");
  const names = gl?.getExtension("WEBGL_debug_renderer_info");
  const card = names ? gl.getParameter(names.UNMASKED_RENDERER_WEBGL) : "";
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return /swiftshader|llvmpipe|software|basic render/i.test(card);
}

class Landscape {
  constructor(canvas) {
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      powerPreference: "high-performance",
    });
    if (!gl) throw new Error("WebGL 2 is not available");
    this.canvas = canvas;
    this.gl = gl;
    this.camera = new Camera();
    this.quality = 1;
    this.lost = false;
    this.rows = new Float32Array(4 * ROWS);
    this.prepare();
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      this.lost = true;
    });
    canvas.addEventListener("webglcontextrestored", () => {
      this.prepare();
      this.lost = false;
    });
  }

  prepare() {
    const { gl } = this;
    this.surface = program(gl, SURFACE_VERTEX, SURFACE_FRAGMENT);
    this.blur = program(gl, SCREEN_VERTEX, BLUR_FRAGMENT);
    this.join = program(gl, SCREEN_VERTEX, JOIN_FRAGMENT);

    const places = new Float32Array(2 * (COLUMNS + 1) * (LINES + 1));
    const corners = new Uint32Array(6 * COLUMNS * LINES);
    let p = 0;
    let c = 0;
    for (let line = 0; line <= LINES; line++) {
      for (let column = 0; column <= COLUMNS; column++) {
        places[p++] = (2 * column) / COLUMNS - 1;
        places[p++] = line / LINES;
        if (line === LINES || column === COLUMNS) continue;
        const a = line * (COLUMNS + 1) + column;
        const b = a + COLUMNS + 1;
        corners.set([a, b, a + 1, a + 1, b, b + 1], c);
        c += 6;
      }
    }
    this.mesh = gl.createVertexArray();
    this.empty = gl.createVertexArray();
    gl.bindVertexArray(this.mesh);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, places, gl.STATIC_DRAW);
    const place = gl.getAttribLocation(this.surface.program, "place");
    gl.enableVertexAttribArray(place);
    gl.vertexAttribPointer(place, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, corners, gl.STATIC_DRAW);
    gl.bindVertexArray(this.empty);

    this.data = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.data);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, ROWS, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.targets = undefined;
  }

  /** Everything whose size depends on the canvas. */
  resize(width, height) {
    const { gl } = this;
    if (this.targets?.width === width && this.targets?.height === height) return;
    this.targets?.release();
    const pictures = [];
    const picture = (scale) => {
      /** @type {[number, number]} */
      const size = [Math.max(1, Math.ceil(width / scale)), Math.max(1, Math.ceil(height / scale))];
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, ...size);
      for (const name of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(gl.TEXTURE_2D, name, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      const frame = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      const made = { texture, frame, size };
      pictures.push(made);
      return made;
    };
    /** @returns {[made: ReturnType<typeof picture>, other: ReturnType<typeof picture>]} */
    const pair = (scale) => [picture(scale), picture(scale)];
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
    const smooth = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, smooth);
    const buffers = [
      [gl.RGBA8, gl.COLOR_ATTACHMENT0],
      [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT],
    ].map(([format, attachment]) => {
      const buffer = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, buffer);
      return buffer;
    });
    this.targets = {
      width,
      height,
      smooth,
      sharp: picture(1),
      narrow: pair(NARROW),
      wide: pair(WIDE),
      release() {
        buffers.forEach((buffer) => gl.deleteRenderbuffer(buffer));
        gl.deleteFramebuffer(smooth);
        for (const { texture, frame } of pictures) {
          gl.deleteTexture(texture);
          gl.deleteFramebuffer(frame);
        }
      },
    };
  }

  /** Draw with fewer pixels from now on. Returns false when there is nothing left to save. */
  simplify() {
    if (this.quality <= 0.5) return false;
    this.quality = Math.max(0.5, this.quality * 0.75);
    return true;
  }

  /**
   * @param {import("../audio/analysis.js").Comparison} comparison
   * @param {import("./picture.js").View} view
   */
  draw(comparison, { phase, drift = 0, shift = [0, 0] }) {
    if (this.lost) return;
    const { gl, canvas, camera } = this;
    const { width, height } = fit(canvas, pixelRatio(2) * this.quality);
    this.resize(width, height);
    const { targets } = this;

    const { re, im } = comparison.pose(phase);
    for (let row = 0; row < ROWS; row++) {
      const strength = (comparison.level[row] / comparison.loudest) ** 0.6;
      this.rows.set([strength, re[row], im[row], PITCHES[row]], 4 * row);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.data);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ROWS, 1, gl.RGBA, gl.FLOAT, this.rows);

    camera.update(width / height, drift, shift);
    gl.bindFramebuffer(gl.FRAMEBUFFER, targets.smooth);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0.039, 0.047, 0.071, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    const { at } = this.surface.use();
    gl.uniform1i(at.rows, 0);
    gl.uniformMatrix4fv(at.camera, false, camera.matrix);
    gl.uniform3fv(at.size, SIZE);
    gl.uniform3fv(at.eye, camera.eye);
    gl.uniform1f(at.rowCount, ROWS);
    gl.bindVertexArray(this.mesh);
    gl.drawElements(gl.TRIANGLES, 6 * COLUMNS * LINES, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(this.empty);
    gl.disable(gl.DEPTH_TEST);

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, targets.smooth);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targets.sharp.frame);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);

    this.soften(targets.sharp, ...targets.narrow, 0.34);
    this.soften(targets.narrow[1], ...targets.wide, 0);
    this.screen(this.join, null, [width, height], [targets.sharp, targets.narrow[1], targets.wide[1]]);
  }

  soften(from, across, down, threshold) {
    const { gl, blur } = this;
    const [width, height] = across.size;
    this.screen(blur, across.frame, across.size, [from], ({ stride, threshold: least }) => {
      gl.uniform2f(stride, 1 / width, 0);
      gl.uniform1f(least, threshold);
    });
    this.screen(blur, down.frame, down.size, [across], ({ stride, threshold: least }) => {
      gl.uniform2f(stride, 0, 1 / height);
      gl.uniform1f(least, 0);
    });
  }

  /**
   * Fill one picture from others.
   * @param {(at: Record<string, WebGLUniformLocation>) => void} [settings]
   */
  screen(shader, frame, [width, height], pictures, settings = () => {}) {
    const { gl } = this;
    const { at } = shader.use();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.viewport(0, 0, width, height);
    pictures.forEach(({ texture }, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(at[["image", "narrow", "wide"][unit]], unit);
    });
    settings(at);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

function program(gl, vertex, fragment) {
  const made = gl.createProgram();
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(made, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(made);
  if (!gl.getProgramParameter(made, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(gl.getProgramInfoLog(made) || "a shader could not be compiled");
  }
  const at = {};
  for (let i = 0; i < gl.getProgramParameter(made, gl.ACTIVE_UNIFORMS); i++) {
    const { name } = gl.getActiveUniform(made, i);
    at[name] = gl.getUniformLocation(made, name);
  }
  const shader = {
    program: made,
    at,
    use() {
      gl.useProgram(made);
      return shader;
    },
  };
  return shader;
}
