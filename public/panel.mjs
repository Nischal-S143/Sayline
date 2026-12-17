const elements = Object.fromEntries(
  ["project", "composer", "draft", "mic", "discard", "send", "status", "receipt", "receipt-label", "prompt", "matches"]
    .map(id => [id, document.getElementById(id)]),
);
let host;
let ready = false;
let busy = false;
let recorder;
let audio;
let uncertainSend = false;

function status(text, error = false) {
  elements.status.textContent = text;
  elements.status.dataset.error = error;
}

function sync() {
  elements.mic.disabled = !ready || busy;
  elements.discard.hidden = !recorder && !audio;
  elements.discard.disabled = busy;
  elements.mic.textContent = recorder ? "Stop mic" : "Start mic";
  elements.mic.setAttribute("aria-pressed", String(Boolean(recorder)));
  elements.send.disabled = !ready || !host?.canSend || busy || uncertainSend ||
    !(recorder || audio || elements.draft.value.trim());
  elements.draft.readOnly = busy;
}

async function collectRecording() {
  if (!recorder) return;
  const active = recorder;
  recorder = undefined;
  audio = await active.stop();
}

function discard() {
  recorder?.cancel();
  recorder = undefined;
  audio = undefined;
  status("Recording discarded.");
  sync();
}

elements.discard.addEventListener("click", discard);
elements.draft.addEventListener("input", sync);
elements.mic.addEventListener("click", async () => {
  busy = true;
  sync();
  try {
    if (recorder) {
      await collectRecording();
      status("Recording ready. Press Send to transcribe and submit.");
    } else {
      const next = await startRecording({ onEnd(error) {
        if (!recorder) return;
        status(error ? error.message : "Recording ended. Press Send to use it.", Boolean(error));
        sync();
      } });
      audio = undefined;
      recorder = next;
      status("Recording… Press Send when you finish speaking.");
    }
  } catch (error) {
    status(error.message, true);
  } finally {
    busy = false;
    sync();
  }
});

elements.composer.addEventListener("submit", async event => {
  event.preventDefault();
  if (elements.send.disabled) return;
  busy = true;
  sync();
  try {
    await collectRecording();
    if (audio) {
      status("Transcribing…");
      const speech = await host.callTool("transcribe", audio);
      const spoken = speech.structuredContent?.transcript;
      if (!spoken) throw new Error("No transcript was returned.");
      elements.draft.value = [elements.draft.value.trim(), spoken].filter(Boolean).join("\n");
      audio = undefined;
    }
    status("Finding project context and rewriting…");
    const rewrite = await host.callTool("rewrite", { transcript: elements.draft.value.trim() });
    const { prompt, matches = [] } = rewrite.structuredContent ?? {};
    if (!prompt) throw new Error("No rewritten prompt was returned.");
    elements.prompt.textContent = prompt;
    elements.matches.replaceChildren(...matches.map(match => {
      const li = document.createElement("li");
      li.textContent = match;
      return li;
    }));
    elements["receipt-label"].textContent = "Prepared prompt";
    elements.receipt.hidden = false;
    status("Sending to this Codex thread…");
    try {
      await host.send(prompt);
    } catch (error) {
      uncertainSend = true;
      elements.receipt.open = true;
      throw new Error(error.message + " Check the thread before sending another message. The prepared prompt is below.");
    }
    elements["receipt-label"].textContent = "Sent prompt";
    elements.draft.value = "";
    status("Sent to this Codex thread.");
  } catch (error) {
    status(error.message, true);
  } finally {
    busy = false;
    sync();
  }
});

window.addEventListener("pagehide", () => {
  recorder?.cancel();
  host?.close();
});

try {
  host = await connectHost();
  host.onNotification("ui/notifications/host-context-changed", sync);
  const response = await host.callTool("status", {});
  elements.project.textContent = response.structuredContent?.project || "Project connected";
  ready = Boolean(host.canSend);
  const provider = response.structuredContent?.provider;
  status(ready ? (provider ? provider + " rewrites your request before it goes to this thread." : "Send rewrites your request and submits it to this thread.") :
    "This Codex host did not advertise direct Send for the panel.", !ready);
} catch (error) {
  elements.project.textContent = "Setup required";
  status(error.message, true);
}
sync();
