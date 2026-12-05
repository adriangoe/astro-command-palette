import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const srcComponentsDir = path.join(pkgRoot, 'src', 'components');
const distDir = path.join(pkgRoot, 'dist');

const require = createRequire(import.meta.url);
const tsPkgPath = require.resolve('typescript/package.json');
const tsPkg = JSON.parse(fs.readFileSync(tsPkgPath, 'utf8'));
const tscEntry = path.resolve(path.dirname(tsPkgPath), tsPkg.bin.tsc);

fs.rmSync(distDir, { recursive: true, force: true });

execFileSync(process.execPath, [tscEntry, '-p', path.join(pkgRoot, 'tsconfig.json')], {
	cwd: pkgRoot,
	stdio: 'inherit',
});

fs.cpSync(srcComponentsDir, path.join(distDir, 'components'), { recursive: true });
