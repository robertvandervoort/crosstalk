import { activeRuns } from "@/lib/orchestrator/activeRuns";

export const runtime = "nodejs";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: conversationId } = await params;

  const active = activeRuns.get(conversationId);
  if (!active) {
    return Response.json({ stopped: false, message: "No active run" });
  }

  active.abortController.abort("user_stop");

  // Do not delete from the map here; the streaming /turn handler will clean up
  // in its finally() to avoid race conditions.
  return Response.json({ stopped: true });
}


