import { cardJson, cardPng } from "@/lib/characters/exportCard";
import { loadExportableAgent } from "@/lib/repos/characterExport";

export const runtime = "nodejs";

function attachment(name: string, extension: string): string {
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim().slice(0, 80) || "character";
  const ascii = base.replace(/[^\x20-\x7e]/g, "_");
  const encoded = encodeURIComponent(base.toWellFormed()).replace(/'/g, "%27");
  return `attachment; filename="${ascii}.${extension}"; filename*=UTF-8''${encoded}.${extension}`;
}

/** Downloads the agent as a character card: `?format=png` (default) or `?format=json`. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const format = new URL(request.url).searchParams.get("format") ?? "png";
  if (format !== "png" && format !== "json") {
    return new Response("Use format=png or format=json.", { status: 400 });
  }
  const found = await loadExportableAgent(id);
  if (!found) return new Response("Not found", { status: 404 });

  const body =
    format === "png" ? new Uint8Array(await cardPng(found.agent, found.avatar)) : cardJson(found.agent);
  return new Response(body, {
    headers: {
      "Content-Type": format === "png" ? "image/png" : "application/json; charset=utf-8",
      "Content-Disposition": attachment(found.agent.name, format),
      "Cache-Control": "no-store",
    },
  });
}
