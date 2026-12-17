import { createGemini } from "./gemini.mjs";
import { createOpenAI } from "./openai.mjs";

export function configureProvider(env) {
  const name = env.SAYLINE_PROVIDER?.trim().toLowerCase() || (env.GEMINI_API_KEY ? "gemini" : "openai");
  if (name === "gemini") {
    return { label: "Gemini", api: createGemini({ apiKey: env.GEMINI_API_KEY, model: env.SAYLINE_GEMINI_MODEL }) };
  }
  if (name === "openai") {
    return { label: "OpenAI", api: createOpenAI({
      apiKey: env.OPENAI_API_KEY, speechModel: env.SAYLINE_SPEECH_MODEL, rewriteModel: env.SAYLINE_REWRITE_MODEL,
    }) };
  }
  throw new Error("Set SAYLINE_PROVIDER to gemini or openai.");
}
