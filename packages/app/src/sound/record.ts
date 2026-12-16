// Recording from the microphone. The browser writes the recording in whatever it prefers (Opus in WebM, or AAC in MP4);
// it is decoded and kept as a soundbite like any other sound.

export interface Recording {
  /** Stops, and resolves with what was recorded. */
  stop(): Promise<{ bytes: Uint8Array; mime: string }>;
  /** Stops and throws everything away. */
  cancel(): void;
  /** How loud it is right now, 0 to 1, for a level meter. */
  level(): number;
}

export const canRecord = (): boolean => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

/** Asks for the microphone and starts. A refusal or a missing microphone says so in words. */
export async function startRecording(): Promise<Recording> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
  } catch (error) {
    const name = (error as DOMException).name;
    throw new Error(
      name === 'NotAllowedError' || name === 'SecurityError'
        ? 'The microphone is turned off for Sticker Kit. Allow it in the browser or phone settings, then try again.'
        : name === 'NotFoundError'
          ? 'There is no microphone on this device.'
          : 'Couldn’t start the microphone.',
    );
  }
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => event.data.size && chunks.push(event.data);
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);
  const close = () => {
    stream.getTracks().forEach((t) => t.stop());
    void context.close();
  };
  recorder.start(250);
  return {
    level() {
      analyser.getByteTimeDomainData(samples);
      let peak = 0;
      for (const s of samples) peak = Math.max(peak, Math.abs(s - 128) / 128);
      return Math.min(1, peak * 1.6);
    },
    stop: () =>
      new Promise((resolve, reject) => {
        recorder.onstop = async () => {
          close();
          const blob = new Blob(chunks, { type: recorder.mimeType });
          if (!blob.size) return reject(new Error('Nothing was recorded'));
          resolve({ bytes: new Uint8Array(await blob.arrayBuffer()), mime: recorder.mimeType.split(';')[0] });
        };
        if (recorder.state !== 'inactive') recorder.stop();
        else recorder.onstop?.(new Event('stop'));
      }),
    cancel() {
      recorder.onstop = null;
      if (recorder.state !== 'inactive') recorder.stop();
      close();
    },
  };
}
