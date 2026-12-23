import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

export const token = "refract-fake-test-token";
const root = fileURLToPath(new URL("../../", import.meta.url));

export async function connect(t, scenario, { options, onElicit, env = {} } = {}) {
  const client = new Client({ name: "refract-mcp-tests", version: "1.0.0" }, options);
  if (onElicit) client.setRequestHandler("elicitation/create", onElicit);
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "./test/fixtures/refract-fetch.js", "src/index.js"],
    cwd: root,
    env: {
      REFRACT_TOKEN: token, REFRACT_TEST_SCENARIO: scenario,
      MCP_TOOL_PROFILE: 'full', MCP_EXPORT_DATASETS: 'library,watchlist,history,ratings,lists,list_items',
      ...env,
    },
    stderr: "ignore",
  }));
  return client;
}
