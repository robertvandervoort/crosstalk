export type ActiveSummaryRun = {
  conversationId: string;
  abortController: AbortController;
  startedAt: number;
};

const globalForSummaries = globalThis as unknown as {
  crosstalkActiveSummaries?: Map<string, ActiveSummaryRun>;
};

export const activeSummaries: Map<string, ActiveSummaryRun> =
  globalForSummaries.crosstalkActiveSummaries ?? new Map<string, ActiveSummaryRun>();

if (process.env.NODE_ENV !== "production") {
  globalForSummaries.crosstalkActiveSummaries = activeSummaries;
}

