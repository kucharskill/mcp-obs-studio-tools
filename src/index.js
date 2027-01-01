#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { applyEnvFileOption } from './config.js';
import { createServer } from './mcp.js';
import { errorMessage } from './obs.js';
import { shutdownObs } from './connection.js';

try {
  const args = applyEnvFileOption(process.argv.slice(2));
  // Keep the former MCP startup argument compatible with existing client settings.
  if (args.length && !(args.length === 1 && args[0] === 'mcp')) throw new Error('Start obs-mcp with optional --env-file PATH.');
  const handle = serveStdio(createServer);
  const close = () => { void Promise.all([shutdownObs(), handle.close()]).catch(error => { console.error(errorMessage(error)); process.exitCode = 1; }); };
  process.stdin.once('end', close);
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
} catch (error) {
  console.error(errorMessage(error));
  process.exitCode = 1;
}
