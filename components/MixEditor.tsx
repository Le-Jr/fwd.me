"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Composer, { type EditTarget } from "./Composer";
import { decryptSecret, editTokenFromHash, keyFromHash } from "@/lib/crypto";
import { editKey } from "@/lib/mine";
import type { StoredTrack } from "@/lib/types";

type State =
  | { state: "loading" }
  | { state: "ready"; edit: EditTarget }
  | { state: "no-key" }
  | { state: "denied" }
  | { state: "error" };

/**
 * The edit page: the link key and the edit token both live in the #fragment
 * (`/m/<id>/editar#k=…&e=…`), so the server never logs them. The token may also
 * come from this browser, if it is the one that made the FWD.
 */
export default function MixEditor({ mixId, envelope, tracks }: { mixId: string; envelope: string; tracks: StoredTrack[] }) {
  const [s, setS] = useState<State>({ state: "loading" });

  useEffect(() => {
    let alive = true;
    (async () => {
      const key = keyFromHash(window.location.hash);
      let token = editTokenFromHash(window.location.hash);
      try {
        token ??= localStorage.getItem(editKey(mixId));
      } catch {
        // storage blocked: the link has to carry the token
      }
      if (!key || !token) return alive && setS({ state: "no-key" });

      const check = await fetch(`/api/mixes/${mixId}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, check: true }),
      }).catch(() => null);
      if (!alive) return;
      if (!check) return setS({ state: "error" });
      if (check.status === 403) return setS({ state: "denied" });
      if (!check.ok) return setS({ state: "error" });

      try {
        const secret = await decryptSecret(key, envelope);
        try {
          localStorage.setItem(editKey(mixId), token);
        } catch {
          // ignore
        }
        if (alive) setS({ state: "ready", edit: { mixId, key, token, secret, tracks } });
      } catch {
        if (alive) setS({ state: "no-key" });
      }
    })();
    return () => {
      alive = false;
    };
  }, [mixId, envelope, tracks]);

  if (s.state === "ready") {
    return (
      <>
        <Composer edit={s.edit} />
        <p className="cta">
          <Link href={`/m/${mixId}#k=${s.edit.key}`}>← voltar sem salvar</Link>
        </p>
      </>
    );
  }

  return (
    <section className="window" aria-label="Editar FWD">
      <div className="window-bar">
        <span className="window-title">editando_{mixId}.fwd</span>
        <span className="window-ctrl">[–][□][×]</span>
      </div>
      <div className="window-body">
        {s.state === "loading" ? (
          <p className="hint">abrindo pra edição...</p>
        ) : (
          <p className="notice" role="alert">
            {s.state === "no-key" && (
              <>
                Esse link de edição chegou <b>incompleto</b>. Ele precisa da parte depois do <b>#</b> inteira, com a
                chave e o código de edição. Usa o link que apareceu quando você criou o FWD.
              </>
            )}
            {s.state === "denied" && (
              <>
                O código de edição <b>não confere</b>. Só quem criou o FWD tem o link de edição certo.
              </>
            )}
            {s.state === "error" && <>Não deu pra abrir agora. Tenta de novo daqui a pouco.</>}
          </p>
        )}
        <p className="cta" style={{ marginTop: 16 }}>
          <Link href={`/m/${mixId}`}>← ver o FWD</Link>
        </p>
      </div>
    </section>
  );
}
