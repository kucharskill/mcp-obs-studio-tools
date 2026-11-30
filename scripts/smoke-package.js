import { resolve, join } from 'node:path';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import spawn from 'cross-spawn';
import { checkMcp } from './check-mcp.js';

const archive = resolve(process.argv[2] ?? '');
const version = process.argv[3];
if (!process.argv[2] || !version) throw new Error('Usage: node scripts/smoke-package.js <archive.tgz> <version>');
await mkdir('.tmp', { recursive: true });
const root = await mkdtemp(resolve('.tmp/package-smoke-'));
const installed = join(root, 'installed');
const installation = spawn.sync('npm', ['install', '--prefix', installed, '--ignore-scripts', '--no-audit', '--no-fund', archive], { stdio: 'inherit', windowsHide: true });
if (installation.status !== 0) throw new Error('Archive installation failed');
const packageRoot = join(installed, 'node_modules/mcp-obs-studio-tools');
const cwd = join(root, 'work'); await mkdir(cwd);
const env = /** @type {Record<string, string>} */ ({ ...process.env, OBS_ENV_FILE: join(cwd, 'absent.env'), OBS_STATE_DIR: join(cwd, 'state') });
const pkg = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
await checkMcp(process.execPath, [join(packageRoot, pkg.bin['obs-mcp'])], { version, cwd, env });
console.log(JSON.stringify({ version, archive: 'passed', discovery: 'passed', operation: 'passed' }));
