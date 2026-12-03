import { after } from "next/server";
import { resolveMixLinks } from "@/lib/mixLinks";
import { MAX_TRACKS } from "@/lib/resolve";
import { createMix } from "@/lib/store";
import { ENVELOPE_RE } from "@/lib/crypto";
import { cleanTrackList } from "@/lib/validate";

// the after() hook looks every link up once the response is sent
export const maxDuration = 60;

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ error: "formato inválido" }, { status: 400 });
  // subject, note and sender arrive already encrypted; plaintext is never accepted
  if (typeof body.secret !== "string" || !ENVELOPE_RE.test(body.secret)) {
    return Response.json({ error: "mensagem sem criptografia" }, { status: 400 });
  }

  const list = cleanTrackList(body.tracks, MAX_TRACKS);
  if (!list.ok) return Response.json({ error: list.error }, { status: 400 });

  const { id, editToken } = await createMix({ secret: body.secret, tracks: list.tracks });
  // look every link up now, so friends never wait on the first click
  after(() => resolveMixLinks(id).catch(() => null));
  return Response.json({ id, editToken }, { status: 201 });
}
