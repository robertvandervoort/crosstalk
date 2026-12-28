import { MAX_AVATAR_BYTES } from "@/lib/characters/cards";
import { sniffImageType } from "@/lib/characters/containers";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  const avatar = await prisma.agentAvatar.findUnique({ where: { agentId: id } });
  if (!avatar) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(avatar.data), {
    headers: {
      "Content-Type": avatar.mimeType,
      "X-Content-Type-Options": "nosniff",
      // Pages request this with a version in the URL, which changes with the image.
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}

/** The request body is the image itself. */
export async function PUT(request: Request, { params }: Context) {
  const { id } = await params;
  const data = Buffer.from(await request.arrayBuffer());
  if (data.length > MAX_AVATAR_BYTES) {
    return new Response("Portraits can be up to 10 MB.", { status: 413 });
  }
  const mimeType = sniffImageType(data);
  if (!mimeType) {
    return new Response("Use a PNG, JPEG, WebP, GIF or AVIF image.", { status: 415 });
  }
  const agent = await prisma.agent.findUnique({ where: { id }, select: { id: true } });
  if (!agent) return new Response("Not found", { status: 404 });

  const bytes = new Uint8Array(data);
  const saved = await prisma.agentAvatar.upsert({
    where: { agentId: id },
    create: { agentId: id, mimeType, data: bytes },
    update: { mimeType, data: bytes },
    select: { updatedAt: true },
  });
  return Response.json({ avatarVersion: saved.updatedAt.getTime() });
}

export async function DELETE(_request: Request, { params }: Context) {
  const { id } = await params;
  await prisma.agentAvatar.deleteMany({ where: { agentId: id } });
  return new Response(null, { status: 204 });
}
