import assert from "node:assert/strict";
import test from "node:test";
import { createOpenAI } from "../src/openai.mjs";

test("submits supported audio and sends only bounded project references to rewrite", async () => {
  const calls = [];
  const api = createOpenAI({ apiKey: "test", fetchImpl: async (url, options) => {
    calls.push({ url, ...options });
    return Response.json(url.endsWith("transcriptions") ? { text: " search ko fix karo " } : {
      status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: "Fix search in search.ts." }] }],
    });
  } });
  assert.equal(await api.transcribe("YWJj", "audio/webm"), "search ko fix karo");
  assert.equal(calls[0].body.get("file").name, "recording.webm");
  const matches = [{ path: "search.ts", snippet: "search" }];
  assert.equal(await api.rewrite("search ko fix karo", matches), "Fix search in search.ts.");
  const payload = JSON.parse(calls[1].body);
  assert.equal(payload.store, false);
  assert.deepEqual(JSON.parse(payload.input).projectMatches, matches);
  await assert.rejects(api.transcribe("YWJj", "text/html"), /unsupported/);
  assert.equal(calls.length, 2);
});

test("requires credentials without making a network request", async () => {
  const api = createOpenAI({ fetchImpl: () => assert.fail("unexpected network request") });
  await assert.rejects(api.rewrite("Fix search", []), /OPENAI_API_KEY/);
});
