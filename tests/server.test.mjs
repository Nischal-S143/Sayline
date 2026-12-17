import assert from "node:assert/strict";
import path from "node:path";
import { PassThrough } from "node:stream";
import { createInterface } from "node:readline";
import { spawn } from "node:child_process";
import test from "node:test";
import { createServer, runStdio } from "../src/server.mjs";

test("serves the MCP panel and preserves the transcribe-to-rewrite contract", async t => {
  const expected = [{ path: "src/search.ts", snippet: "Symbols: useSearch" }];
  const server = createServer({
    root: process.cwd(),
    indexFactory: () => ({
      warm: async () => {},
      search: async query => {
        assert.equal(query, "search theek karo, UI same");
        return expected;
      },
    }),
    api: {
      transcribe: async (audio, mimeType) => {
        assert.deepEqual([audio, mimeType], ["YWJj", "audio/webm"]);
        return "search theek karo, UI same";
      },
      rewrite: async (transcript, matches) => {
        assert.equal(transcript, "search theek karo, UI same");
        assert.deepEqual(matches, expected);
        return "Fix useSearch in src/search.ts. Preserve the UI.";
      },
    },
  });
  t.after(server.close);
  const call = (name, args = {}) => server.dispatch({ method: "tools/call", params: { name, arguments: args } });
  const listing = await server.dispatch({ method: "tools/list" });
  const panelUri = listing.tools.find(tool => tool.name === "open_sayline")._meta.ui.resourceUri;
  const { contents: [resource] } = await server.dispatch({ method: "resources/read", params: { uri: panelUri } });
  assert.equal(resource.mimeType, "text/html;profile=mcp-app");
  assert.deepEqual(resource._meta.ui.permissions, { microphone: {} });
  const bundled = /<script type="module">([\s\S]+)<\/script>/.exec(resource.text)?.[1];
  assert.ok(bundled);
  const syntax = spawn(process.execPath, ["--input-type=module", "--check"], { stdio: ["pipe", "ignore", "inherit"] });
  syntax.stdin.end(bundled);
  assert.equal(await new Promise(resolve => syntax.once("exit", resolve)), 0);
  assert.equal((await call("status")).structuredContent.project, path.basename(process.cwd()));
  const recorded = await call("transcribe", { audio: "YWJj", mimeType: "audio/webm" });
  const rewritten = await call("rewrite", recorded.structuredContent);
  assert.deepEqual(rewritten.structuredContent, {
    prompt: "Fix useSearch in src/search.ts. Preserve the UI.", matches: ["src/search.ts"],
  });
  assert.equal((await call("rewrite", { transcript: "  " })).isError, true);
});

test("stdio negotiates, returns MCP errors, and fails clearly without a selected project", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const consumer = createInterface({ input: output });
  const replies = consumer[Symbol.asyncIterator]();
  const server = runStdio(input, output, {});
  async function send(id, method, params) {
    input.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    const { value } = await replies.next();
    const reply = JSON.parse(value);
    assert.equal(reply.id, id);
    return reply;
  }
  try {
    assert.equal((await send(1, "initialize", { protocolVersion: "2025-11-25" })).result.serverInfo.name, "sayline");
    assert.equal((await send(2, "invalid")).error.code, -32601);
    const unavailable = await send(3, "tools/call", { name: "status" });
    assert.equal(unavailable.result.isError, true);
    assert.match(unavailable.result.content[0].text, /SAYLINE_PROJECT_ROOT/);
  } finally {
    server.close();
    consumer.close();
    input.end();
    output.end();
  }
});
