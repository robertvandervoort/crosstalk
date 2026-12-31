import { encodeWav } from "./pcm";

const SAMPLE_RATE = 16000;

export type Recording = {
  /** Ends the recording and returns it as a 16 kHz mono WAV file. */
  finish: () => Promise<Uint8Array<ArrayBuffer>>;
  cancel: () => void;
};

export async function startRecording(): Promise<Recording> {
  if (!navigator.mediaDevices) {
    throw new Error("The microphone needs a secure page: open Crosstalk over https or on localhost.");
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const release = () => stream.getTracks().forEach((track) => track.stop());
  try {
    const recorder = new MediaRecorder(stream);
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    recorder.start();
    return {
      finish: async () => {
        if (recorder.state !== "inactive") recorder.stop();
        await stopped;
        release();
        const encoded = await new Blob(parts, { type: recorder.mimeType }).arrayBuffer();
        // Decoding converts the sound to the sample rate of the context it is decoded in.
        const sound = await new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(encoded);
        const mono = new Float32Array(sound.length);
        for (let c = 0; c < sound.numberOfChannels; c++) {
          const channel = sound.getChannelData(c);
          for (let i = 0; i < mono.length; i++) mono[i]! += channel[i]! / sound.numberOfChannels;
        }
        return encodeWav(mono, SAMPLE_RATE);
      },
      cancel: () => {
        if (recorder.state !== "inactive") recorder.stop();
        release();
      },
    };
  } catch (err) {
    release();
    throw err;
  }
}
