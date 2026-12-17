import { decodeAudio, rewriteInstructions, speechInstructions } from "./inference-input.mjs";

export function createGemini({ apiKey, fetchImpl = fetch, model = "gemini-3.8-flash" } = {}) {
  async function generate(parts, instructions, maxOutputTokens) {
    if (!apiKey) throw new Error("Set GEMINI_API_KEY in the Sayline server environment, then restart Codex.");
    const response = await fetchImpl(
      "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent",
      {
        method: "POST",
        headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: instructions }] },
          contents: [{ role: "user", parts }],
          generationConfig: { maxOutputTokens },
        }),
        signal: AbortSignal.timeout(35_000),
      },
    );
    if (!response.ok) {
      const details = response.status === 429 ? " Check your Gemini project quota." : "";
      throw new Error("Gemini request failed (HTTP " + response.status + ")." + details + " Your draft is still available.");
    }
    const result = await response.json();
    const candidate = result.candidates?.[0];
    if (candidate?.finishReason !== "STOP") return "";
    return candidate.content?.parts?.filter(part => !part.thought && typeof part.text === "string")
      .map(part => part.text).join("\n").trim() ?? "";
  }

  return {
    async transcribe(audio, mimeType) {
      const data = decodeAudio(audio, mimeType).toString("base64");
      const text = await generate([
        { text: "Transcribe the recording verbatim. Return only the spoken words." },
        { inlineData: { mimeType: mimeType === "audio/mp4" ? "audio/m4a" : mimeType, data } },
      ], speechInstructions, 2500);
      if (!text) throw new Error("Gemini did not return a complete transcript. Try recording again.");
      return text;
    },
    async rewrite(transcript, matches) {
      const prompt = await generate(
        [{ text: JSON.stringify({ request: transcript, projectMatches: matches }) }],
        rewriteInstructions, 700,
      );
      if (!prompt) throw new Error("The Gemini rewrite did not complete. Your draft is still available.");
      return prompt;
    },
  };
}
