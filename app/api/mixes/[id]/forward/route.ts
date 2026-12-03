import { countForward } from "@/lib/store";

/** Someone forwarded this FWD on: one more "FW:" in the subject. The browser sends it once per mix. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const forwards = await countForward((await params).id);
  if (forwards === null) return Response.json({ error: "mix não encontrado" }, { status: 404 });
  return Response.json({ forwards });
}
