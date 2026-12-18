import * as THREE from 'three';
import { LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { GROUND_NOISE_GLSL } from './groundNoiseGlsl.js';
import { PART } from './structureGeometry.js';

/**
 * One shader for every built structure: concrete, masonry, cladding, steel and lamps, chosen per
 * vertex by aPart (see structureGeometry.js). uv carries surface metres, which lays out formwork
 * board lines, stone courses and panel joints at true scale whatever the mesh. aOcclusion is
 * ambient occlusion baked by the builder (arch soffits, pier feet, reveals).
 */

const vertexShader = /* glsl */ `
attribute float aPart;
attribute float aOcclusion;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vSurface;
varying float vPart;
varying float vSeed;
varying float vOcclusion;

void main() {
  vOcclusion = aOcclusion;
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
varying float vOcclusion;

const float PI = 3.14159265;

// Joint mask (1 in the joint) between blocks laid out in metres: f is the position inside the
// block, size its dimensions. Fades to a faint average once the joint is under a pixel.
float blockJoint(vec2 f, vec2 size, float width, vec2 fw) {
  vec2 d = min(f, size - f);
  vec2 w = max(vec2(width), fw * 1.2);
  vec2 joint = 1.0 - smoothstep(w * 0.5, w, d);
  float fade = clamp(width / max(w.x, w.y) * 1.5, 0.0, 1.0);
  return max(joint.x, joint.y) * fade;
}

// Dressed limestone: courses follow world height so every piece of a structure lines up; along
// a face the blocks are laid in running bond. horizontal faces get flagstones in world x/z.
vec3 ashlar(vec3 n, float along, float footprint, out float edge, out float bevel) {
  vec2 fw = vec2(fwidth(along), fwidth(vWorldPos.y));
  vec2 cell;
  vec2 f;
  vec2 size;
  if (abs(n.y) > 0.6) {
    size = vec2(1.1, 0.7);
    vec2 p = vWorldPos.xz / size;
    p.x += 0.5 * mod(floor(p.y), 2.0);
    cell = floor(p);
    f = fract(p) * size;
    fw = fwidth(vWorldPos.xz);
  } else {
    const float COURSE = 0.48;
    float row = floor(vWorldPos.y / COURSE);
    float blockLength = 0.85 + 0.5 * hash21(vec2(row, 41.0));
    float x = along / blockLength + hash21(vec2(row, 7.0));
    cell = vec2(floor(x), row);
    size = vec2(blockLength, COURSE);
    f = vec2(fract(x) * blockLength, fract(vWorldPos.y / COURSE) * COURSE);
  }
  float tint = hash21(cell + 17.0);
  float hue = hash21(cell + 53.0);
  // Weathered limestone, honey to grey: kept well below fresh-cut brightness, which the
  // golden-hour exposure blew out to a flat cream wall.
  vec3 base = mix(srgbToLinear(vec3(0.7, 0.58, 0.43)), srgbToLinear(vec3(0.6, 0.56, 0.5)), hue);
  base *= 0.72 + 0.4 * tint * tint;
  float joint = blockJoint(f, size, 0.028, fw);
  // Arrises: the block edges are worn round, so a band inside each joint reads a little darker.
  vec2 d = min(f, size - f);
  float detail = 1.0 - smoothstep(0.02, 0.06, footprint);
  edge = (1.0 - smoothstep(0.0, 0.07, min(d.x, d.y))) * detail;
  // Pillowed faces: the top arris leans toward the sky and the bottom one away from it, which
  // the caller turns into a normal tilt so every course catches the low sun.
  bevel = (smoothstep(0.08, 0.0, size.y - f.y) - smoothstep(0.08, 0.0, f.y)) * detail * step(abs(n.y), 0.6);
  vec3 mortar = srgbToLinear(vec3(0.34, 0.31, 0.27));
  return mix(base * (1.0 - 0.22 * edge), mortar, joint);
}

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

// Bump from a height field h (metres) over the surface, by screen-space derivatives (Mikkelsen,
// "Bump Mapping Unparametrized Surfaces on the GPU"): needs no tangents, so it works on any
// swept profile. Called in uniform control flow so the derivatives are defined.
vec3 bumpNormal(vec3 n, float h) {
  vec3 dpdx = dFdx(vWorldPos);
  vec3 dpdy = dFdy(vWorldPos);
  vec3 r1 = cross(dpdy, n);
  vec3 r2 = cross(n, dpdx);
  float det = dot(dpdx, r1);
  vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  return normalize(abs(det) * n - grad);
}

// What a glossy surface inside a tunnel mirrors of the two lamp rows: the reflected ray is
// followed to the plane of the lenses, where the rows are lines of lit rectangles. Rougher
// surfaces and longer rays spread each lens into a dimmer, wider glint.
vec3 tunnelLampGlint(vec3 p, vec3 r, float roughness) {
  float weight;
  vec4 local = tunnelAt(p, weight);
  if (weight <= 0.0) return vec3(0.0);
  int i = int(local.w + 0.5);
  vec4 axis = uTunnelAxis[i];
  float halfWidth = uTunnelFrom[i].w;
  float tubeHeight = uTunnelHeight[i];
  vec3 rl = vec3(dot(r.xz, axis.xy), r.z * axis.x - r.x * axis.y, r.y);
  float x = TUNNEL_LAMP_LATERAL / halfWidth;
  float mount = tubeHeight * 0.5 + tubeHeight * 0.5 * sqrt(1.0 - x * x) - TUNNEL_LAMP_DROP;
  float rise = mount - local.z;
  if (rl.z < 0.02 || rise <= 0.0) return vec3(0.0);
  float travel = rise / rl.z;
  vec2 hit = local.xy + rl.xy * travel;
  if (hit.x < 0.0 || hit.x > axis.z) return vec3(0.0);
  float blur = 0.03 + roughness * roughness * travel * 0.5;
  float row = 1.0 - smoothstep(0.11, 0.11 + blur, abs(abs(hit.y) - TUNNEL_LAMP_LATERAL));
  float fromLamp = abs(fract(hit.x / TUNNEL_LAMP_SPACING) - 0.5) * TUNNEL_LAMP_SPACING;
  float lens = 1.0 - smoothstep(0.63, 0.63 + blur, fromLamp);
  // Spreading a lens over a wider area dims it in proportion.
  float spread = (0.11 * 0.63) / ((0.11 + blur) * (0.63 + blur));
  return uTunnelLampColor * uLampGlow * row * lens * spread * weight;
}

// Distance from p to the segment a-b.
float segmentDistance(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}

// Letter S or O drawn with display segments in a cell of half size h (1 on the stroke).
float sosLetter(vec2 p, vec2 h, bool isO, float stroke) {
  vec2 tl = vec2(-h.x, h.y), tr = h, ml = vec2(-h.x, 0.0), mr = vec2(h.x, 0.0), bl = -h, br = vec2(h.x, -h.y);
  float d = min(segmentDistance(p, tl, tr), segmentDistance(p, bl, br));
  if (isO) {
    d = min(d, min(segmentDistance(p, tl, bl), segmentDistance(p, tr, br)));
  } else {
    d = min(d, min(segmentDistance(p, tl, ml), segmentDistance(p, ml, mr)));
    d = min(d, segmentDistance(p, mr, br));
  }
  float w = max(fwidth(p.x), 1e-4);
  return 1.0 - smoothstep(stroke - w, stroke + w, d);
}

// White sign border of the given width inside a face of half size halfSize, centred on q.
float signBorder(vec2 q, vec2 halfSize, float border) {
  vec2 d = halfSize - abs(q);
  float w = max(fwidth(q.x), 1e-4);
  return 1.0 - smoothstep(border - w, border + w, min(d.x, d.y));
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
  float occlusion = vOcclusion;
  float bumpHeight = 0.0;

  if (part == ${PART.STONE} || part == ${PART.SPANDREL}) {
    float edge;
    float bevel;
    albedo = ashlar(n, vSurface.x, footprint, edge, bevel);
    n = normalize(n + vec3(0.0, 0.55 * bevel, 0.0));
    albedo *= 0.88 + 0.2 * mottle;
    albedo = mix(albedo, srgbToLinear(vec3(0.36, 0.33, 0.29)), streaks * 0.3);
    if (part == ${PART.SPANDREL}) {
      // Drainage: the deck drains through spouts in the cornice every 7.5 m, each leaving a
      // dark tapering stain down the wall below it, and the whole wall top stays damper.
      float spout = abs(fract(vSurface.x / 7.5) - 0.5) * 7.5;
      float depth = vSurface.y;
      float widthAtDepth = 0.18 + depth * 0.05 + 0.15 * valueNoise(vec2(vSurface.x * 3.0, depth * 0.7));
      float stain = (1.0 - smoothstep(widthAtDepth * 0.6, widthAtDepth, spout)) * (1.0 - smoothstep(2.0, 11.0, depth));
      albedo = mix(albedo, srgbToLinear(vec3(0.2, 0.19, 0.16)), stain * 0.65);
      albedo *= 1.0 - 0.2 * (1.0 - smoothstep(0.0, 1.6, depth));
    }
    // Lichen and damp collect where the stone gets little sky.
    float damp = (1.0 - smoothstep(0.55, 0.95, vOcclusion)) * smoothstep(-0.2, 0.5, mottle + fine * 0.5);
    albedo = mix(albedo, srgbToLinear(vec3(0.3, 0.33, 0.22)), damp * 0.45);
    roughness = 0.88;
  } else if (part == ${PART.VOUSSOIR}) {
    // Arch ring: wedge stones ~0.6 m along the ring, dressed a shade paler than the walling.
    float stone = floor(vSurface.x / 0.62);
    float tint = hash21(vec2(stone, 5.0));
    albedo = srgbToLinear(vec3(0.78, 0.71, 0.6)) * (0.82 + 0.28 * tint) * (0.9 + 0.15 * mottle);
    vec2 f = vec2(fract(vSurface.x / 0.62) * 0.62, vSurface.y);
    vec2 fw = vec2(fwidth(vSurface.x), fwidth(vSurface.y));
    float joint = blockJoint(vec2(f.x, 0.5), vec2(0.62, 1.0), 0.02, fw);
    albedo = mix(albedo, srgbToLinear(vec3(0.5, 0.47, 0.42)), joint);
    albedo = mix(albedo, srgbToLinear(vec3(0.33, 0.32, 0.28)), streaks * 0.25);
    roughness = 0.85;
  } else if (part == ${PART.CONCRETE}) {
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
  } else if (part == ${PART.SHOTCRETE}) {
    // Sprayed concrete over the rock: lumpy at hand scale where it was laid on in passes, gritty
    // finer. u runs along the tube, v round its profile.
    vec2 q = vSurface * vec2(1.2, 1.5) + vSeed * 7.0;
    float lumps = fbmFiltered(q, footprint * 1.5, 4);
    float grit = fbmFiltered(q * 7.0 + 3.0, footprint * 10.0, 2);
    bumpHeight = lumps * 0.045 + grit * 0.006;
    // Diesel soot gathers toward the crown, over the lamp rows; seepage runs down from the joints.
    float crown = smoothstep(0.2, 0.95, -vNormal.y);
    float seep = smoothstep(0.62, 0.9, valueNoise(vec2(vSurface.x * 0.45, vSurface.y * 0.06) + 11.0));
    albedo = srgbToLinear(vec3(0.4, 0.39, 0.36)) * (0.78 + 0.3 * mottle + 0.12 * lumps);
    albedo *= 1.0 - 0.6 * crown * (0.7 + 0.3 * fine);
    albedo = mix(albedo, srgbToLinear(vec3(0.13, 0.12, 0.11)), seep * 0.6);
    // Pale lime bloom where the wet patches dried out at their edges.
    float bloom = smoothstep(0.5, 0.62, valueNoise(vec2(vSurface.x * 0.45, vSurface.y * 0.06) + 11.0)) * (1.0 - seep);
    albedo = mix(albedo, srgbToLinear(vec3(0.55, 0.54, 0.5)), bloom * 0.35 * (1.0 - crown));
    roughness = mix(0.92, 0.35, seep);
    f0 = mix(0.04, 0.03, seep);
  } else if (part == ${PART.PANEL}) {
    // Tunnel wall, v = height above the road: a dark painted plinth to 1 m that hides road spray,
    // a terracotta band, then enamelled panels grimed from below and streaked from above.
    float h = vSurface.y;
    float hw = max(fwidth(h), 1e-4);
    float aboveSkirt = smoothstep(1.0 - hw, 1.0 + hw, h);
    float band = aboveSkirt * (1.0 - smoothstep(1.14 - hw, 1.14 + hw, h));
    vec2 cell = floor(vec2(vSurface.x / 2.0, (h - 1.14) / 1.0));
    float tint = hash21(cell + 31.0);
    vec3 enamel = srgbToLinear(mix(vec3(0.52, 0.53, 0.5), vec3(0.46, 0.49, 0.49), tint)) * (0.93 + 0.08 * mottle);
    float joints = max(groove(vSurface.x, 2.0, 0.012), groove(h - 1.14, 1.0, 0.012)) * smoothstep(1.14, 1.2, h);
    enamel *= 1.0 - 0.55 * joints;
    vec3 skirt = srgbToLinear(vec3(0.1, 0.1, 0.1)) * (0.85 + 0.3 * mottle);
    albedo = mix(skirt, enamel, aboveSkirt);
    albedo = mix(albedo, srgbToLinear(vec3(0.5, 0.17, 0.07)) * (0.9 + 0.15 * mottle), band);
    float spray = 1.0 - smoothstep(0.9, 2.3, h + mottle * 0.45);
    albedo = mix(albedo, srgbToLinear(vec3(0.2, 0.18, 0.15)), spray * 0.55 * aboveSkirt);
    // Drips from the trim: dark streaks of varying length down from the top.
    float drip = smoothstep(0.6, 0.85, valueNoise(vec2(vSurface.x * 2.1, 0.5)))
      * smoothstep(3.1 - 2.2 * valueNoise(vec2(vSurface.x * 0.7, 3.0)), 3.15, h);
    albedo = mix(albedo, srgbToLinear(vec3(0.27, 0.25, 0.22)), drip * 0.45);
    roughness = mix(0.28, 0.55, max(spray, drip));
    roughness = mix(roughness, 0.4, 1.0 - aboveSkirt);
    f0 = 0.05;
  } else if (part == ${PART.KERB}) {
    // Painted kerb face, v = height: white over a grimy foot.
    albedo = srgbToLinear(vec3(0.5, 0.5, 0.48)) * (0.85 + 0.2 * mottle);
    albedo = mix(albedo, srgbToLinear(vec3(0.17, 0.16, 0.14)), (1.0 - smoothstep(0.0, 0.16, vSurface.y + mottle * 0.05)) * 0.8);
    roughness = 0.6;
  } else if (part == ${PART.WALKWAY}) {
    albedo = srgbToLinear(vec3(0.36, 0.35, 0.33)) * (0.65 + 0.35 * mottle + 0.08 * fine);
    roughness = 0.85;
  } else if (part == ${PART.NICHE}) {
    // Inside an emergency niche, v = height: pale paint with an orange band, lit by its own lamp.
    float band = smoothstep(1.0, 1.02, vSurface.y) * (1.0 - smoothstep(1.2, 1.22, vSurface.y));
    albedo = srgbToLinear(mix(vec3(0.6, 0.6, 0.56), vec3(0.8, 0.33, 0.08), band)) * (0.9 + 0.12 * mottle);
    albedo *= 1.0 - 0.35 * (1.0 - smoothstep(0.25, 0.7, vSurface.y));
    emissive = albedo * uTunnelLampColor * (0.2 + 0.8 * smoothstep(0.4, 2.4, vSurface.y)) * 0.22;
    roughness = 0.6;
  } else if (part == ${PART.CABINET}) {
    // Signal-orange steel, lit from close by the niche lamp.
    albedo = srgbToLinear(vec3(0.85, 0.3, 0.05)) * (0.9 + 0.15 * mottle);
    emissive = albedo * uTunnelLampColor * 0.12;
    f0 = 0.06;
    roughness = 0.4;
  } else if (part == ${PART.STEEL}) {
    albedo = srgbToLinear(vec3(0.55, 0.56, 0.55)) * (0.8 + 0.25 * mottle);
    f0 = 0.4;
    roughness = 0.45 + 0.2 * mottle;
  } else if (part == ${PART.LAMP}) {
    albedo = vec3(0.6);
    emissive = uTunnelLampColor * uLampGlow;
    roughness = 0.2;
  } else if (part == ${PART.SIGN}) {
    // Escape-route sign: white border, a door and an arrow on green. Face uv in metres.
    vec2 q = vSurface - vec2(0.42, 0.17);
    float white = signBorder(q, vec2(0.42, 0.17), 0.025);
    float w = max(fwidth(q.x), 1e-4);
    vec2 door = abs(q - vec2(-0.22, 0.0)) - vec2(0.065, 0.1);
    white = max(white, 1.0 - smoothstep(-w, w, max(door.x, door.y)));
    float shaft = segmentDistance(q, vec2(0.0, 0.0), vec2(0.27, 0.0));
    float head = min(segmentDistance(q, vec2(0.29, 0.0), vec2(0.2, 0.08)), segmentDistance(q, vec2(0.29, 0.0), vec2(0.2, -0.08)));
    white = max(white, 1.0 - smoothstep(0.022 - w, 0.022 + w, min(shaft, head)));
    vec3 face = mix(srgbToLinear(vec3(0.0, 0.55, 0.25)), vec3(1.0), white);
    albedo = face * 0.3;
    emissive = face * 2.2;
  } else if (part == ${PART.SOS}) {
    // Emergency telephone: white SOS on blue.
    vec2 q = vSurface - vec2(0.36, 0.19);
    float white = signBorder(q, vec2(0.36, 0.19), 0.02);
    vec2 letter = vec2(0.055, 0.09);
    white = max(white, sosLetter(q - vec2(-0.17, 0.0), letter, false, 0.018));
    white = max(white, sosLetter(q, letter, true, 0.018));
    white = max(white, sosLetter(q - vec2(0.17, 0.0), letter, false, 0.018));
    vec3 face = mix(srgbToLinear(vec3(0.02, 0.2, 0.7)), vec3(1.0), white);
    albedo = face * 0.3;
    emissive = face * 2.2;
  } else if (part == ${PART.DRESSED}) {
    // Smooth dressed stone (balusters, mouldings): the ashlar's honey limestone without joints.
    float tint = hash21(floor(vWorldPos.xz * 0.7) + 3.0);
    albedo = mix(srgbToLinear(vec3(0.72, 0.62, 0.48)), srgbToLinear(vec3(0.64, 0.6, 0.54)), tint) * (0.82 + 0.22 * mottle);
    albedo = mix(albedo, srgbToLinear(vec3(0.36, 0.33, 0.29)), streaks * 0.3);
    float damp = (1.0 - smoothstep(0.55, 0.95, vOcclusion)) * smoothstep(-0.2, 0.5, mottle + fine * 0.5);
    albedo = mix(albedo, srgbToLinear(vec3(0.3, 0.33, 0.22)), damp * 0.4);
    roughness = 0.82;
  } else if (part == ${PART.JOINT}) {
    // Expansion joint: two steel plates with interlocking fingers. u across the road, v along it.
    float width = 0.42;
    float finger = sign(fract(vSurface.x / 0.1) - 0.5) * 0.06;
    float w = max(fwidth(vSurface.y), 1e-4);
    float gap = 1.0 - smoothstep(0.008, 0.008 + w * 1.5, abs(vSurface.y - width * 0.5 - finger));
    float rim = 1.0 - smoothstep(0.0, 0.02 + w, min(vSurface.y, width - vSurface.y));
    albedo = srgbToLinear(vec3(0.36, 0.36, 0.35)) * (0.7 + 0.4 * mottle + 0.15 * fine);
    albedo *= 1.0 - 0.85 * max(gap, rim * 0.6);
    f0 = 0.35;
    roughness = 0.4 + 0.25 * mottle;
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

  // Outside the part branches: the bump needs screen-space derivatives in uniform control flow.
  n = bumpNormal(n, bumpHeight);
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
  // Bounce from the sunlit ground and rock: warm light that lifts faces turned away from the
  // sky (arch soffits, the shaded side of piers), which the sky-only ambient leaves flat grey.
  float bounceFacing = clamp(0.5 - 0.5 * n.y, 0.0, 1.0);
  vec3 bounce = uSunColor * max(uSunDir.y, 0.0) * vec3(0.3, 0.25, 0.18) * bounceFacing * 0.55;
  diffuse += albedo * bounce * occlusion * tunnelSkyVisibility(vWorldPos);
  vec3 reflectionTint = f0 > 0.2 ? albedo : vec3(1.0);
  vec3 reflected = reflect(-viewDir, n);
  vec3 reflection = (environment(reflected, tunnelSkyVisibility(vWorldPos)) + tunnelLampGlint(vWorldPos, reflected, roughness))
    * reflectionTint * fresnel * occlusion;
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
