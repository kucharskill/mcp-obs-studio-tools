import assert from 'node:assert/strict';
import { resolve, join } from 'node:path';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import spawn from 'cross-spawn';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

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
const env = { ...process.env, OBS_MCP_RUNNER: 'local', OBS_ENV_FILE: join(cwd, 'absent.env'), OBS_DISCOVERY_CACHE_DIR: join(cwd, 'cache'), OBS_STATE_DIR: join(cwd, 'state'), OBS_WORKER_DISCOVERY_IDLE_MS: '300', OBS_WORKER_IDLE_MS: '300', OBS_MCP_DIAGNOSTICS: '0' };
const transport = new StdioClientTransport({ command: process.execPath, args: [join(packageRoot, 'src/cli.js'), 'mcp'], cwd, env, stderr: 'pipe' });
const client = new Client({ name: 'archive-check', version: '1' });
try {
  await client.connect(transport);
  assert.equal(client.getServerVersion()?.version, version);
  assert.ok((await client.listTools()).tools.some(tool => tool.name === 'obs_commands'));
  await client.ping();
  const result = await client.callTool({ name: 'obs_commands', arguments: { name: 'GetVersion' } });
  assert.ok(!result.isError);
  assert.equal(JSON.parse(/** @type {any} */ (result.content[0]).text).command.requestType, 'GetVersion');
} finally { await client.close(); }
const { createRunner } = await import(pathToFileURL(join(packageRoot, 'src/runner.js')).href);
env.OBS_DISCOVERY_CACHE_DIR = join(cwd, 'expiry-cache');
const expiry = createRunner('mcp-obs-studio-tools', env);
try {
  await expiry(['--tool-manifest']);
  const initialPid = expiry.pid(); assert.ok(initialPid);
  const deadline = Date.now() + 10000;
  while (expiry.pid() && Date.now() < deadline) await delay(30);
  assert.equal(expiry.pid(), null);
  await expiry(['--tool-manifest']); assert.equal(expiry.pid(), null);
  await expiry(['--execute-tool', 'obs_commands'], { name: 'GetVersion' });
  assert.ok(expiry.pid()); assert.notEqual(expiry.pid(), initialPid);
} finally { await expiry.close(); }
console.log(JSON.stringify({ version, archive: 'passed', discovery: 'passed', operation: 'passed', expiryAndRestart: 'passed' }));
