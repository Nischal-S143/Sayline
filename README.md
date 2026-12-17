# Sayline

Sayline is a local Codex Desktop plugin. Speak in English or Hinglish, or type a request. One click transcribes the audio if needed, adds relevant references from your Git project, and submits the rewritten prompt to the current Codex thread.

## Run in Codex Desktop

1. Install Node.js 22 or later and Git. Set **SAYLINE_PROJECT_ROOT** to the absolute path of the Git project you want Sayline to use. Set **GEMINI_API_KEY** or **OPENAI_API_KEY** in the environment that launches Codex Desktop. Keep the key out of the repository. On Windows, set these as user environment variables, then quit and relaunch Codex Desktop.
2. Open this repository as a local project in Codex Desktop. In the Plugins directory, look for **Sayline** under **Sayline Local** and install it. If the local source is absent, run the command below from the Sayline repository and relaunch Desktop.
3. Open a local Codex thread for the project in **SAYLINE_PROJECT_ROOT**. Select Sayline in the composer and ask “Open the Sayline dictation panel.” Confirm the panel shows the intended project name.
4. Choose **Start mic** and allow microphone access if Desktop asks. Speak, then press **Send to Codex**. To type instead, use the same field and Send button. The panel shows the prompt and matched paths after submission.

```powershell
codex plugin marketplace add .
```

The project path is explicitly bound per server process. Change the environment variable and relaunch Codex before using Sayline with a different project. Direct Send requires a Desktop host that advertises the OpenAI extended messaging capability. If a submission cannot be confirmed, Sayline preserves the prepared prompt and pauses sending so you can check the thread for duplicates.

The selected provider receives microphone audio for transcription and the transcript plus matched paths and symbol names for rewriting. Source file contents stay in the local index. API usage may incur charges. Recordings are kept in memory and capped at two minutes and 3 MiB. When **GEMINI_API_KEY** is set, Sayline uses Gemini by default. Set **SAYLINE_PROVIDER** to **gemini** or **openai** to choose explicitly. **SAYLINE_GEMINI_MODEL** overrides the Gemini default (`gemini-3.8-flash`). With OpenAI, optional environment variables **SAYLINE_SPEECH_MODEL** and **SAYLINE_REWRITE_MODEL** override the defaults (`gpt-transcribe` and `gpt-5-mini`).

## Verify

```powershell
npm test
```

The tests cover file indexing, microphone lifecycle, the OpenAI and Gemini request contracts, plugin resource and protocol wiring, and one-click submission to a simulated Codex host. For a live smoke test, use a disposable repository with a recognizable file or function. Dictate a read-only request mentioning that feature, click Send once, and check that the same thread receives exactly one enhanced request containing the correct reference. Repeat with the microphone disabled to verify the typed path.
