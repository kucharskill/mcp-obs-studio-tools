import { Server } from '@modelcontextprotocol/server';
import { serverInfo } from './package.js';
import { listTools, executeTool } from './tools.js';

/** Direct stdio MCP server. Application operations remain shared in tools.js. */
export function createServer() {
  const server = new Server(serverInfo, { capabilities: { tools: {} } });
  server.setRequestHandler('tools/list', () => listTools());
  server.setRequestHandler('tools/call', (request, context) => executeTool(request.params.name, request.params.arguments ?? {}, context.mcpReq.signal));
  return server;
}
