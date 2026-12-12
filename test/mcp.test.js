import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { listTools } from '../src/tools.js';
import { serverInfo } from '../src/package.js';
import { tempDir } from './temp.js';

function assertExecuteInputSchema(listed) {
  const schema = listed.tools.find(tool => tool.name === 'obs_execute').inputSchema;
  assert.equal(schema.$schema, 'http://json-schema.org/draft-07/schema#');
  assert.deepEqual(schema.required, ['requests']);
  assert.deepEqual(schema.properties.haltOnFailure, { type: 'boolean', default: true });
  assert.deepEqual(schema.properties.requests.items.required, ['requestType']);
}

for (const modern of [false, true]) test(`direct ${modern ? 'modern' : 'legacy'} MCP discovers and executes without children or cache files`, async () => {
  const cwd = await tempDir('direct-mcp-');
  const transport = new StdioClientTransport({ command: process.execPath, args: ['--import', pathToFileURL(resolve('test/fixtures/no-children.mjs')).href, resolve('src/index.js')], cwd, env: { ...process.env, OBS_ENV_FILE: join(cwd, 'absent.env'), OBS_WORKER_IDLE_MS: '20', OBS_DISCOVERY_CACHE_DIR: cwd }, stderr: 'pipe' });
  const client = new Client({ name: 'direct-test', version: '1' }, modern ? { versionNegotiation: { mode: { pin: '2026-07-28' } } } : {});
  try {
    await client.connect(transport);
    assert.deepEqual(client.getServerVersion(), serverInfo);
    assert.deepEqual(client.getServerCapabilities(), { tools: {} });
    const listed = await client.listTools();
    assert.equal(listed.tools.length, 11);
    assertExecuteInputSchema(listed);
    assert.deepEqual(await client.listTools(), listed);
    if (!modern) await client.ping();
    const result = await client.callTool({ name: 'obs_commands', arguments: { name: 'StartRecord' } });
    assert.equal(JSON.parse(result.content[0].text).command.requestType, 'StartRecord');
    const invalid = await client.callTool({ name: 'obs_execute', arguments: { requests: [{ requestType: 'StartRecord', requestData: { invalid: true } }] } });
    assert.equal(invalid.isError, true);
    await delay(150);
    assert.deepEqual(await client.listTools(), listed);
    assert.deepEqual(await readdir(cwd), []);
  } finally { await client.close(); await rm(cwd, { recursive: true, force: true }); }
});

test('discovery builds fresh tool results in the application process', () => {
  assertExecuteInputSchema(listTools());
  const first = listTools(); first.tools.length = 0;
  assert.equal(listTools().tools.length, 11);
});
