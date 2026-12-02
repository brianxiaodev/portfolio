uniform sampler2D uState;
uniform vec2 uTexelSize;
uniform int uImpulseCount;
uniform vec2 uImpulsePositions[16];
uniform float uImpulseStrengths[16];
uniform float uImpulseRadius;
uniform float uWaveCoefficient;
uniform float uDamping;

varying vec2 vUv;

void main() {
  vec2 state = texture2D(uState, vUv).rg;
  float currentHeight = state.r;
  float previousHeight = state.g;

  float leftHeight = texture2D(uState, vUv - vec2(uTexelSize.x, 0.0)).r;
  float rightHeight = texture2D(uState, vUv + vec2(uTexelSize.x, 0.0)).r;
  float downHeight = texture2D(uState, vUv - vec2(0.0, uTexelSize.y)).r;
  float upHeight = texture2D(uState, vUv + vec2(0.0, uTexelSize.y)).r;
  float laplacian = leftHeight + rightHeight + downHeight + upHeight - 4.0 * currentHeight;

  float nextHeight =
    (2.0 * currentHeight - previousHeight + uWaveCoefficient * laplacian) * uDamping;

  for (int index = 0; index < 16; index++) {
    if (index >= uImpulseCount) break;

    vec2 offset = vUv - uImpulsePositions[index];
    float distanceSquared = dot(offset, offset);
    float radiusSquared = uImpulseRadius * uImpulseRadius;
    nextHeight += uImpulseStrengths[index] * exp(-distanceSquared / (2.0 * radiusSquared));
  }

  gl_FragColor = vec4(nextHeight, currentHeight, 0.0, 1.0);
}
