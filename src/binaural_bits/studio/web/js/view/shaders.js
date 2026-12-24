// The landscape on the graphics card: a surface over the delay between the ears (left to right)
// and the pitch (front to back), then a soft light around its bright parts.

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
`;

const INK = `
const vec3 LEFT = vec3(0.247, 0.549, 1.0);
const vec3 RIGHT = vec3(0.965, 0.788, 0.110);
const vec3 MIDDLE = vec3(0.953, 0.965, 1.0);
const vec3 GROUND = vec3(0.039, 0.047, 0.071);
vec3 ink(float across) {
  vec3 side = across < 0.0 ? LEFT : RIGHT;
  return mix(MIDDLE, side, smoothstep(0.04, 0.62, abs(across)));
}
`;

export const SURFACE_VERTEX = `${HEAD}
in vec2 place;           // across: -1 left to 1 right, row: 0 back to 1 front
uniform sampler2D rows;  // per pitch: strength, match (real, imaginary), pitch in hertz
uniform mat4 camera;
uniform vec2 turn;       // cosine and sine of the shown rotation
uniform vec3 size;       // half width, height, depth
out float across;
out float row;
out float match;
out float strength;
out vec3 normal;
out vec3 position;

const float WIDEST = ${(2 * Math.PI * 2e-3).toFixed(8)};

vec4 pitchRow(float v) {
  float last = float(textureSize(rows, 0).x - 1);
  float at = clamp(v, 0.0, 1.0) * last;
  int i = int(min(floor(at), last - 1.0));
  return mix(texelFetch(rows, ivec2(i, 0), 0), texelFetch(rows, ivec2(i + 1, 0), 0), smoothstep(0.0, 1.0, at - float(i)));
}

float matchAt(vec4 data, float u) {
  vec2 seen = vec2(data.y * turn.x - data.z * turn.y, data.y * turn.y + data.z * turn.x);
  float angle = WIDEST * data.w * u;
  return clamp(0.5 + 0.5 * (seen.x * cos(angle) + seen.y * sin(angle)), 0.0, 1.0);
}

float heightAt(vec4 data, float u) {
  float edge = pow(max(0.0, cos(1.5707963 * pow(min(1.0, abs(u)), 3.0))), 1.5);
  return size.y * data.x * edge * pow(matchAt(data, u), 2.6);
}

vec3 point(vec2 at) {
  return vec3(at.x * size.x, heightAt(pitchRow(at.y), at.x), (at.y - 0.5) * size.z);
}

void main() {
  const float STEP = 0.006;
  vec4 data = pitchRow(place.y);
  position = point(place);
  vec3 alongX = point(place + vec2(STEP, 0.0)) - point(place - vec2(STEP, 0.0));
  vec3 alongZ = point(place + vec2(0.0, STEP)) - point(place - vec2(0.0, STEP));
  normal = cross(alongZ, alongX);
  across = place.x;
  row = place.y * float(textureSize(rows, 0).x - 1);
  match = matchAt(data, place.x);
  strength = data.x;
  gl_Position = camera * vec4(position, 1.0);
}
`;

export const SURFACE_FRAGMENT = `${HEAD}${INK}
in float across;
in float row;
in float match;
in float strength;
in vec3 normal;
in vec3 position;
uniform vec3 eye;
uniform float rowCount;
out vec4 colour;

void main() {
  vec3 n = normalize(normal);
  vec3 toEye = normalize(eye - position);
  float near = row / (rowCount - 1.0);
  vec3 tint = ink(across);

  // A dark, polished surface between two lamps. Their light takes on the colour of the side it
  // falls on, so that blue always means the left ear and yellow the right one.
  vec3 blue = mix(LEFT, tint, 0.8);
  vec3 yellow = mix(RIGHT, tint, 0.8);
  vec3 lampLeft = normalize(vec3(-0.9, 0.42, 0.25));
  vec3 lampRight = normalize(vec3(0.9, 0.42, 0.25));
  float fromLeft = max(0.0, dot(n, lampLeft) - 0.36);
  float fromRight = max(0.0, dot(n, lampRight) - 0.36);
  vec3 lit = blue * fromLeft * 0.6 + yellow * fromRight * 0.5;
  lit += blue * pow(max(0.0, dot(n, normalize(lampLeft + toEye))), 60.0) * 0.55;
  lit += yellow * pow(max(0.0, dot(n, normalize(lampRight + toEye))), 60.0) * 0.45;
  lit += tint * pow(1.0 - max(0.0, dot(n, toEye)), 4.0) * 0.16;

  // One thin line for every pitch. Where they are too dense to be told apart, they blend.
  float spacing = fwidth(row);
  float distance = abs(fract(row + 0.5) - 0.5) / max(spacing, 1e-4);
  float width = 0.55 + 0.75 * near;
  float line = 1.0 - smoothstep(width - 0.5, width + 0.7, distance);
  line = mix(line, min(1.0, 2.0 * width * spacing), smoothstep(0.3, 0.8, spacing));
  float ridge = strength * pow(match, 7.0);
  lit += tint * line * (0.16 + 0.24 * near + 1.0 * ridge);
  lit += tint * ridge * ridge * 0.15;

  // It fades towards both ends of the delay and into the distance.
  float fade = (1.0 - smoothstep(0.72, 1.0, abs(across))) * mix(0.42, 1.0, smoothstep(0.0, 0.55, near));
  colour = vec4(mix(GROUND, GROUND * 0.72 + lit, fade), 1.0);
}
`;

export const SCREEN_VERTEX = `${HEAD}
out vec2 at;
void main() {
  at = vec2(gl_VertexID == 1 ? 2.0 : 0.0, gl_VertexID == 2 ? 2.0 : 0.0);
  gl_Position = vec4(at * 2.0 - 1.0, 0.0, 1.0);
}
`;

/** One direction of a blur. The first pass also leaves out everything that is not bright. */
export const BLUR_FRAGMENT = `${HEAD}
in vec2 at;
uniform sampler2D image;
uniform vec2 stride;
uniform float threshold;
out vec4 colour;
vec3 bright(vec2 place) {
  return max(texture(image, place).rgb - threshold, 0.0) / (1.0 - threshold);
}
void main() {
  vec3 sum = bright(at) * 0.227027;
  sum += (bright(at + stride * 1.384615) + bright(at - stride * 1.384615)) * 0.316216;
  sum += (bright(at + stride * 3.230769) + bright(at - stride * 3.230769)) * 0.070270;
  colour = vec4(sum, 1.0);
}
`;

export const JOIN_FRAGMENT = `${HEAD}
in vec2 at;
uniform sampler2D image;
uniform sampler2D narrow;
uniform sampler2D wide;
out vec4 colour;
void main() {
  vec3 light = texture(image, at).rgb + 0.55 * texture(narrow, at).rgb + 0.6 * texture(wide, at).rgb;
  // A fixed grain hides the steps in the dark gradients.
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  colour = vec4(light + grain / 255.0, 1.0);
}
`;
