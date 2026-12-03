import { after } from "next/server";
import { resolveMixLinks } from "@/lib/mixLinks";
import { MAX_TRACKS } from "@/lib/resolve";
import { checkEditToken, updateMix } from "@/lib/store";
import { ENVELOPE_RE } from "@/lib/crypto";
import { cleanTrackList } from "@/lib/validate";

export const maxDuration = 60;

const denied = () => Response.json({ error: "esse link de edição não confere" }, { status: 403 });

/**
 * Edits a FWD with its secret edit token. `{ token, check: true }` only checks
 * the token. Otherwise `{ token, secret, tracks }` replaces the envelope and the
 * track list; saved tracks are sent as `{ id }` and keep their links and reactions.
 */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ error: "formato inválido" }, { status: 400 });
  if (!(await checkEditToken(id, body.token))) return denied();
  if (body.check === true) return new Response(null, { status: 204 });

  if (typeof body.secret !== "string" || !ENVELOPE_RE.test(body.secret)) {
    return Response.json({ error: "mensagem sem criptografia" }, { status: 400 });
  }
  const list = cleanTrackList(body.tracks, MAX_TRACKS, true);
  if (!list.ok) return Response.json({ error: list.error }, { status: 400 });

  try {
    await updateMix(id, { secret: body.secret, tracks: list.tracks });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : "não deu pra salvar" }, { status: 400 });
  }
  after(() => resolveMixLinks(id).catch(() => null));
  return Response.json({ id });
}
