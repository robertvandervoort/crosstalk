import {
  getAboutMe,
  getAutopilotSettings,
  getUserName,
  patchAutopilotSettings,
  setAboutMe,
  setUserName,
} from "@/lib/repos/appSettings";

export const runtime = "nodejs";

export async function GET() {
  const [userName, aboutMe, autopilot] = await Promise.all([
    getUserName(),
    getAboutMe(),
    getAutopilotSettings(),
  ]);
  return Response.json({ userName, aboutMe, autopilot });
}

export async function PATCH(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  let userName: string | null = null;
  if (body.userName !== undefined) {
    userName = await setUserName(String(body.userName ?? ""));
  }

  let aboutMe: string | null = null;
  if (body.aboutMe !== undefined) {
    aboutMe = await setAboutMe(String(body.aboutMe ?? ""));
  }

  let autopilot = null as null | Awaited<ReturnType<typeof getAutopilotSettings>>;
  if (body.autopilot && typeof body.autopilot === "object") {
    const a = body.autopilot as Record<string, unknown>;
    autopilot = await patchAutopilotSettings({
      toolEnabled: a.toolEnabled === undefined ? undefined : Boolean(a.toolEnabled),
      notifySound: a.notifySound === undefined ? undefined : Boolean(a.notifySound),
      notifyModal: a.notifyModal === undefined ? undefined : Boolean(a.notifyModal),
      notifyDesktop: a.notifyDesktop === undefined ? undefined : Boolean(a.notifyDesktop),
    });
  }

  const out = {
    userName: userName ?? (await getUserName()),
    aboutMe: aboutMe ?? (await getAboutMe()),
    autopilot: autopilot ?? (await getAutopilotSettings()),
  };
  return Response.json(out);
}


