uniform sampler2D uRippleState;
uniform float uTexelSize;
uniform float uWaveHeight;
uniform float uSurfaceSize;
uniform vec3 uBaseColor;

const float RIPPLE_VISIBILITY = 1.6;

varying vec2 vUv;

void main() {
  float height = texture2D(uRippleState, vUv).r * RIPPLE_VISIBILITY;
  float leftHeight = texture2D(uRippleState, vUv - vec2(uTexelSize, 0.0)).r;
  float rightHeight = texture2D(uRippleState, vUv + vec2(uTexelSize, 0.0)).r;
  float downHeight = texture2D(uRippleState, vUv - vec2(0.0, uTexelSize)).r;
  float upHeight = texture2D(uRippleState, vUv + vec2(0.0, uTexelSize)).r;

  float slopeX = (rightHeight - leftHeight) * uWaveHeight * RIPPLE_VISIBILITY /
    (2.0 * uTexelSize * uSurfaceSize);
  float slopeZ = (upHeight - downHeight) * uWaveHeight * RIPPLE_VISIBILITY /
    (2.0 * uTexelSize * uSurfaceSize);
  vec3 normal = normalize(vec3(-slopeX, 1.0, -slopeZ));
  vec3 lightDirection = normalize(vec3(-0.45, 0.82, 0.35));

  float diffuse = max(dot(normal, lightDirection), 0.0);
  float slope = length(vec2(slopeX, slopeZ));
  float rippleShade = smoothstep(0.025, 0.18, slope);
  float crest = smoothstep(0.015, 0.09, height);
  float trough = smoothstep(0.015, 0.09, -height);

  vec3 color = uBaseColor * (0.9 + diffuse * 0.1);
  color = mix(color, uBaseColor * 0.8, trough * 0.22);
  color = mix(color, min(uBaseColor + vec3(0.06), vec3(1.0)), crest * 0.2 + rippleShade * 0.18);

  gl_FragColor = vec4(color, 0.75);

  #include <colorspace_fragment>
}
