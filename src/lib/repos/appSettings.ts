import { prisma } from "@/lib/db";

const USER_NAME_KEY = "userName";
const ABOUT_ME_KEY = "aboutMe";

const AUTOPILOT_TOOL_ENABLED_KEY = "autopilotToolEnabled";
const AUTOPILOT_NOTIFY_SOUND_KEY = "autopilotNotifySound";
const AUTOPILOT_NOTIFY_MODAL_KEY = "autopilotNotifyModal";
const AUTOPILOT_NOTIFY_DESKTOP_KEY = "autopilotNotifyDesktop";

export type AutopilotSettings = {
  toolEnabled: boolean;
  notifySound: boolean;
  notifyModal: boolean;
  notifyDesktop: boolean;
};

function parseBool(value: string | null | undefined, defaultValue: boolean): boolean {
  if (value === null || value === undefined) return defaultValue;
  const v = String(value).trim().toLowerCase();
  if (v === "true" || v === "1" || v === "yes" || v === "on") return true;
  if (v === "false" || v === "0" || v === "no" || v === "off") return false;
  return defaultValue;
}

export async function getUserName(): Promise<string> {
  const setting = await prisma.appSetting.findUnique({
    where: { key: USER_NAME_KEY },
  });
  const name = setting?.value?.trim();
  return name || "User";
}

export async function setUserName(userName: string): Promise<string> {
  const value = userName.trim();
  const normalized = value || "User";

  await prisma.appSetting.upsert({
    where: { key: USER_NAME_KEY },
    create: { key: USER_NAME_KEY, value: normalized },
    update: { value: normalized },
  });

  return normalized;
}

export async function getAboutMe(): Promise<string> {
  const setting = await prisma.appSetting.findUnique({
    where: { key: ABOUT_ME_KEY },
  });
  return setting?.value ?? "";
}

export async function setAboutMe(aboutMe: string): Promise<string> {
  const value = String(aboutMe ?? "");

  await prisma.appSetting.upsert({
    where: { key: ABOUT_ME_KEY },
    create: { key: ABOUT_ME_KEY, value },
    update: { value },
  });

  return value;
}

export async function getAutopilotSettings(): Promise<AutopilotSettings> {
  const settings = await prisma.appSetting.findMany({
    where: {
      key: {
        in: [
          AUTOPILOT_TOOL_ENABLED_KEY,
          AUTOPILOT_NOTIFY_SOUND_KEY,
          AUTOPILOT_NOTIFY_MODAL_KEY,
          AUTOPILOT_NOTIFY_DESKTOP_KEY,
        ],
      },
    },
  });
  const byKey = Object.fromEntries(settings.map((s) => [s.key, s.value])) as Record<
    string,
    string
  >;

  return {
    toolEnabled: parseBool(byKey[AUTOPILOT_TOOL_ENABLED_KEY], true),
    notifySound: parseBool(byKey[AUTOPILOT_NOTIFY_SOUND_KEY], true),
    notifyModal: parseBool(byKey[AUTOPILOT_NOTIFY_MODAL_KEY], true),
    notifyDesktop: parseBool(byKey[AUTOPILOT_NOTIFY_DESKTOP_KEY], false),
  };
}

export async function patchAutopilotSettings(
  patch: Partial<AutopilotSettings>,
): Promise<AutopilotSettings> {
  const writes: Array<{ key: string; value: string }> = [];

  if (patch.toolEnabled !== undefined)
    writes.push({ key: AUTOPILOT_TOOL_ENABLED_KEY, value: patch.toolEnabled ? "true" : "false" });
  if (patch.notifySound !== undefined)
    writes.push({ key: AUTOPILOT_NOTIFY_SOUND_KEY, value: patch.notifySound ? "true" : "false" });
  if (patch.notifyModal !== undefined)
    writes.push({ key: AUTOPILOT_NOTIFY_MODAL_KEY, value: patch.notifyModal ? "true" : "false" });
  if (patch.notifyDesktop !== undefined)
    writes.push({
      key: AUTOPILOT_NOTIFY_DESKTOP_KEY,
      value: patch.notifyDesktop ? "true" : "false",
    });

  if (writes.length) {
    await prisma.$transaction(
      writes.map((w) =>
        prisma.appSetting.upsert({
          where: { key: w.key },
          create: { key: w.key, value: w.value },
          update: { value: w.value },
        }),
      ),
    );
  }

  return await getAutopilotSettings();
}


