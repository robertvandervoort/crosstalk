import { getEndpointForUse } from "@/lib/repos/endpoints";
import { createAdapterForEndpoint } from "@/lib/providers";

export const runtime = "nodejs";

function parseModelListingFailure(message: string): { status: number; body: string } | null {
  const m = message.match(/^Model listing failed \((\d+)\):\s*([\s\S]*)$/);
  if (!m) return null;
  const status = Number(m[1]);
  if (!Number.isFinite(status)) return null;
  return { status, body: m[2] };
}

function toSerializableErrorDetails(err: unknown): Record<string, unknown> {
  if (!(err instanceof Error)) return { type: typeof err };

  const anyErr = err as any;
  const cause = anyErr?.cause as any;

  const out: Record<string, unknown> = {
    name: err.name,
    message: err.message,
  };

  const listing = parseModelListingFailure(err.message);
  if (listing) out.http = listing;

  if (cause && typeof cause === "object") {
    out.cause = {
      name: typeof cause.name === "string" ? cause.name : undefined,
      message: typeof cause.message === "string" ? cause.message : undefined,
      code: typeof cause.code === "string" ? cause.code : undefined,
      errno: typeof cause.errno === "number" ? cause.errno : undefined,
      syscall: typeof cause.syscall === "string" ? cause.syscall : undefined,
      hostname: typeof cause.hostname === "string" ? cause.hostname : undefined,
      address: typeof cause.address === "string" ? cause.address : undefined,
      port: typeof cause.port === "number" ? cause.port : undefined,
    };
  }

  return out;
}

function describeTestFailure(params: {
  baseUrl: string | null;
  providerType: unknown;
  err: unknown;
}): string {
  const { baseUrl, providerType, err } = params;
  const url = baseUrl ? String(baseUrl) : "(no baseUrl)";
  const provider = String(providerType ?? "unknown");

  if (!(err instanceof Error)) return `Endpoint test failed (${provider}): unknown error`;

  // Node's fetch() throws TypeError("fetch failed") with a useful `cause`.
  const anyErr = err as any;
  const cause = anyErr?.cause as any;
  const code = typeof cause?.code === "string" ? cause.code : null;
  const hostname = typeof cause?.hostname === "string" ? cause.hostname : null;
  const causeMsg = typeof cause?.message === "string" ? cause.message : null;

  if (err.message === "fetch failed" && (code || causeMsg)) {
    if (code === "ENOTFOUND" && hostname) {
      return `Could not reach ${url}: DNS lookup failed for host '${hostname}'. If Crosstalk is running in Docker, use an IP address or configure docker-compose 'extra_hosts' so this hostname resolves inside the container.`;
    }
    if (code === "ECONNREFUSED") {
      return `Could not reach ${url}: connection refused. Check host/port and that the service is running and reachable from the container.`;
    }
    if (code === "ETIMEDOUT") {
      return `Could not reach ${url}: connection timed out. Check connectivity/firewall and that the host is reachable from the container.`;
    }
    return `Could not reach ${url}: ${causeMsg ?? err.message}`;
  }

  return err.message;
}

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  let endpointForError: { baseUrl: string | null; providerType: unknown } | null = null;

  try {
    const { endpoint, apiKey } = await getEndpointForUse(id);
    endpointForError = { baseUrl: endpoint.baseUrl ?? null, providerType: endpoint.providerType };

    const adapter = createAdapterForEndpoint({ endpoint, apiKey });
    const models = await adapter.listModels();

    return Response.json({
      ok: true,
      modelCount: models.length,
      sample: null,
    });
  } catch (err) {
    const message =
      endpointForError
        ? describeTestFailure({ ...endpointForError, err })
        : err instanceof Error
          ? err.message
          : "Endpoint test failed";

    const status = message === "Endpoint not found" ? 404 : 502;
    return Response.json(
      {
        ok: false,
        message,
        details: {
          endpoint: endpointForError,
          error: toSerializableErrorDetails(err),
        },
      },
      { status },
    );
  }
}


