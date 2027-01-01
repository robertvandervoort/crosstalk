import { completeMcpSignIn } from "@/lib/repos/mcpServers";

export const runtime = "nodejs";

/** Where a tool server's sign-in page sends the browser back to. */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  try {
    const { origin, error } = await completeMcpSignIn({
      state: query.get("state") ?? "",
      code: query.get("code"),
      error: query.get("error_description") ?? query.get("error"),
    });
    const back = new URL("/settings/tools", origin);
    if (error) back.searchParams.set("error", error);
    return Response.redirect(back, 302);
  } catch (err) {
    return new Response(err instanceof Error ? err.message : "The sign-in failed.", { status: 400 });
  }
}
