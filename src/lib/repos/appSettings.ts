import { prisma } from "@/lib/db";

const USER_NAME_KEY = "userName";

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


