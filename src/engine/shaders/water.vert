uniform sampler2D uRippleState;
uniform float uWaveHeight;

varying vec2 vUv;

void main() {
  vUv = uv;

  vec3 displacedPosition = position;
  displacedPosition.y += texture2D(uRippleState, uv).r * uWaveHeight;

  gl_Position = projectionMatrix * modelViewMatrix * vec4(displacedPosition, 1.0);
}
