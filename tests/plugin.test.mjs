import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("the plugin manifest launches its MCP panel from the installed plugin directory", async () => {
  const url = new URL("../.mcp.json", import.meta.url);
  const { sayline } = JSON.parse(await readFile(url, "utf8")).mcpServers;
  assert.equal(sayline.cwd, ".");
  assert.equal(sayline.args[0], "src/server.mjs");
  const reply = JSON.parse(execFileSync(process.execPath, sayline.args, {
    cwd: fileURLToPath(new URL(sayline.cwd + "/", url)),
    input: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) + "\n",
    encoding: "utf8",
    timeout: 5000,
  }));
  assert.ok(reply.result.tools.some(tool => tool.name === "open_sayline"));
});
