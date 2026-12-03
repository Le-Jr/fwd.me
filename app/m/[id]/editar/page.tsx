import type { Metadata } from "next";
import { notFound } from "next/navigation";
import MixEditor from "@/components/MixEditor";
import { getMix } from "@/lib/store";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "editar FWD · fwd.fm", robots: { index: false } };

export default async function EditPage({ params }: { params: Promise<{ id: string }> }) {
  const mix = await getMix((await params).id);
  // only FWDs made with an edit link (and encrypted) can be edited
  if (!mix || !mix.editable || !mix.secret) notFound();
  return <MixEditor mixId={mix.id} envelope={mix.secret} tracks={mix.tracks} />;
}
