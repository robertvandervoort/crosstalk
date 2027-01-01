import { encodeWav, loudestMoment } from "./pcm";

const SAMPLE_RATE = 16000;

// Speech is far above this, even from a microphone that is set very low.
const SILENT_BELOW = 0.001;

export type Microphone = { id: string; label: string };

export type Recording = {
  /** The microphone in use. */
  microphone: Microphone;
  /** All microphones the browser offers. */
  microphones: Microphone[];
  /** Ends the recording and returns it as a 16 kHz mono WAV file. */
  finish: () => Promise<Uint8Array<ArrayBuffer>>;
  cancel: () => void;
};

/** Records from the given microphone, or the browser's default. `onLevel` gets 0 to 1 while it runs. */
export async function startRecording(
  microphoneId: string | null,
  onLevel: (level: number) => void,
): Promise<Recording> {
  if (!navigator.mediaDevices) {
    throw new Error("The microphone needs a secure page: open Crosstalk over https or on localhost.");
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      ...(microphoneId ? { deviceId: microphoneId } : {}),
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
  const meter = new AudioContext();
  const analyser = meter.createAnalyser();
  meter.createMediaStreamSource(stream).connect(analyser);
  const moment = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(moment);
    // Quiet speech should still move the bar, so the scale is in decibels: -60 to -10.
    const decibels = 20 * Math.log10(loudestMoment(moment, meter.sampleRate) || 1e-9);
    onLevel(Math.max(0, Math.min(1, (decibels + 60) / 50)));
  }, 80);
  const release = () => {
    clearInterval(timer);
    void meter.close();
    stream.getTracks().forEach((track) => track.stop());
  };
  try {
    const track = stream.getAudioTracks()[0]!;
    const microphones = (await navigator.mediaDevices.enumerateDevices())
      .filter((d) => d.kind === "audioinput")
      .map((d) => ({ id: d.deviceId, label: d.label || "Microphone" }));
    const microphone = { id: track.getSettings().deviceId ?? "", label: track.label };
    const recorder = new MediaRecorder(stream);
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    recorder.start();
    return {
      microphone,
      microphones,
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
        if (loudestMoment(mono, SAMPLE_RATE) < SILENT_BELOW) {
          throw new Error(
            `No sound came from "${microphone.label}". Press Talk and pick another microphone, or check that it is not muted.`,
          );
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
