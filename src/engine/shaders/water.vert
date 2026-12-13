uniform sampler2D uRippleState;
uniform float uWaveHeight;

const float RIPPLE_VISIBILITY = 1.6;

varying vec2 vUv;

void main() {
  vUv = uv;

  vec3 displacedPosition = position;
  displacedPosition.y +=
    texture2D(uRippleState, uv).r * uWaveHeight * RIPPLE_VISIBILITY;

  gl_Position = projectionMatrix * modelViewMatrix * vec4(displacedPosition, 1.0);
}
