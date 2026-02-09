export type ActiveRun = {
  conversationId: string;
  abortController: AbortController;
  startedAt: number;
};

const globalForRuns = globalThis as unknown as {
  crosstalkActiveRuns?: Map<string, ActiveRun>;
};

export const activeRuns: Map<string, ActiveRun> =
  globalForRuns.crosstalkActiveRuns ?? new Map<string, ActiveRun>();

if (process.env.NODE_ENV !== "production") {
  globalForRuns.crosstalkActiveRuns = activeRuns;
}


