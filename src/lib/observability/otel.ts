import { context, trace } from "@opentelemetry/api";
import { logs, SeverityNumber } from "@opentelemetry/api-logs";

type RequestErrorLogParams = {
  err: Error & { digest?: string };
  request: {
    path: string;
    method: string;
    headers: Record<string, string | string[] | undefined>;
  };
  context: {
    routerKind: "Pages Router" | "App Router";
    routePath: string;
    routeType: "render" | "route" | "action" | "proxy";
    renderSource?:
      | "react-server-components"
      | "react-server-components-payload"
      | "server-rendering";
    revalidateReason?: "on-demand" | "stale";
    renderType?: "dynamic" | "dynamic-resume";
  };
};

function safeString(v: unknown, max = 1024): string {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > max ? s.slice(0, max) + "…" : s;
}

export function emitRequestErrorLog(params: RequestErrorLogParams) {
  const logger = logs.getLogger("crosstalk.next", "1");
  const span = trace.getSpan(context.active());
  const sc = span?.spanContext();

  logger.emit({
    severityNumber: SeverityNumber.ERROR,
    severityText: "ERROR",
    body: {
      event: "next.onRequestError",
      message: params.err?.message,
      digest: (params.err as any)?.digest,
      request: {
        path: params.request?.path,
        method: params.request?.method,
      },
      context: params.context,
      spanContext: sc
        ? {
            traceId: sc.traceId,
            spanId: sc.spanId,
            traceFlags: sc.traceFlags,
          }
        : undefined,
    },
    attributes: {
      "crosstalk.event": "next.onRequestError",
      "http.method": safeString(params.request?.method, 32),
      "http.target": safeString(params.request?.path, 512),
      "next.route_path": safeString(params.context?.routePath, 256),
      "next.route_type": safeString(params.context?.routeType, 64),
    },
  });
}

