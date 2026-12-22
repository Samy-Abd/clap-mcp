import { McpServer } from '@modelcontextprotocol/server';
import { registerGetLibrary } from './get-library.js';
import { createRefractClient } from './refract-client.js';
import { registerSearchLibrary } from './search-library.js';

export function createServerFactory(token) {
  const client = createRefractClient({ token });

  return function createServer() {
    const server = new McpServer({ name: 'refract-mcp', version: '0.1.0' });
    registerSearchLibrary(server, client);
    registerGetLibrary(server, client);
    return server;
  };
}
