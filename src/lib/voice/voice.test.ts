import { describe, expect, it } from "vitest";

import { createSpeechPacer } from "./pacing";
import { decodePcm16, encodeWav } from "./pcm";
import { readVoice } from "./voices";
import { readAudioChunk } from "./wav";

describe("speech audio", () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1, 2]);

  it("writes a WAV that reads back as the same sound", () => {
    const { sampleRate, pcm } = readAudioChunk(Buffer.from(encodeWav(samples, 16000)), 24000);
    expect(sampleRate).toBe(16000);
    const back = decodePcm16(pcm.toString("base64"));
    expect(back.length).toBe(samples.length);
    [0, 0.5, -0.5, 1, -1, 1].forEach((v, i) => expect(back[i]).toBeCloseTo(v, 3));
  });

  it("passes later pieces without a header through unchanged", () => {
    const pcm = Buffer.from([1, 2, 3, 4]);
    expect(readAudioChunk(pcm, 24000)).toEqual({ sampleRate: 24000, pcm });
  });

  it("keeps all the sound when a streamed header does not know its length", () => {
    for (const size of [0, 0xffffffff]) {
      const wav = Buffer.from(encodeWav(samples, 24000));
      wav.writeUInt32LE(size, 40);
      expect(readAudioChunk(wav, 24000).pcm.length).toBe(samples.length * 2);
    }
  });
});

describe("speech pacing", () => {
  const second = { sampleRate: 1000, pcm: Buffer.alloc(2000) };
  const wait = async (pacer: ReturnType<typeof createSpeechPacer>, leadMs: number) => {
    const from = performance.now();
    await pacer.waitUntilLeft(leadMs, new AbortController().signal);
    return performance.now() - from;
  };

  it("waits for the speech beyond the lead, and not at all without speech", async () => {
    const pacer = createSpeechPacer(() => 0);
    expect(await wait(pacer, 0)).toBeLessThan(50);
    pacer.add(second);
    pacer.add(second);
    expect(await wait(pacer, 2000)).toBeLessThan(50);
    expect(await wait(pacer, 1900)).toBeGreaterThan(80);
  });

  it("stops waiting when the run is stopped", async () => {
    const pacer = createSpeechPacer(() => 0);
    pacer.add(second);
    const stop = new AbortController();
    const waiting = pacer.waitUntilLeft(0, stop.signal);
    stop.abort();
    await waiting;
  });
});

it("only accepts known voices", () => {
  expect(readVoice("ethan")).toBe("ethan");
  for (const v of ["", "someone", null, undefined, 3]) expect(readVoice(v)).toBeNull();
});
