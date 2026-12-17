import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_AUDIO_BYTES, startRecording } from '../public/voice.mjs';

function fakeMicrophone(t, data = new Blob([new Uint8Array([1, 2, 3])])) {
  const calls = { getUserMedia: 0, release: 0, stop: 0, recorder: null };
  const fakeTrack = { stop: () => { calls.release += 1; } };
  class FakeRecorder extends EventTarget {
    static isTypeSupported(type) { return type === 'audio/webm'; }
    constructor() {
      super();
      calls.recorder = this;
    }
    start() { this.state = 'recording'; }
    stop() {
      calls.stop += 1;
      this.state = 'inactive';
      queueMicrotask(() => {
        this.dispatchEvent(Object.assign(new Event('dataavailable'), { data }));
        this.dispatchEvent(new Event('stop'));
      });
    }
  }
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { async getUserMedia() {
      calls.getUserMedia += 1;
      return { getTracks: () => [fakeTrack] };
    } } },
  });
  const previousRecorder = globalThis.MediaRecorder;
  globalThis.MediaRecorder = FakeRecorder;
  t.after(() => {
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
    else delete globalThis.navigator;
    if (previousRecorder) globalThis.MediaRecorder = previousRecorder;
    else delete globalThis.MediaRecorder;
  });
  return calls;
}

test('stop includes the final audio, encodes it, and releases the microphone once', async t => {
  const calls = fakeMicrophone(t);
  const ends = [];
  const recording = await startRecording({ onEnd: error => ends.push(error) });
  assert.equal(calls.getUserMedia, 1);
  assert.equal(calls.release, 0);
  const first = recording.stop();
  const again = recording.stop();
  assert.deepEqual(await first, { audio: 'AQID', mimeType: 'audio/webm' });
  assert.deepEqual(await again, await first);
  assert.equal(calls.stop, 1);
  assert.equal(calls.release, 1);
  assert.deepEqual(ends, [undefined]);
});

test('cancel discards audio and releases the microphone immediately', async t => {
  const calls = fakeMicrophone(t);
  const recording = await startRecording();
  recording.cancel();
  assert.equal(calls.release, 1);
  await assert.rejects(recording.stop(), { name: 'AbortError' });
});

test('missing and oversized audio are reported and release the microphone', async t => {
  const empty = fakeMicrophone(t, new Blob());
  await assert.rejects((await startRecording()).stop(), /No audio/);
  assert.equal(empty.release, 1);
  const oversized = fakeMicrophone(t, new Blob([new Uint8Array(MAX_AUDIO_BYTES + 1)]));
  await assert.rejects((await startRecording()).stop(), /too large/);
  assert.equal(oversized.release, 1);
});

test('an asynchronous recorder error releases the track before Send', async t => {
  const calls = fakeMicrophone(t);
  const recording = await startRecording();
  const error = new Error('Microphone disconnected');
  calls.recorder.dispatchEvent(Object.assign(new Event('error'), { error }));
  assert.equal(calls.release, 1);
  await assert.rejects(recording.stop(), error);
});
