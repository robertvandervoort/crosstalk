import type { Prisma } from "@prisma/client";

import type { ImportedLorebook } from "@/lib/characters/cards";
import { prisma } from "@/lib/db";

const withDetails = {
  include: {
    entries: { orderBy: [{ insertionOrder: "asc" }, { createdAt: "asc" }] },
    agents: { select: { agent: { select: { id: true, name: true } } } },
  },
} satisfies Prisma.LorebookDefaultArgs;

function toPublic(book: Prisma.LorebookGetPayload<typeof withDetails>) {
  return { ...book, agents: book.agents.map((a) => a.agent) };
}

export type LorebookPublic = ReturnType<typeof toPublic>;

const text = (v: unknown) => String(v ?? "");
const optionalInt = (v: unknown, min: number) => {
  if (v === null || v === "") return null;
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? Math.min(1_000_000, Math.max(min, n)) : null;
};
const keyList = (v: unknown) =>
  Array.isArray(v) ? v.map((s) => String(s).trim()).filter(Boolean) : [];

export async function listLorebooks(): Promise<LorebookPublic[]> {
  const books = await prisma.lorebook.findMany({ ...withDetails, orderBy: { name: "asc" } });
  return books.map(toPublic);
}

export async function createLorebook(book: Partial<ImportedLorebook>): Promise<LorebookPublic> {
  const { entries, ...rest } = book;
  const name = rest.name?.trim();
  if (!name) throw new Error("Lorebook name is required");
  const saved = await prisma.lorebook.create({
    data: { ...rest, name, entries: { create: entries ?? [] } },
    ...withDetails,
  });
  return toPublic(saved);
}

export async function updateLorebook(id: string, body: Record<string, unknown>) {
  const data: Prisma.LorebookUpdateInput = {};
  if (body.name !== undefined && text(body.name).trim()) data.name = text(body.name).trim();
  if (body.description !== undefined) data.description = text(body.description);
  if (body.enabled !== undefined) data.enabled = Boolean(body.enabled);
  if (body.isGlobal !== undefined) data.isGlobal = Boolean(body.isGlobal);
  if (body.recursiveScanning !== undefined) data.recursiveScanning = Boolean(body.recursiveScanning);
  if (body.scanDepth !== undefined) data.scanDepth = optionalInt(body.scanDepth, 0);
  if (body.tokenBudget !== undefined) data.tokenBudget = optionalInt(body.tokenBudget, 0);
  return toPublic(await prisma.lorebook.update({ where: { id }, data, ...withDetails }));
}

export async function deleteLorebook(id: string): Promise<void> {
  await prisma.lorebook.delete({ where: { id } });
}

function readEntry(body: Record<string, unknown>) {
  const data: Prisma.LorebookEntryUpdateInput = {};
  if (body.name !== undefined) data.name = text(body.name);
  if (body.content !== undefined) data.content = text(body.content);
  if (body.keys !== undefined) data.keys = keyList(body.keys);
  if (body.secondaryKeys !== undefined) data.secondaryKeys = keyList(body.secondaryKeys);
  for (const key of ["enabled", "constant", "selective", "useRegex", "caseSensitive"] as const)
    if (body[key] !== undefined) data[key] = Boolean(body[key]);
  if (body.insertionOrder !== undefined)
    data.insertionOrder = optionalInt(body.insertionOrder, -1_000_000) ?? 100;
  if (body.priority !== undefined) data.priority = optionalInt(body.priority, -1_000_000);
  if (body.position !== undefined)
    data.position = body.position === "after_char" ? "after_char" : "before_char";
  return data;
}

export async function createLorebookEntry(lorebookId: string, body: Record<string, unknown>) {
  return prisma.lorebookEntry.create({
    data: {
      ...(readEntry(body) as Prisma.LorebookEntryCreateWithoutLorebookInput),
      lorebook: { connect: { id: lorebookId } },
    },
  });
}

export async function updateLorebookEntry(
  lorebookId: string,
  entryId: string,
  body: Record<string, unknown>,
) {
  return prisma.lorebookEntry.update({
    where: { id: entryId, lorebookId },
    data: readEntry(body),
  });
}

export async function deleteLorebookEntry(lorebookId: string, entryId: string): Promise<void> {
  await prisma.lorebookEntry.delete({ where: { id: entryId, lorebookId } });
}
