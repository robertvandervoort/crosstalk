import { clampContext, clampResponse, effectiveLimits, readTokens } from "./limits";

const own = (contextWindowTokens: number | null, maxResponseTokens: number | null = null) => ({
  contextWindowTokens,
  maxResponseTokens,
});

describe("token limits", () => {
  it("default to the model's maximum and a reply that fits in it", () => {
    expect(effectiveLimits(own(null), 8192)).toEqual(own(8192, 2048));
    expect(effectiveLimits(own(null), 32768)).toEqual(own(32768, 4096));
    expect(effectiveLimits(own(null), null)).toEqual(own(null, null));
  });

  it("never go above the model's maximum", () => {
    expect(effectiveLimits(own(65536, 20000), 8192)).toEqual(own(8192, 4096));
    expect(effectiveLimits(own(4096), 8192)).toEqual(own(4096, 1024));
    expect(effectiveLimits(own(16000, 500), null)).toEqual(own(16000, 500));
  });

  it("have a lowest value, which a small model can undercut", () => {
    expect(clampContext(10, 8192)).toBe(2048);
    expect(clampContext(10, 1024)).toBe(1024);
    expect(clampResponse(1, 8192)).toBe(64);
  });

  it("read empty and unusable settings as not set", () => {
    expect([null, "", 0, -5, "abc", NaN, undefined].map(readTokens)).toEqual(Array(7).fill(null));
    expect(readTokens("4096")).toBe(4096);
  });
});
