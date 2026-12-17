import assert from "node:assert/strict";
import test from "node:test";
import { createGemini } from "../src/gemini.mjs";
import { configureProvider } from "../src/provider.mjs";

test("sends WebM and rewrites with project references using the Gemini key header", async () => {
  const requests = [];
  const api = createGemini({ apiKey: "test", fetchImpl: async (url, options) => {
    requests.push({ url, options, body: JSON.parse(options.body) });
    const text = requests.length === 1 ? "Search fix karo, UI same." : "Fix search in search.ts. Preserve the UI.";
    return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [
      { thought: true, text: "internal thought" }, { text },
    ] } }] });
  } });
  const transcript = await api.transcribe("YWJj", "audio/webm");
  const matches = [{ path: "src/search.ts", snippet: "Symbols: useSearch" }];
  assert.equal(transcript, "Search fix karo, UI same.");
  assert.deepEqual(requests[0].body.contents[0].parts[1].inlineData, { mimeType: "audio/webm", data: "YWJj" });
  assert.equal(requests[0].options.headers["x-goog-api-key"], "test");
  assert.equal(requests[0].url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent");
  assert.equal(await api.rewrite(transcript, matches), "Fix search in search.ts. Preserve the UI.");
  assert.deepEqual(JSON.parse(requests[1].body.contents[0].parts[0].text), { request: transcript, projectMatches: matches });
  await assert.rejects(api.transcribe("YWJj", "text/html"), /unsupported/);
  assert.equal(requests.length, 2);
});

test("Gemini fails clearly when no key is set or generation is incomplete", async () => {
  await assert.rejects(createGemini().rewrite("Fix search", []), /GEMINI_API_KEY/);
  const limited = createGemini({ apiKey: "test", fetchImpl: async () => new Response("", { status: 429 }) });
  await assert.rejects(limited.rewrite("Fix search", []), /Gemini project quota/);
  const truncated = createGemini({ apiKey: "test", fetchImpl: async () => Response.json({
    candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "partial" }] } }],
  }) });
  await assert.rejects(truncated.rewrite("Fix search", []), /did not complete/);
});

test("selects Gemini when configured and supports an explicit OpenAI override", () => {
  assert.equal(configureProvider({}).label, "OpenAI");
  assert.equal(configureProvider({ GEMINI_API_KEY: "test" }).label, "Gemini");
  assert.equal(configureProvider({ GEMINI_API_KEY: "test", SAYLINE_PROVIDER: "openai" }).label, "OpenAI");
  assert.throws(() => configureProvider({ SAYLINE_PROVIDER: "other" }), /gemini or openai/);
});
