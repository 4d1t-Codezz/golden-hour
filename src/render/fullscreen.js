import * as THREE from 'three';

/**
 * Vertex shader shared by every fullscreen pass. The triangle is already in clip space, so no
 * matrices are applied; vUv runs 0..1 across the visible part of the triangle.
 */
export const FULLSCREEN_VERTEX_GLSL = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/**
 * Creates a ShaderMaterial for a fullscreen pass. Depth is irrelevant for these passes and the
 * shaders do their own colour handling, so depth test/write are off.
 */
export function createFullscreenMaterial({ uniforms, fragmentShader, defines = {} }) {
  return new THREE.ShaderMaterial({
    uniforms,
    defines,
    vertexShader: FULLSCREEN_VERTEX_GLSL,
    fragmentShader,
    depthTest: false,
    depthWrite: false,
  });
}

/**
 * One oversized triangle instead of a quad: it covers the viewport without a diagonal seam,
 * which avoids the duplicated fragment work quads do along their shared edge.
 */
export function createFullscreen() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));

  const mesh = new THREE.Mesh(geometry);
  mesh.frustumCulled = false;

  const scene = new THREE.Scene();
  scene.add(mesh);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  /** Draws `material` over the whole of `target` (null = the canvas). Leaves `target` bound. */
  function render(renderer, material, target) {
    mesh.material = material;
    renderer.setRenderTarget(target);
    // Every pixel is overwritten, so the automatic clear would only cost bandwidth.
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(scene, camera);
    renderer.autoClear = autoClear;
  }

  return { render };
}
