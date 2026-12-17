export async function connectHost(view = globalThis.window) {
  if (!view?.parent || view.parent === view) {
    throw new Error("Open Sayline from a Codex Desktop project conversation.");
  }

  const pending = new Map();
  const subscriptions = new Map();
  const initialNotifications = new Map();
  let nextId = 0;
  let closed = false;

  function post(message) {
    // An MCP Apps sandbox proxy can have an opaque origin.
    view.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
  }

  function request(method, params) {
    if (closed) return Promise.reject(new Error("The Codex connection is closed."));
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error(method === "ui/message"
          ? "Codex did not confirm the send. Check the thread before retrying."
          : "Codex did not respond in time."));
      }, method === "ui/initialize" ? 10000 : 90000);
      pending.set(id, { resolve, reject, timeout });
      try {
        post({ id, method, params });
      } catch (error) {
        clearTimeout(timeout);
        pending.delete(id);
        reject(error);
      }
    });
  }

  function onMessage(event) {
    if (event.source !== view.parent || event.data?.jsonrpc !== "2.0") return;
    const message = event.data;
    if (typeof message.method === "string") {
      if (message.id !== undefined) {
        if (message.method === "ping" || message.method === "ui/resource-teardown") {
          post({ id: message.id, result: {} });
          if (message.method === "ui/resource-teardown") {
            subscriptions.get(message.method)?.(message.params);
            close();
          }
        } else {
          post({ id: message.id, error: { code: -32601, message: "Method not found" } });
        }
      } else {
        if (message.method === "ui/notifications/tool-input" ||
            message.method === "ui/notifications/tool-result" ||
            message.method === "ui/notifications/host-context-changed") {
          initialNotifications.set(message.method, message.params);
        }
        subscriptions.get(message.method)?.(message.params);
      }
      return;
    }

    const operation = pending.get(message.id);
    if (!operation || (!Object.hasOwn(message, "result") && !message.error)) return;
    pending.delete(message.id);
    clearTimeout(operation.timeout);
    if (message.error) {
      operation.reject(new Error(message.error.message || "Codex rejected the request."));
    } else {
      operation.resolve(message.result);
    }
  }

  function close() {
    closed = true;
    view.removeEventListener("message", onMessage);
    for (const operation of pending.values()) {
      clearTimeout(operation.timeout);
      operation.reject(new Error("The Codex connection is closed."));
    }
    pending.clear();
    subscriptions.clear();
    initialNotifications.clear();
  }

  view.addEventListener("message", onMessage);
  try {
    const initialized = await request("ui/initialize", {
      protocolVersion: "2026-01-26",
      appCapabilities: { availableDisplayModes: ["inline"] },
      appInfo: { name: "Sayline", version: "0.1.0" },
    });
    const canSend = initialized?.hostCapabilities?.experimental?.["openai/message"] != null;

    post({ method: "ui/notifications/initialized", params: {} });

    return {
      canSend,
      hostContext: initialized?.hostContext ?? {},
      close,
      onNotification(method, handler) {
        subscriptions.set(method, handler);
        if (initialNotifications.has(method)) handler(initialNotifications.get(method));
        return () => {
          if (subscriptions.get(method) === handler) subscriptions.delete(method);
        };
      },
      async callTool(name, args) {
        const result = await request("tools/call", { name, arguments: args });
        if (result?.isError) {
          throw new Error(result.content?.find((block) => block.type === "text")?.text ||
            "The Sayline tool failed.");
        }
        return result;
      },
      async send(prompt) {
        if (!canSend) throw new Error("This Codex host does not support direct Send.");
        if (typeof prompt !== "string" || !prompt.trim()) throw new Error("Enter a prompt to send.");
        const result = await request("ui/message", {
          role: "user",
          content: [{ type: "text", text: prompt }],
          _meta: { "openai/message": { target: "active", send: true } },
        });
        if (!result || result.isError) throw new Error("Codex did not accept the prompt.");
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}
