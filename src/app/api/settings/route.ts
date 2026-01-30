import { getUserName, setUserName } from "@/lib/repos/appSettings";

export const runtime = "nodejs";

export async function GET() {
  const userName = await getUserName();
  return Response.json({ userName });
}

export async function PATCH(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const userName = await setUserName(String(body.userName ?? ""));
  return Response.json({ userName });
}


