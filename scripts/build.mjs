// Builds a static copy of the game in dist/ for hosting under a sub-path (GitHub Pages).
// The dev server serves three.js straight from node_modules; a static host must not, so the
// three.js files the game actually imports are vendored and the import map is rewritten to them.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const threeRoot = join(root, 'node_modules', 'three');
const IMPORT_PATTERN = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s*['"]([^'"]+)['"]/g;

function listFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

function importSpecifiers(source) {
  // Strip comments so example URLs in JSDoc (GLTFLoader has some) are not mistaken for imports.
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return [...code.matchAll(IMPORT_PATTERN)].map((m) => m[1] || m[2] || m[3]);
}

function addonPath(spec) {
  return join(threeRoot, 'examples', 'jsm', spec.slice('three/addons/'.length));
}

/** Collects every three.js file reachable from the game's sources, following relative imports. */
function collectThreeFiles(sourceFiles) {
  const queue = [join(threeRoot, 'build', 'three.module.js')];
  for (const file of sourceFiles) {
    for (const spec of importSpecifiers(readFileSync(file, 'utf8'))) {
      if (spec.startsWith('three/addons/')) queue.push(addonPath(spec));
    }
  }
  const needed = new Set();
  while (queue.length) {
    const file = queue.pop();
    if (needed.has(file)) continue;
    if (!existsSync(file)) throw new Error(`Missing three.js module: ${relative(root, file)}`);
    needed.add(file);
    for (const spec of importSpecifiers(readFileSync(file, 'utf8'))) {
      if (spec.startsWith('.')) queue.push(resolve(dirname(file), spec));
      else if (spec.startsWith('three/addons/')) queue.push(addonPath(spec));
    }
  }
  return needed;
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

for (const entry of ['src', 'assets']) {
  if (existsSync(join(root, entry))) cpSync(join(root, entry), join(dist, entry), { recursive: true });
}

const sourceFiles = listFiles(join(root, 'src')).filter((f) => f.endsWith('.js'));
const absoluteUrls = sourceFiles.filter((f) => /['"`]\/(assets|src|node_modules)\//.test(readFileSync(f, 'utf8')));
if (absoluteUrls.length) {
  throw new Error(`Root-absolute URLs break under a sub-path: ${absoluteUrls.map((f) => relative(root, f)).join(', ')}`);
}

for (const file of collectThreeFiles(sourceFiles)) {
  const target = join(dist, 'vendor', 'three', relative(threeRoot, file));
  mkdirSync(dirname(target), { recursive: true });
  cpSync(file, target);
}
cpSync(join(threeRoot, 'examples/jsm/libs/basis'), join(dist, 'vendor/three/examples/jsm/libs/basis'), { recursive: true });
cpSync(join(threeRoot, 'LICENSE'), join(dist, 'vendor', 'three', 'LICENSE'));

const peerDist = join(dist, 'node_modules', 'peerjs', 'dist');
mkdirSync(peerDist, { recursive: true });
cpSync(join(root, 'node_modules', 'peerjs', 'dist', 'peerjs.min.js'), join(peerDist, 'peerjs.min.js'));
cpSync(join(root, 'node_modules', 'peerjs', 'LICENSE'), join(peerDist, '../LICENSE'));

const html = readFileSync(join(root, 'index.html'), 'utf8')
  .replace(/["'](?:\.?\/)?node_modules\/three\//g, '"./vendor/three/')
  .replace(/(src|href)="\/(?!\/)/g, '$1="./');
writeFileSync(join(dist, 'index.html'), html);
writeFileSync(join(dist, '.nojekyll'), '');

console.log(`Built ${relative(root, dist)}/`);
