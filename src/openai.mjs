import { decodeAudio, mediaTypes, rewriteInstructions, speechInstructions } from "./inference-input.mjs";

export function createOpenAI({ apiKey, fetchImpl = fetch, speechModel = "gpt-transcribe", rewriteModel = "gpt-5-mini" } = {}) {
  async function request(path, body, json = false) {
    if (!apiKey) throw new Error("Set OPENAI_API_KEY in the Sayline server environment, then restart Codex.");
    const response = await fetchImpl("https://api.openai.com/v1/" + path, {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, ...(json && { "Content-Type": "application/json" }) },
      body: json ? JSON.stringify(body) : body,
      signal: AbortSignal.timeout(35_000),
    });
    if (!response.ok) throw new Error("OpenAI request failed (HTTP " + response.status + "). Your draft is still available.");
    return response.json();
  }

  return {
    async transcribe(audio, mimeType) {
      const bytes = decodeAudio(audio, mimeType);
      const form = new FormData();
      form.set("file", new Blob([bytes], { type: mimeType }), "recording." + mediaTypes[mimeType]);
      form.set("model", speechModel);
      form.set("prompt", speechInstructions);
      const { text } = await request("audio/transcriptions", form);
      if (typeof text !== "string" || !text.trim()) throw new Error("No speech was recognized. Try recording again.");
      return text.trim();
    },

    async rewrite(transcript, matches) {
      const result = await request("responses", {
        model: rewriteModel,
        store: false,
        instructions: rewriteInstructions,
        input: JSON.stringify({ request: transcript, projectMatches: matches }),
        reasoning: { effort: "minimal" },
        max_output_tokens: 700,
      }, true);
      const prompt = result.output?.filter(item => item.type === "message")
        .flatMap(item => item.content ?? []).filter(item => item.type === "output_text")
        .map(item => item.text).join("\n").trim();
      if (result.status !== "completed" || !prompt) throw new Error("The rewrite did not complete. Your draft is still available.");
      return prompt;
    },
  };
}
