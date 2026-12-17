const MIME_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4'];
export const MAX_RECORDING_MS = 120_000;
export const MAX_AUDIO_BYTES = 3 * 1024 * 1024;

export async function startRecording({ onEnd } = {}) {
  const mediaDevices = globalThis.navigator?.mediaDevices;
  const Recorder = globalThis.MediaRecorder;
  if (!mediaDevices?.getUserMedia || !Recorder) {
    throw new Error('Microphone recording is unavailable in this Codex panel.');
  }
  const mimeType = MIME_TYPES.find(type => Recorder.isTypeSupported(type));
  if (!mimeType) throw new Error('No supported microphone format is available.');

  let stream;
  try {
    stream = await mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
  } catch (error) {
    if (error.name === 'NotAllowedError') {
      throw new Error('Microphone access was denied. Check Sayline’s device access in Codex.', { cause: error });
    }
    if (error.name === 'NotFoundError') {
      throw new Error('No microphone was found.', { cause: error });
    }
    throw error;
  }

  let released = false;
  let timer;
  function release() {
    clearTimeout(timer);
    if (released) return;
    released = true;
    for (const track of stream.getTracks()) track.stop();
  }

  let recorder;
  let stopRequested = false;
  let settled = false;
  let size = 0;
  const chunks = [];
  let resolveResult;
  const result = new Promise(resolve => { resolveResult = resolve; });

  function settle(value) {
    if (settled) return;
    settled = true;
    release();
    resolveResult(value);
    chunks.length = 0;
    onEnd?.(value.error);
  }

  function requestStop() {
    if (stopRequested || settled || recorder.state === 'inactive') return;
    stopRequested = true;
    try {
      recorder.stop();
    } catch (error) {
      settle({ error });
    }
  }

  try {
    recorder = new Recorder(stream, { mimeType, audioBitsPerSecond: 64_000 });
    recorder.addEventListener('dataavailable', ({ data }) => {
      if (settled || !data.size) return;
      size += data.size;
      if (size > MAX_AUDIO_BYTES) {
        requestStop();
        settle({ error: new Error('Recording is too large. Try a shorter request.') });
        return;
      }
      chunks.push(data);
    });
    recorder.addEventListener('error', event => {
      settle({ error: event.error ?? new Error('Microphone recording failed.') });
    });
    recorder.addEventListener('stop', () => {
      settle(chunks.length
        ? { blob: new Blob(chunks, { type: mimeType }) }
        : { error: new Error('No audio was captured. Try recording again.') });
    });
    recorder.start(1_000);
    timer = setTimeout(requestStop, MAX_RECORDING_MS);
  } catch (error) {
    release();
    throw error;
  }

  return {
    async stop() {
      requestStop();
      const { blob, error } = await result;
      if (error) throw error;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 8192) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      }
      return { audio: btoa(binary), mimeType };
    },
    cancel() {
      requestStop();
      settle({ error: new DOMException('Microphone recording canceled.', 'AbortError') });
    },
  };
}
