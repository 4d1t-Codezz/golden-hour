/**
 * Normal mapping without a normal map: tilts a surface by a height that the shader has at hand,
 * such as the brightness of its picture. As the height is compared between neighbouring pixels,
 * relief too fine for them averages out by itself.
 */
export const RELIEF_GLSL = /* glsl */ `
// height: metres above the surface with the normal n, at the place at.
vec3 reliefNormal(vec3 n, vec3 at, float height) {
  vec3 alongX = dFdx(at), alongY = dFdy(at);
  vec3 acrossX = cross(alongY, n), acrossY = cross(n, alongX);
  float area = dot(alongX, acrossX);
  vec3 slope = sign(area) * (dFdx(height) * acrossX + dFdy(height) * acrossY);
  // Seen at a grazing angle the differences run over metres and can jump: no steeper than 50 degrees.
  slope /= max(abs(area), 1e-9);
  slope *= min(1.0, 1.2 / max(length(slope), 1e-4));
  return normalize(n - slope);
}
`;
