#!/usr/bin/env node
// Builds the web bundle (web/src/app.ts → web/dist/app.js) with esbuild's API.
// esbuild switches to Yarn PnP resolution when it finds a .pnp.cjs in any
// parent directory (a stray ~/.pnp.cjs on some Macs), and then cannot resolve
// bare imports from node_modules. The plugin below resolves bare specifiers
// with Node's own resolver from this repo, so the build ignores that file.
//   node scripts/build-web.mjs            minified production build
//   node scripts/build-web.mjs --watch    dev build with sourcemaps, rebuilds on change
import { build, context } from 'esbuild';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const watch = process.argv.includes('--watch');

/** Resolve `pkg` / `pkg/sub` through node_modules, never through PnP. */
const nodeModules = {
  name: 'node-modules-resolve',
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.kind === 'entry-point') return undefined;
      const from = args.importer || join(root, 'package.json');
      try {
        return { path: createRequire(from).resolve(args.path) };
      } catch {
        return undefined; // let esbuild report it
      }
    });
  },
};

const options = {
  absWorkingDir: root,
  entryPoints: ['web/src/app.ts'],
  outfile: 'web/dist/app.js',
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: !watch,
  sourcemap: watch,
  logLevel: watch ? 'warning' : 'info',
  plugins: [nodeModules],
};

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
} else {
  // esbuild has already printed the errors; exit without a Node stack trace.
  await build(options).catch(() => process.exit(1));
}
