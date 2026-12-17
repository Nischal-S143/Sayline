import { readFile, realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import path from "node:path";
import { createProjectIndex } from "./context.mjs";
import { createOpenAI } from "./openai.mjs";

const uri = "ui://sayline/panel.html";
const mimeType = "text/html;profile=mcp-app";
const permissions = { microphone: {} };
const tool = (name, description, properties = {}) => ({
  name, description,
  inputSchema: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: name === "transcribe" || name === "rewrite" },
  _meta: { ui: name === "open_sayline" ? {
    resourceUri: uri, visibility: ["model", "app"],
  } : { visibility: ["app"] } },
});
const tools = [
  tool("open_sayline", "Open the Sayline microphone and Send panel for this Codex conversation."),
  tool("status", "Read the Sayline project name and readiness."),
  tool("transcribe", "Transcribe a microphone recording.", {
    audio: { type: "string", maxLength: 4_194_304 },
    mimeType: { type: "string", enum: ["audio/webm", "audio/ogg", "audio/mp4", "audio/wav"] },
  }),
  tool("rewrite", "Rewrite a transcript with relevant references from the configured project.", {
    transcript: { type: "string", minLength: 1, maxLength: 8000 },
  }),
];
const resource = { uri, name: "Sayline", mimeType };
const result = (structuredContent, text = "OK") => ({ content: [{ type: "text", text }], structuredContent });

async function panelHtml() {
  const names = ["panel.html", "panel.css", "host.mjs", "voice.mjs", "panel.mjs"];
  const [html, css, host, voice, panel] = await Promise.all(names.map(name => readFile(new URL("../public/" + name, import.meta.url), "utf8")));
  const moduleScope = (source, binding) => {
    const moduleBody = source.replace(/^export (?=(?:async )?function |const )/gm, "");
    return "const " + binding + " = (() => {\n" + moduleBody + "\nreturn " + binding + ";\n})();";
  };
  const js = [moduleScope(host, "connectHost"), moduleScope(voice, "startRecording"), panel].join("\n");
  return html.replace("<!--STYLES-->", () => "<style>" + css + "</style>")
    .replace("<!--SCRIPT-->", () => '<script type="module">' + js.replace(/<\/script/gi, "<\\/script") + "</script>");
}

export function createServer({ root, api, indexFactory = createProjectIndex } = {}) {
  let index;
  let directory;
  let timer;
  let setup;

  async function project() {
    if (!root || !path.isAbsolute(root)) throw new Error("Set SAYLINE_PROJECT_ROOT to the absolute path of your Git project, then restart Codex.");
    setup ??= (async () => {
      directory = await realpath(root);
      index = indexFactory(directory);
      await index.warm();
      timer = setInterval(() => index.warm().catch(() => {}), 5000);
      timer.unref();
    })().catch(() => {
      setup = undefined;
      throw new Error("Sayline could not index the configured folder. Check that it is a Git project and Git is on PATH.");
    });
    await setup;
    return { index, directory };
  }

  async function dispatch({ method, params }) {
    switch (method) {
      case "initialize":
        return {
          protocolVersion: ["2025-03-26", "2025-06-18", "2025-11-25"].includes(params?.protocolVersion) ? params.protocolVersion : "2025-11-25",
          capabilities: { tools: {}, resources: {} }, serverInfo: { name: "sayline", version: "0.1.0" },
        };
      case "ping": return {};
      case "tools/list": return { tools };
      case "resources/list": return { resources: [resource] };
      case "resources/templates/list": return { resourceTemplates: [] };
      case "resources/read":
        if (params?.uri !== uri) throw Object.assign(new Error("Unknown resource"), { rpcCode: -32002 });
        return { contents: [{ uri, mimeType, text: await panelHtml(), _meta: { ui: { permissions } } }] };
      case "tools/call":
        try {
          const args = params.arguments ?? {};
          if (params.name === "open_sayline") {
            void project().catch(() => {});
            return result({}, "Sayline is open. Use the panel microphone or type a draft, then press Send to submit it to this Codex thread.");
          }
          if (params.name === "status") return result({ project: path.basename((await project()).directory) });
          if (params.name === "transcribe") {
            await project();
            return result({ transcript: await api.transcribe(args.audio, args.mimeType) });
          }
          if (params.name === "rewrite") {
            if (typeof args.transcript !== "string" || !args.transcript.trim() || args.transcript.length > 8000) {
              throw new Error("Enter a request of 1 to 8,000 characters.");
            }
            const transcript = args.transcript.trim();
            const matches = await (await project()).index.search(transcript);
            return result({ prompt: await api.rewrite(transcript, matches), matches: matches.map(match => match.path) });
          }
          throw new Error("Unknown Sayline tool.");
        } catch (error) {
          return { isError: true, content: [{ type: "text", text: error.message || "Sayline could not complete the request." }] };
        }
      default: throw Object.assign(new Error("Method not found"), { rpcCode: -32601 });
    }
  }
  return { dispatch, close: () => clearInterval(timer) };
}

export function runStdio(input = process.stdin, output = process.stdout, env = process.env) {
  const server = createServer({
    root: env.SAYLINE_PROJECT_ROOT,
    api: createOpenAI({ apiKey: env.OPENAI_API_KEY, speechModel: env.SAYLINE_SPEECH_MODEL, rewriteModel: env.SAYLINE_REWRITE_MODEL }),
  });
  const lines = createInterface({ input, crlfDelay: Infinity });
  const send = payload => output.write(JSON.stringify(payload) + "\n");
  lines.on("line", async line => {
    let message;
    try {
      if (line.length > 4_210_000) throw new Error("Oversized message");
      message = JSON.parse(line);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Invalid JSON-RPC payload" } });
      return;
    }
    if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
      send({ jsonrpc: "2.0", id: message?.id ?? null, error: { code: -32600, message: "Invalid request" } });
      return;
    }
    if (!Object.hasOwn(message, "id")) return;
    try {
      send({ jsonrpc: "2.0", id: message.id, result: await server.dispatch(message) });
    } catch (error) {
      send({ jsonrpc: "2.0", id: message.id, error: { code: error.rpcCode ?? -32603, message: error.rpcCode ? error.message : "Sayline request failed" } });
    }
  });
  lines.on("close", server.close);
  return lines;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runStdio();
