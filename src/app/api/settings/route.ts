import {
  getAboutMe,
  getAutopilotSettings,
  getResponseGuidelines,
  getSummaryDisplayMode,
  getSystemEndpointSettings,
  getUserName,
  patchAutopilotSettings,
  setAboutMe,
  patchSystemEndpointSettings,
  setResponseGuidelines,
  setSummaryDisplayMode,
  setUserName,
} from "@/lib/repos/appSettings";

export const runtime = "nodejs";

export async function GET() {
  const [userName, aboutMe, responseGuidelines, summaryDisplayMode, systemEndpoint, autopilot] =
    await Promise.all([
    getUserName(),
    getAboutMe(),
    getResponseGuidelines(),
    getSummaryDisplayMode(),
    getSystemEndpointSettings(),
    getAutopilotSettings(),
  ]);
  return Response.json({
    userName,
    aboutMe,
    responseGuidelines,
    summaryDisplayMode,
    systemEndpoint,
    autopilot,
  });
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

  let responseGuidelines: string | null = null;
  if (body.responseGuidelines !== undefined) {
    responseGuidelines = await setResponseGuidelines(String(body.responseGuidelines ?? ""));
  }

  let summaryDisplayMode: string | null = null;
  if (body.summaryDisplayMode !== undefined) {
    summaryDisplayMode = await setSummaryDisplayMode(
      String(body.summaryDisplayMode ?? "modal_only") as any,
    );
  }

  let systemEndpoint = null as null | Awaited<ReturnType<typeof getSystemEndpointSettings>>;
  if (body.systemEndpoint && typeof body.systemEndpoint === "object") {
    const s = body.systemEndpoint as Record<string, unknown>;
    const current = await getSystemEndpointSettings();
    const nextEndpointId =
      s.endpointId === undefined ? current.endpointId : String(s.endpointId ?? "").trim() || null;
    const nextSelectedModel =
      s.selectedModel === undefined
        ? current.selectedModel
        : String(s.selectedModel ?? "").trim() || null;
    const selectedModelChanged =
      s.selectedModel !== undefined && nextSelectedModel !== current.selectedModel;
    const endpointChanged = s.endpointId !== undefined && nextEndpointId !== current.endpointId;

    if (nextEndpointId && !nextSelectedModel) {
      return Response.json(
        { error: "System Endpoint requires a model selection" },
        { status: 400 },
      );
    }

    const shouldClearModelMeta = !nextEndpointId || !nextSelectedModel || selectedModelChanged || endpointChanged;
    const parseNumOrNull = (v: unknown): number | null => {
      if (v === null) return null;
      const raw = String(v ?? "").trim();
      if (!raw) return null;
      const n = Number(raw);
      return Number.isFinite(n) && n > 0 ? n : null;
    };

    systemEndpoint = await patchSystemEndpointSettings({
      endpointId: s.endpointId === undefined ? undefined : nextEndpointId,
      selectedModel:
        s.selectedModel === undefined
          ? nextEndpointId
            ? undefined
            : null
          : nextSelectedModel,
      maxContextTokens:
        s.maxContextTokens === undefined
          ? shouldClearModelMeta
            ? null
            : undefined
          : parseNumOrNull(s.maxContextTokens),
      loadedContextTokens:
        s.loadedContextTokens === undefined
          ? shouldClearModelMeta
            ? null
            : undefined
          : parseNumOrNull(s.loadedContextTokens),
    });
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
    responseGuidelines: responseGuidelines ?? (await getResponseGuidelines()),
    summaryDisplayMode: summaryDisplayMode ?? (await getSummaryDisplayMode()),
    systemEndpoint: systemEndpoint ?? (await getSystemEndpointSettings()),
    autopilot: autopilot ?? (await getAutopilotSettings()),
  };
  return Response.json(out);
}


