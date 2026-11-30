import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

/** Verify a package through MCP rather than a separate CLI.
 * @param {string} command @param {string[]} args
 * @param {{version: string, cwd?: string, env?: Record<string, string>}} options */
export async function checkMcp(command, args, { version, cwd, env }) {
  const transport = new StdioClientTransport({ command, args, cwd, env, stderr: 'pipe' });
  const client = new Client({ name: 'package-check', version: '1' });
  try {
    await client.connect(transport, { timeout: 180000 });
    assert.equal(client.getServerVersion()?.version, version);
    const listed = await client.listTools();
    assert.ok(listed.tools.some(tool => tool.name === 'obs_commands'));
    assert.deepEqual(await client.listTools(), listed);
    await client.ping();
    const result = await client.callTool({ name: 'obs_commands', arguments: { name: 'GetVersion' } });
    assert.ok(!result.isError);
    assert.equal(JSON.parse(/** @type {any} */ (result.content[0]).text).command.requestType, 'GetVersion');
  } finally { await client.close(); }
}
