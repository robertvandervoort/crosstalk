import type { Instrumentation } from "next";

export async function register() {
  // This file runs in both nodejs and edge runtimes. Only initialize the Node SDK
  // in nodejs. (This project uses nodejs runtime for API routes.)
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { initOtel } = await import("./instrumentation.node");
    await initOtel();
  }
}

export const onRequestError: Instrumentation.onRequestError = async (
  err,
  request,
  context,
) => {
  // Keep this lightweight; OTEL is initialized in node runtime only.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { emitRequestErrorLog } = await import("./lib/observability/otel");
  emitRequestErrorLog({
    // Next's type for `err` is intentionally broad; normalize to Error.
    err: err instanceof Error ? (err as any) : new Error(String(err)),
    request,
    context,
  });
};

