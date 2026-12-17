import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { createServer } from "../src/server.mjs";

async function until(predicate) {
  for (let i = 0; i < 1600; i++) {
    if (predicate()) return;
    await delay(50);
  }
  assert.fail("Sayline panel did not reach the expected state");
}

async function drivePanel(dispatch, audio) {
  const listing = await dispatch({ method: "tools/list" });
  const opener = listing.tools.find(tool => tool.name === "open_sayline");
  const target = opener._meta.ui.resourceUri;
  const opened = await dispatch({ method: "tools/call", params: { name: "open_sayline" } });
  assert.equal(opened.isError, undefined);
  const { contents: [resource] } = await dispatch({ method: "resources/read", params: { uri: target } });
  assert.deepEqual(resource._meta.ui.permissions, { microphone: {} });
  const script = /<script type="module">([\s\S]+)<\/script>/.exec(resource.text)?.[1];
  assert.ok(script);

  const elements = new Map();
  const messages = [];
  const sent = [];
  let trackStops = 0;
  class Element extends EventTarget {
    constructor() {
      super();
      Object.assign(this, { value: "", textContent: "", dataset: {}, disabled: true });
    }
    setAttribute() {}
    replaceChildren(...children) { this.children = children; }
  }
  const document = {
    createElement: () => new Element(),
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new Element());
      return elements.get(id);
    },
  };
  class Recorder extends EventTarget {
    static isTypeSupported(type) { return type === "audio/webm"; }
    start() { this.state = "recording"; }
    stop() {
      this.state = "inactive";
      const chunk = Object.assign(new Event("dataavailable"), { data: new Blob([audio], { type: "audio/webm" }) });
      this.dispatchEvent(chunk);
      this.dispatchEvent(new Event("stop"));
    }
  }
  const window = new EventTarget();
  window.parent = {
    async postMessage(message) {
      if (!message.id) return;
      messages.push(message);
      let result;
      switch (message.method) {
        case "ui/initialize":
          result = { hostCapabilities: { experimental: { "openai/message": {} } } };
          break;
        case "tools/call":
          result = await dispatch({ method: message.method, params: message.params });
          break;
        case "ui/message":
          sent.push(message.params);
          result = {};
          break;
        default: throw new Error("Unexpected UI method: " + message.method);
      }
      window.dispatchEvent(Object.assign(new Event("message"), {
        source: window.parent, data: { jsonrpc: "2.0", id: message.id, result },
      }));
    },
  };
  await runInNewContext("(async () => {\n" + script + "\n})()", {
    document, window, MediaRecorder: Recorder, Blob, btoa, setTimeout, clearTimeout,
    navigator: { mediaDevices: { async getUserMedia() {
      return { getTracks: () => [{ stop: () => trackStops++ }] };
    } } },
  });
  try {
    const mic = elements.get("mic");
    assert.equal(mic.disabled, false, elements.get("status").textContent);
    mic.dispatchEvent(new Event("click"));
    await until(() => !elements.get("send").disabled);
    const form = elements.get("composer");
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await until(() =>
      (elements.get("status").textContent === "Sent to this Codex thread." || String(elements.get("status").dataset.error) === "true"));
    assert.equal(elements.get("status").textContent, "Sent to this Codex thread.",
      "Panel stopped after " + (messages.at(-1)?.params?.name ?? messages.at(-1)?.method));
    assert.equal(trackStops, 1);
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(sent[0]._meta)), {
      "openai/message": { target: "active", send: true },
    });
    const prompt = sent[0].content[0].text;
    assert.match(prompt, /src\/context\.mjs/);
    assert.match(prompt, /do not (?:modify|edit)|without (?:modifying|editing)|read.only/i);
    assert.deepEqual(messages.filter(message => message.method === "tools/call").map(message => message.params.name),
      ["status", "transcribe", "rewrite"]);
  } finally { window.dispatchEvent(new Event("pagehide")); }
}

test("panel opens, records, rewrites and sends exactly once despite a double click", async t => {
  const transcript = "Explain ranking in context.mjs. Do not edit files.";
  const server = createServer({
    root: process.cwd(), provider: "Gemini",
    indexFactory: () => ({
      warm: async () => {},
      search: async request => {
        assert.equal(request, transcript);
        return [{ path: "src/context.mjs", snippet: "Symbols: createProjectIndex" }];
      },
    }),
    api: {
      async transcribe(audio, mimeType) {
        assert.equal(Buffer.from(audio, "base64").toString(), "test mic audio");
        assert.equal(mimeType, "audio/webm");
        return transcript;
      },
      async rewrite(request, matches) {
        assert.equal(request, transcript);
        return "Explain the ranking in " + matches[0].path + ". Do not edit files.";
      },
    },
  });
  t.after(server.close);
  await drivePanel(server.dispatch, Buffer.from("test mic audio"));
});

test("installed Gemini server completes the same audio-to-Send flow", {
  skip: !process.env.SAYLINE_LIVE_LAUNCHER || !process.env.SAYLINE_LIVE_AUDIO,
}, async () => {
  const child = spawn(process.execPath, [process.env.SAYLINE_LIVE_LAUNCHER], {
    stdio: ["pipe", "pipe", "inherit"], windowsHide: true,
  });
  const exited = once(child, "exit");
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let seq = 0;
  async function dispatch(request) {
    const id = ++seq;
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, ...request }) + "\n");
    const { value, done } = await replies.next();
    if (done) assert.fail("Installed Sayline closed before replying");
    const parsed = JSON.parse(value);
    assert.equal(parsed.id, id);
    assert.equal(parsed.error, undefined);
    return parsed.result;
  }
  try {
    const status = await dispatch({ method: "tools/call", params: { name: "status" } });
    assert.equal(status.structuredContent?.provider, "Gemini");
    await drivePanel(dispatch, await readFile(process.env.SAYLINE_LIVE_AUDIO));
  } finally {
    child.stdin.end();
    await exited;
  }
});
