import { context as otelContext, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import {
  BatchLogRecordProcessor,
  LoggerProvider,
} from "@opentelemetry/sdk-logs";
import {
  MeterProvider,
  PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import { NodeSDK } from "@opentelemetry/sdk-node";
import {
  BatchSpanProcessor,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { logs } from "@opentelemetry/api-logs";
import { metrics } from "@opentelemetry/api";
import { registerInstrumentations } from "@opentelemetry/instrumentation";
import { PrismaInstrumentation } from "@prisma/instrumentation";
import {
  ATTR_SERVICE_NAME,
  ATTR_SERVICE_VERSION,
} from "@opentelemetry/semantic-conventions";

function envFlag(name: string, defaultValue = false): boolean {
  const raw = String(process.env[name] ?? "").trim().toLowerCase();
  if (!raw) return defaultValue;
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

function getServiceName(): string {
  return String(process.env.OTEL_SERVICE_NAME || "").trim() || "crosstalk";
}

function parseServiceVersionFromEnv(): string | undefined {
  // If the user includes service.version in OTEL_RESOURCE_ATTRIBUTES, we don't need
  // to also set it programmatically.
  const attrs = String(process.env.OTEL_RESOURCE_ATTRIBUTES || "");
  if (!attrs) return undefined;
  const parts = attrs.split(",").map((p) => p.trim());
  for (const p of parts) {
    const [k, v] = p.split("=", 2).map((s) => (s ?? "").trim());
    if (k === "service.version" && v) return v;
  }
  return undefined;
}

function buildResourceAttributes(): Record<string, string> {
  const attrs: Record<string, string> = {
    [ATTR_SERVICE_NAME]: getServiceName(),
  };

  const env = String(process.env.DEPLOYMENT_ENVIRONMENT || "").trim();
  if (env) attrs["deployment.environment"] = env;

  const version = parseServiceVersionFromEnv();
  if (version) attrs[ATTR_SERVICE_VERSION] = version;

  return attrs;
}

const globalKey = "__crosstalk_otel_bootstrapped__";
const globalForOtel = globalThis as unknown as Record<string, unknown>;

export async function initOtel(): Promise<void> {
  if (globalForOtel[globalKey]) return;
  globalForOtel[globalKey] = true;

  const sdkDisabled = envFlag("OTEL_SDK_DISABLED", false);
  const isTest = process.env.NODE_ENV === "test";
  if (sdkDisabled || isTest) return;

  // Ensure we have an async context manager (required for reliable trace/log correlation).
  const ctxMgr = new AsyncLocalStorageContextManager().enable();
  otelContext.setGlobalContextManager(ctxMgr);

  const resource = resourceFromAttributes(buildResourceAttributes());

  // ---- traces ----
  const traceExporter = new OTLPTraceExporter();
  const useSimple =
    String(process.env.NODE_ENV || "").trim().toLowerCase() !== "production";
  const spanProcessor = useSimple
    ? new SimpleSpanProcessor(traceExporter)
    : new BatchSpanProcessor(traceExporter);

  const sdk = new NodeSDK({
    resource,
    spanProcessor,
  });

  await sdk.start();

  // ---- metrics ----
  const metricExporter = new OTLPMetricExporter();
  const metricReader = new PeriodicExportingMetricReader({
    exporter: metricExporter,
    exportIntervalMillis: 5000,
  });
  const meterProvider = new MeterProvider({
    resource,
    readers: [metricReader],
  });
  metrics.setGlobalMeterProvider(meterProvider);

  // ---- logs ----
  const logExporter = new OTLPLogExporter();
  const loggerProvider = new LoggerProvider({
    resource,
    processors: [new BatchLogRecordProcessor(logExporter)],
  });
  logs.setGlobalLoggerProvider(loggerProvider);

  // ---- Prisma spans ----
  registerInstrumentations({
    instrumentations: [new PrismaInstrumentation()],
  });

  // Emit one startup span so we can see the SDK is alive.
  try {
    const tracer = trace.getTracer("crosstalk.otel");
    tracer.startActiveSpan("crosstalk.otel.startup", (span) => {
      span.setAttribute("otel.sdk.disabled", false);
      span.setAttribute("service.name", getServiceName());
      span.setAttribute(
        "otel.exporter.otlp.endpoint",
        String(process.env.OTEL_EXPORTER_OTLP_ENDPOINT || ""),
      );
      span.end();
    });
  } catch {
    // ignore
  }

  // Best-effort: flush on shutdown.
  const shutdown = async () => {
    try {
      await loggerProvider.shutdown();
    } catch {
      // ignore
    }
    try {
      await meterProvider.shutdown();
    } catch {
      // ignore
    }
    try {
      await sdk.shutdown();
    } catch {
      // ignore
    }
  };

  process.once("SIGTERM", () => void shutdown());
  process.once("SIGINT", () => void shutdown());
}

