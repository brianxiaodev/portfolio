uniform sampler2D uSceneTexture;
uniform sampler2D uFishMask;
uniform sampler2D uWaterData;
uniform sampler2D uGlyphAtlas;
uniform vec2 uResolution;
uniform vec2 uCellSize;
uniform float uGlyphCount;
uniform float uGlyphPadding;
uniform mat4 uInverseProjection;
uniform mat4 uCameraWorldMatrix;

const float MIN_WATER_DARKENING_ACTIVITY = 0.1;
const float CALM_WATER_LUMINANCE = 0.82;

varying vec2 vUv;

vec2 clampUv(vec2 uv) {
  return clamp(uv, 0.5 / uResolution, 1.0 - 0.5 / uResolution);
}

float getFishMask(vec2 uv) {
  return texture2D(uFishMask, clampUv(uv)).r;
}

float getDirectionCellNoise(vec3 cell) {
  return fract(sin(dot(cell, vec3(127.1, 311.7, 74.7))) * 43758.5453);
}

float getDirectionNoise(vec3 position) {
  vec3 gridCell3 = floor(position);
  vec3 blend = fract(position);
  blend = blend * blend * (3.0 - 2.0 * blend);
  float c000 = getDirectionCellNoise(gridCell3);
  float c100 = getDirectionCellNoise(gridCell3 + vec3(1.0, 0.0, 0.0));
  float c010 = getDirectionCellNoise(gridCell3 + vec3(0.0, 1.0, 0.0));
  float c110 = getDirectionCellNoise(gridCell3 + vec3(1.0, 1.0, 0.0));
  float c001 = getDirectionCellNoise(gridCell3 + vec3(0.0, 0.0, 1.0));
  float c101 = getDirectionCellNoise(gridCell3 + vec3(1.0, 0.0, 1.0));
  float c011 = getDirectionCellNoise(gridCell3 + vec3(0.0, 1.0, 1.0));
  float c111 = getDirectionCellNoise(gridCell3 + vec3(1.0, 1.0, 1.0));
  float bottom = mix(mix(c000, c100, blend.x), mix(c010, c110, blend.x), blend.y);
  float top = mix(mix(c001, c101, blend.x), mix(c011, c111, blend.x), blend.y);
  return mix(bottom, top, blend.z);
}

