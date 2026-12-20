/**
 * Builds the folder the installed app runs radomed and rad from (ADR-0022):
 *
 *   apps/desktop/src-tauri/sidecar/
 *     node.exe                 the Node that runs this build
 *     radomed.mjs, rad.mjs, radome-memory.mjs, embed-worker.mjs   bundled entry points
 *     node_modules/            native and data dependencies, which are not bundled
 *     kit/, splash/            the canonical kit and the splash script
 *
 * Usage: node scripts/sidecar.ts [--skip-install]
 */
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'apps', 'desktop', 'src-tauri', 'sidecar');
const skipInstall = process.argv.includes('--skip-install');

/** Not bundled: native addons, WebAssembly and files they load next to themselves. */
const EXTERNAL: Record<string, string> = {
  'node-pty': 'packages/daemon',
  '@huggingface/transformers': 'packages/knowledge',
  'sqlite-vec': 'packages/knowledge',
  '@vscode/tree-sitter-wasm': 'packages/knowledge',
};

const ENTRIES: Record<string, string> = {
  radomed: 'packages/daemon/src/main.ts',
  rad: 'apps/cli/src/main.ts',
  'radome-memory': 'packages/mcp-memory/src/main.ts',
  'embed-worker': 'packages/knowledge/src/embed-worker.ts',
};

// Each bundle finds the others, the kit and the splash next to itself, unless the environment says otherwise.
const BANNER = `import { createRequire as __radomeRequire } from 'node:module';
import { dirname as __radomeDirname, join as __radomeJoin } from 'node:path';
import { fileURLToPath as __radomeFileURLToPath } from 'node:url';
const require = __radomeRequire(import.meta.url);
{
  const dir = __radomeDirname(__radomeFileURLToPath(import.meta.url));
  const env = process.env;
  env.RADOME_KIT ??= __radomeJoin(dir, 'kit');
  env.RADOME_SPLASH ??= __radomeJoin(dir, 'splash', 'radome_splash.py');
  env.RADOME_ENTRY_RADOMED ??= __radomeJoin(dir, 'radomed.mjs');
  env.RADOME_ENTRY_RAD ??= __radomeJoin(dir, 'rad.mjs');
  env.RADOME_ENTRY_MEMORY ??= __radomeJoin(dir, 'radome-memory.mjs');
  env.RADOME_ENTRY_EMBED ??= __radomeJoin(dir, 'embed-worker.mjs');
}`;

function version(name: string, from: string): string {
  const file = join(root, from, 'node_modules', ...name.split('/'), 'package.json');
  return (JSON.parse(readFileSync(file, 'utf8')) as { version: string }).version;
}

const started = Date.now();
// --skip-install keeps the node_modules of the last build.
mkdirSync(out, { recursive: true });
for (const e of readdirSync(out))
  if (!(skipInstall && e === 'node_modules')) rmSync(join(out, e), { recursive: true, force: true });

await build({
  entryPoints: Object.fromEntries(Object.entries(ENTRIES).map(([n, p]) => [n, join(root, p)])),
  outdir: out,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  external: Object.keys(EXTERNAL),
  plugins: [
    {
      // ink only loads its React devtools with DEV=true: an empty module keeps the import working.
      name: 'no-react-devtools',
      setup(b) {
        b.onResolve({ filter: /^react-devtools-core$/ }, () => ({ path: 'devtools', namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
          contents: 'export default { initialize() {}, connectToDevTools() {} };',
        }));
      },
    },
  ],
  banner: { js: BANNER },
  legalComments: 'none',
  logLevel: 'warning',
});

const RADOME_VERSION = (
  JSON.parse(readFileSync(join(root, 'apps', 'desktop', 'package.json'), 'utf8')) as { version: string }
).version;
writeFileSync(
  join(out, 'package.json'),
  `${JSON.stringify(
    {
      name: 'radome-sidecar',
      version: RADOME_VERSION,
      private: true,
      type: 'module',
      dependencies: Object.fromEntries(Object.entries(EXTERNAL).map(([n, from]) => [n, version(n, from)])),
    },
    null,
    2,
  )}\n`,
);
if (!skipInstall)
  // npm.cmd needs a shell on Windows; the arguments are fixed.
  execFileSync('npm install --omit=dev --no-audit --no-fund --no-package-lock', {
    cwd: out,
    stdio: 'inherit',
    shell: true,
  });

// Only Windows x64 runs this (RNF-08): other platforms' binaries, the web runtime and sources go.
const nm = join(out, 'node_modules');
const prune = [
  'onnxruntime-web',
  '@types',
  'onnxruntime-node/bin/napi-v6/darwin',
  'onnxruntime-node/bin/napi-v6/linux',
  'onnxruntime-node/bin/napi-v6/win32/arm64',
  'node-pty/deps',
  'node-pty/third_party',
  'node-pty/src',
  ...['darwin-arm64', 'darwin-x64', 'win32-arm64'].map((p) => `node-pty/prebuilds/${p}`),
  ...['transformers.js', 'transformers.min.js', 'transformers.web.js', 'transformers.web.min.js'].map(
    (f) => `@huggingface/transformers/dist/${f}`,
  ),
];
for (const p of prune) rmSync(join(nm, p), { recursive: true, force: true });

cpSync(join(root, 'kit'), join(out, 'kit'), {
  recursive: true,
  filter: (src) => !/[\\/](tests|__pycache__)([\\/]|$)/.test(src),
});
mkdirSync(join(out, 'splash'));
for (const f of ['radome_splash.py', 'radome_logo_term.png', 'radome_eye.bin'])
  if (existsSync(join(root, 'splash', f))) copyFileSync(join(root, 'splash', f), join(out, 'splash', f));
copyFileSync(process.execPath, join(out, 'node.exe'));

console.log(
  `sidecar listo en ${out} (${((Date.now() - started) / 1000).toFixed(1)} s, Node ${process.version})`,
);
