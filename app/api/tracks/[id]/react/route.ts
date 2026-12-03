import { reactToTrack } from "@/lib/store";
import type { ReactionKind } from "@/lib/types";

const KINDS: ReactionKind[] = ["fire", "skull"];

/** `{ kind: "fire" | "skull", undo?: true }`: +1 (or −1) on a track. No login; the browser remembers its taps. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const body = (await req.json().catch(() => null)) as { kind?: unknown; undo?: unknown } | null;
  const kind = body?.kind as ReactionKind;
  if (!KINDS.includes(kind)) return Response.json({ error: "reação inválida" }, { status: 400 });

  const reactions = await reactToTrack((await params).id, kind, body?.undo === true ? -1 : 1);
  if (!reactions) return Response.json({ error: "faixa não encontrada" }, { status: 404 });
  return Response.json({ reactions });
}