void main() {
  vec2 cell = floor(gl_FragCoord.xy / uCellSize);
  vec2 cellOrigin = cell * uCellSize;
  vec2 sceneUv = clampUv((cell + 0.5) * uCellSize / uResolution);
  vec2 sampleUv0 = clampUv((cellOrigin + uCellSize * vec2(0.25, 0.25)) / uResolution);
  vec2 sampleUv1 = clampUv((cellOrigin + uCellSize * vec2(0.75, 0.25)) / uResolution);
  vec2 sampleUv2 = clampUv((cellOrigin + uCellSize * vec2(0.25, 0.75)) / uResolution);
  vec2 sampleUv3 = clampUv((cellOrigin + uCellSize * vec2(0.75, 0.75)) / uResolution);

  vec3 sampleColor0 = texture2D(uSceneTexture, sampleUv0).rgb;
  vec3 sampleColor1 = texture2D(uSceneTexture, sampleUv1).rgb;
  vec3 sampleColor2 = texture2D(uSceneTexture, sampleUv2).rgb;
  vec3 sampleColor3 = texture2D(uSceneTexture, sampleUv3).rgb;
  float fishMask0 = getFishMask(sampleUv0);
  float fishMask1 = getFishMask(sampleUv1);
  float fishMask2 = getFishMask(sampleUv2);
  float fishMask3 = getFishMask(sampleUv3);
  float fishMaskTotal = fishMask0 + fishMask1 + fishMask2 + fishMask3;
  float fishCoverage = fishMaskTotal * 0.25;
  vec3 cellColor = (
    sampleColor0 * (1.0 - fishMask0) +
    sampleColor1 * (1.0 - fishMask1) +
    sampleColor2 * (1.0 - fishMask2) +
    sampleColor3 * (1.0 - fishMask3)
  ) / max(4.0 - fishMaskTotal, 0.0001);
  vec3 fishCellColor = (
    sampleColor0 * fishMask0 +
    sampleColor1 * fishMask1 +
    sampleColor2 * fishMask2 +
    sampleColor3 * fishMask3
  ) / max(fishMaskTotal, 0.0001);
  float sampleLuminance0 = dot(sampleColor0, vec3(0.2126, 0.7152, 0.0722));
  float sampleLuminance1 = dot(sampleColor1, vec3(0.2126, 0.7152, 0.0722));
  float sampleLuminance2 = dot(sampleColor2, vec3(0.2126, 0.7152, 0.0722));
  float sampleLuminance3 = dot(sampleColor3, vec3(0.2126, 0.7152, 0.0722));
  float waterLuminance = dot(cellColor, vec3(0.2126, 0.7152, 0.0722));
  float waterDarkening = max(CALM_WATER_LUMINANCE - waterLuminance, 0.0);
  float shadingActivity = smoothstep(0.002, 0.018, waterDarkening);
  vec2 shadingGradient = vec2(
    sampleLuminance1 + sampleLuminance3 - sampleLuminance0 - sampleLuminance2,
    sampleLuminance2 + sampleLuminance3 - sampleLuminance0 - sampleLuminance1
  );
  vec2 cellUv = fract(gl_FragCoord.xy / uCellSize);
  vec4 waterData = texture2D(uWaterData, sceneUv);
  vec2 ndc = sceneUv * 2.0 - 1.0;
  vec4 viewPoint = uInverseProjection * vec4(ndc, 1.0, 1.0);
  vec3 viewDirection = normalize(viewPoint.xyz / viewPoint.w);
  vec3 worldDirection = normalize(
    (uCameraWorldMatrix * vec4(viewDirection, 0.0)).xyz
  );
  vec3 glyphSourceColor = fishCoverage > 0.0 ? fishCellColor : cellColor;
  float luminance = dot(glyphSourceColor, vec3(0.2126, 0.7152, 0.0722));
  float brightness = smoothstep(0.05, 0.95, luminance);
  float glyphIndex = floor(brightness * (uGlyphCount - 1.0) + 0.5);
  vec2 glyphCellUv = cellUv;
  float glyphOpacity = 0.0;
  vec3 glyphColor = cellColor;

  if (fishCoverage > 0.0) {
    glyphOpacity = mix(0.65, 1.0, smoothstep(0.25, 0.75, fishCoverage));
  } else if (
    waterData.a > 0.5 &&
    shadingActivity > MIN_WATER_DARKENING_ACTIVITY
  ) {
    glyphIndex = floor(1.0 + shadingActivity * 3.0 + 0.5);
    vec2 tangent = length(shadingGradient) > 0.000001
      ? normalize(vec2(-shadingGradient.y, shadingGradient.x))
      : vec2(1.0, 0.0);
    float angle = atan(tangent.y, tangent.x);
    mat2 rotation = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
    glyphCellUv = clamp(rotation * (cellUv - 0.5) + 0.5, 0.0, 1.0);
    glyphOpacity = shadingActivity * 0.65;
    glyphColor = mix(cellColor, vec3(0.35, 0.48, 0.5), 0.45);
  } else if (waterData.a < 0.5) {
    float patchNoise = getDirectionNoise(worldDirection * 9.0);
    glyphOpacity = smoothstep(0.45, 0.6, patchNoise) * 0.78;
    glyphIndex = mix(1.0, 2.0, step(0.68, patchNoise));
    glyphColor = mix(cellColor, vec3(0.16, 0.2, 0.22), 0.55);
  }

  vec2 glyphUv = vec2(
    (glyphIndex + uGlyphPadding + glyphCellUv.x * (1.0 - 2.0 * uGlyphPadding)) /
      uGlyphCount,
    uGlyphPadding + glyphCellUv.y * (1.0 - 2.0 * uGlyphPadding)
  );
  float glyphCoverage = texture2D(uGlyphAtlas, glyphUv).a;

  vec3 outputColor = cellColor;
  if (fishCoverage > 0.0) {
    float fishLuminance = dot(fishCellColor, vec3(0.2126, 0.7152, 0.0722));
    vec3 saturatedFishColor = clamp(
      mix(vec3(fishLuminance), fishCellColor, 1.4),
      0.0,
      1.0
    );
    vec3 fishBackground = saturatedFishColor;
    vec3 fishAscii = mix(
      fishBackground,
      min(saturatedFishColor * 1.12, vec3(1.0)),
      glyphCoverage * glyphOpacity
    );
    outputColor = fishAscii;
  } else if (glyphOpacity > 0.0) {
    outputColor = mix(cellColor, glyphColor, glyphCoverage * glyphOpacity);
  }

  gl_FragColor = vec4(outputColor, 1.0);

  #include <colorspace_fragment>
}
