export const runtime = "nodejs";

function isTruthyEnv(v: string | undefined): boolean {
  if (!v) return false;
  const s = v.trim().toLowerCase();
  return s === "1" || s === "true" || s === "yes" || s === "on";
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "600",
};

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const enabled = isTruthyEnv(process.env.CROSSTALK_SUMMARY_DEBUG);

  // Always return success so the browser doesn't spam errors.
  // We only log to stdout when explicitly enabled.
  try {
    const text = await request.text();
    if (enabled) {
      if (text.length > 256_000) {
        console.log(
          JSON.stringify({
            scope: "summary_debug_ingest",
            ingestId: id,
            message: "payload_too_large",
            length: text.length,
            timestamp: Date.now(),
          }),
        );
      } else {
        let body: unknown = null;
        try {
          body = text ? JSON.parse(text) : null;
        } catch {
          body = { raw: text };
        }
        console.log(
          JSON.stringify({
            scope: "summary_debug_ingest",
            ingestId: id,
            body,
            timestamp: Date.now(),
          }),
        );
      }
    }
  } catch {
    // ignore
  }

  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

