import * as THREE from 'three';
import { LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { GROUND_NOISE_GLSL } from './groundNoiseGlsl.js';
import { PART } from './structureGeometry.js';

/**
 * One shader for every built structure: concrete, cladding, steel and lamps, chosen per vertex by
 * aPart (see structureGeometry.js). uv carries surface metres, which lays out formwork board lines
 * and panel joints at true scale whatever the mesh.
 */

const vertexShader = /* glsl */ `
attribute float aPart;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vSurface;
varying float vPart;
varying float vSeed;

void main() {
  mat4 placement = modelMatrix;
#ifdef USE_INSTANCING
  placement = modelMatrix * instanceMatrix;
  vSeed = fract(float(gl_InstanceID) * 0.6180339);
#else
  vSeed = 0.5;
#endif
  vec4 worldPos = placement * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  // Instances are only ever scaled uniformly or along axes the normals do not lean on.
  vNormal = normalize(mat3(placement) * normal);
  vSurface = uv;
  vPart = aPart;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const fragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${GROUND_NOISE_GLSL}

uniform float uLampGlow;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vSurface;
varying float vPart;
varying float vSeed;

const float PI = 3.14159265;

// A thin groove in a periodic coordinate, kept at least a pixel wide so it fades instead of aliasing.
float groove(float coord, float period, float width) {
  float w = max(width, fwidth(coord) * 1.5);
  float d = abs(fract(coord / period + 0.5) - 0.5) * period;
  return (1.0 - smoothstep(w * 0.5, w, d)) * clamp(width / w * 1.5, 0.0, 1.0);
}

// What the surfaces reflect: the hazy sky above and dark land below, dimmed inside tunnels where
// the lamps take over.
vec3 environment(vec3 dir, float sky) {
  vec3 land = uGroundAmbient * 1.6;
  vec3 skyColor = mix(hazeColor(dir), uSkyAmbient * 1.3, smoothstep(0.1, 0.6, dir.y));
  vec3 outdoor = mix(land, skyColor, smoothstep(-0.05, 0.35, dir.y));
  return mix(uTunnelLampColor * 0.12, outdoor, sky);
}

void main() {
  if (uPass == PASS_SHADOW) {
    gl_FragColor = vec4(1.0);
    return;
  }
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  int part = int(vPart + 0.5);
  float footprint = max(length(fwidth(vWorldPos)), 1e-4);
  // World-space mottling: x+z keeps it continuous across faces of any orientation.
  vec2 mottleCoord = vec2(vWorldPos.x + vWorldPos.z, vWorldPos.y) * 0.45 + vSeed * 17.0;
  float mottle = fbmFiltered(mottleCoord, footprint * 0.45, 4);
  float fine = fbmFiltered(mottleCoord * 6.0 + 9.0, footprint * 2.7, 3);
  // Rain streaks run down vertical faces from edges and joints.
  float streaks = smoothstep(0.2, 0.8, valueNoise(vec2((vWorldPos.x - vWorldPos.z) * 2.3, vWorldPos.y * 0.08))) * (1.0 - abs(n.y));

  vec3 albedo;
  float roughness = 0.8;
  float f0 = 0.04;
  vec3 emissive = vec3(0.0);
  float occlusion = 1.0;

  if (part == ${PART.CONCRETE}) {
    albedo = srgbToLinear(vec3(0.6, 0.58, 0.54)) * (0.82 + 0.22 * mottle + 0.06 * fine);
    // Board-formed: horizontal lines every board width on the faces, tie holes on a grid.
    float boards = groove(vSurface.y, 0.6, 0.012) * (1.0 - abs(n.y));
    albedo *= 1.0 - 0.25 * boards;
    albedo = mix(albedo, srgbToLinear(vec3(0.33, 0.32, 0.29)), streaks * 0.35);
    // Lichen and damp toward the ground.
    albedo = mix(albedo, srgbToLinear(vec3(0.3, 0.32, 0.22)), smoothstep(0.3, 0.9, mottle + fine * 0.3) * 0.35);
  } else if (part == ${PART.SOOT}) {
    albedo = srgbToLinear(vec3(0.3, 0.29, 0.27)) * (0.75 + 0.3 * mottle);
    albedo *= 1.0 - 0.3 * groove(vSurface.x, 12.0, 0.03);
    roughness = 0.9;
  } else if (part == ${PART.PANEL}) {
    // Enamelled cladding: pale, a little glossy, grimed toward the bottom by road spray.
    float joints = max(groove(vSurface.x, 2.4, 0.015), groove(vSurface.y, 1.0, 0.015));
    albedo = srgbToLinear(vec3(0.66, 0.65, 0.6)) * (0.88 + 0.12 * mottle);
    // v is the height above the road on the tunnel walls.
    float spray = 1.0 - smoothstep(0.7, 2.0, vSurface.y + mottle * 0.3);
    albedo = mix(albedo, srgbToLinear(vec3(0.3, 0.28, 0.25)), spray * 0.7);
    albedo *= 1.0 - 0.5 * joints;
    roughness = 0.35 + 0.3 * spray;
    f0 = 0.05;
  } else if (part == ${PART.WALKWAY}) {
    albedo = srgbToLinear(vec3(0.42, 0.41, 0.39)) * (0.7 + 0.3 * mottle);
    roughness = 0.85;
  } else if (part == ${PART.STEEL}) {
    albedo = srgbToLinear(vec3(0.55, 0.56, 0.55)) * (0.8 + 0.25 * mottle);
    f0 = 0.4;
    roughness = 0.45 + 0.2 * mottle;
  } else if (part == ${PART.LAMP}) {
    albedo = vec3(0.6);
    emissive = uTunnelLampColor * uLampGlow;
    roughness = 0.2;
  } else if (part == ${PART.SIGN}) {
    albedo = vec3(0.1, 0.4, 0.2);
    emissive = srgbToLinear(vec3(0.15, 0.85, 0.4)) * 2.5;
  } else if (part == ${PART.PAINT}) {
    // Painted steel, a weathered slate blue-grey.
    albedo = srgbToLinear(vec3(0.3, 0.36, 0.4)) * (0.85 + 0.2 * mottle);
    albedo = mix(albedo, srgbToLinear(vec3(0.35, 0.25, 0.18)), streaks * 0.25);
    f0 = 0.06;
    roughness = 0.5;
  } else {
    albedo = srgbToLinear(vec3(0.12, 0.12, 0.12)) * (0.85 + 0.2 * mottle);
    f0 = 0.3;
    roughness = 0.5;
  }

  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float NdotV = max(dot(n, viewDir), 1e-3);
  float smoothness = 1.0 - roughness;
  float fresnel = f0 + (max(smoothness * smoothness, f0) - f0) * pow(1.0 - NdotV, 5.0);

  float shadow = sunShadow(vWorldPos) * carSunShadow(vWorldPos);
  vec3 halfVector = normalize(uSunDir + viewDir);
  float NdotH = max(dot(n, halfVector), 0.0);
  float NdotL = max(dot(n, uSunDir), 0.0);
  float alpha = max(roughness * roughness, 0.004);
  float alpha2 = alpha * alpha;
  float denom = NdotH * NdotH * (alpha2 - 1.0) + 1.0;
  float distribution = alpha2 / (PI * denom * denom);
  float visibility = 0.25 / max(NdotL * NdotV, 0.05);
  vec3 sunSpecular = uSunColor * min(distribution * visibility * fresnel * NdotL, 12.0) * shadow;

  vec3 diffuse = shadeDiffuse(albedo * (1.0 - f0), n, vWorldPos, occlusion);
  vec3 reflectionTint = f0 > 0.2 ? albedo : vec3(1.0);
  vec3 reflection = environment(reflect(-viewDir, n), tunnelSkyVisibility(vWorldPos)) * reflectionTint * fresnel * occlusion;
  vec3 color = diffuse + reflection + sunSpecular + emissive;
  color = applyFog(color, vWorldPos);
  gl_FragColor = finalColor(color, TAG_WORLD);
}
`;

/**
 * @param {{ lampGlow?: number }} options lampGlow: scene-linear brightness of lamp lenses; high
 *   enough to bloom.
 */
export function createStructureMaterial({ lampGlow = 9 } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: withShared({ uLampGlow: { value: lampGlow } }),
    vertexShader,
    fragmentShader,
  });
}
