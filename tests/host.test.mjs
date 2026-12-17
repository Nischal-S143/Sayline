import assert from "node:assert/strict";
import test from "node:test";
import { connectHost } from "../public/host.mjs";

function mockHost(t, supportsSend = true) {
  const received = [];
  let listener;
  let respond;
  const parent = {
    postMessage(message, origin) {
      assert.equal(origin, "*");
      received.push(message);
      if (message.method === "ui/initialize") {
        respond(message.id, {
          hostCapabilities: supportsSend ? { experimental: { "openai/message": {} } } : {},
          hostContext: { platform: "desktop" },
        });
      }
    },
  };
  function incoming(data, source = parent) {
    listener?.({ source, data: { jsonrpc: "2.0", ...data } });
  }
  respond = (id, result, source) => incoming({ id, result }, source);
  const view = {
    parent,
    addEventListener(type, callback) {
      assert.equal(type, "message");
      listener = callback;
    },
    removeEventListener(type, callback) {
      assert.equal(type, "message");
      assert.equal(listener, callback);
      listener = undefined;
    },
  };
  const connecting = connectHost(view);
  t.after(async () => {
    if (listener) (await connecting).close();
  });
  return { connecting, received, respond, incoming };
}

test("initializes the panel and sends one user prompt into the active conversation", async (t) => {
  const { connecting, received, respond } = mockHost(t);
  const host = await connecting;
  assert.equal(host.canSend, true);
  assert.equal(host.hostContext.platform, "desktop");
  assert.equal(received[0].method, "ui/initialize");
  assert.equal(received[0].params.protocolVersion, "2026-01-26");
  assert.equal(received[1].method, "ui/notifications/initialized");

  const sending = host.send("Fix search");
  assert.deepEqual(received[2], {
    jsonrpc: "2.0",
    id: 2,
    method: "ui/message",
    params: {
      role: "user",
      content: [{ type: "text", text: "Fix search" }],
      _meta: { "openai/message": { target: "active", send: true } },
    },
  });
  respond(2, { isError: true }, {});
  respond(2, {});
  await sending;
  assert.equal(received.filter((message) => message.method === "ui/message").length, 1);
});

test("surfaces tool failures and rejects unsuccessful submissions", async (t) => {
  const { connecting, received, respond } = mockHost(t);
  const host = await connecting;
  const rewriting = host.callTool("rewrite", { text: "Fix search" });
  assert.deepEqual(received[2].params, { name: "rewrite", arguments: { text: "Fix search" } });
  respond(2, { isError: true, content: [{ type: "text", text: "Project not selected" }] });
  await assert.rejects(rewriting, /Project not selected/);
  const sending = host.send("Fix search");
  respond(3, { isError: true });
  await assert.rejects(sending, /did not accept/);
});

test("keeps direct Send unavailable on hosts without the OpenAI extension", async (t) => {
  const { connecting, received } = mockHost(t, false);
  const host = await connecting;
  assert.equal(host.canSend, false);
  await assert.rejects(host.send("Fix search"), /does not support direct Send/);
  assert.equal(received.length, 2);
});
