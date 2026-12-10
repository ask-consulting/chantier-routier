// After `nest build`: every plain CommonJS file of src/ is in dist/ and loads as the bounded child loads it — by its
// absolute path, with no environment. tsc never copies a .cjs: the API would not start without it.
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]));
const sources = walk(join(root, 'src')).filter((file) => file.endsWith('.cjs'));
let failed = 0;
for (const source of sources) {
  const built = join(root, 'dist', relative(join(root, 'src'), source));
  try {
    execFileSync(process.execPath, ['-e', 'require(process.argv[1])', built], { env: {}, stdio: 'ignore' });
  } catch {
    console.error(`KO ${relative(root, built)}: missing from the build, or does not load`);
    failed += 1;
  }
}
if (failed > 0) process.exit(1);
console.log(`OK ${sources.length} CommonJS file(s) in dist/`);
