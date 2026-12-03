"use client";

import { encryptSecret, ENVELOPE_RE, generateKey, TRACK_NOTE_MAX, type MixSecret, type TrackNote } from "@/lib/crypto";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Cover from "./Cover";
import TapeDeck from "./TapeDeck";
import TapeRating from "./TapeRating";
import { batches, MAX_PASTE_LINES, MAX_TRACKS, pasteLines } from "@/lib/bulk";
import { deckClock, SIDE_SECONDS } from "@/lib/deck";
import { tapeFor } from "@/lib/tapes";
import { formatDuration, totalDuration } from "@/lib/format";
import type { StoredTrack, Track } from "@/lib/types";

/** a track on the tape, plus the sender's rating (0–5, half steps) and note; `id` = already saved (editing) */
type Draft = Track & { key: string; rating: number; note: string; id?: string };

/** Editing a saved FWD: its link key (to re-encrypt), the edit token and what it holds now. */
export type EditTarget = { mixId: string; key: string; token: string; secret: MixSecret; tracks: StoredTrack[] };

function fromSaved(edit: EditTarget): Draft[] {
  return edit.tracks.map((t, i) => {
    const { id, title, artist, album, cover, isrc, duration, links } = t;
    const mine = edit.secret.tracks?.[i];
    return { ...withKey({ title, artist, album, cover, isrc, duration, links }), id, rating: mine?.rating ?? 0, note: mine?.note ?? "" };
  });
}

let seq = 0;
const withKey = (t: Track): Draft => ({ ...t, key: `t${++seq}`, rating: 0, note: "" });
const identity = (t: Track) => Object.values(t.links)[0] ?? `${t.artist}|${t.title}`;

const FLY_MS = 560;

/** the last addition; a new id replays the deck's insert animation */
type TapeInsert = { id: number; label: string };

type ResolveError = { input: string; message: string };

const FILE_TYPES = ".txt,.m3u,.m3u8,.csv,text/plain,audio/x-mpegurl";

/**
 * Throws a mini tape from `from` into the deck slot. Returns how long to wait
 * before adding the track so the deck's insert lands with it (0 = no flight:
 * reduced motion, or the deck is off screen).
 */
function flyToDeck(from: HTMLElement): number {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return 0;
  const bay = document.querySelector(".deck-bay");
  if (!bay) return 0;
  const a = from.getBoundingClientRect();
  const b = bay.getBoundingClientRect();
  if (b.bottom < 0 || b.top > window.innerHeight) return 0;

  const tape = document.createElement("div");
  tape.className = "fly-k7";
  tape.setAttribute("aria-hidden", "true");
  const x0 = a.left + a.width / 2 - 22;
  const y0 = a.top + a.height / 2 - 14;
  const dx = b.left + b.width / 2 - 22 - x0;
  const dy = b.top + b.height / 2 - 14 - y0;
  const lift = Math.min(140, Math.abs(dy) / 2 + 50);
  tape.style.left = `${x0}px`;
  tape.style.top = `${y0}px`;
  document.body.appendChild(tape);
  const anim = tape.animate(
    [
      { transform: "translate(0, 0) scale(0.7) rotate(0deg)", opacity: 0 },
      { transform: `translate(${dx / 2}px, ${dy / 2 - lift}px) scale(1.2) rotate(-14deg)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${dx}px, ${dy}px) scale(1.7) rotate(0deg)`, opacity: 0.15 },
    ],
    { duration: FLY_MS, easing: "cubic-bezier(0.4, 0, 0.2, 1)" },
  );
  anim.onfinish = () => tape.remove();
  anim.oncancel = () => tape.remove();
  return FLY_MS - 140;
}

export default function Composer({ edit }: { edit?: EditTarget } = {}) {
  const router = useRouter();
  const [title, setTitle] = useState(edit?.secret.title ?? "");
  const [author, setAuthor] = useState(edit?.secret.author ?? "");
  const [note, setNote] = useState(edit?.secret.note ?? "");
  const [mode, setMode] = useState<"paste" | "search">("paste");
  const [paste, setPaste] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Track[]>([]);
  const [searching, setSearching] = useState(false);
  const [tracks, setTracks] = useState<Draft[]>(() => (edit ? fromSaved(edit) : []));
  const [busy, setBusy] = useState<null | "resolve" | "save">(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [lastAdd, setLastAdd] = useState<TapeInsert | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; found: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [notesOpen, setNotesOpen] = useState<Set<string>>(new Set());
  const stopRef = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // async loops (bulk paste) read the latest tape here instead of a stale closure
  const tracksRef = useRef<Draft[]>(tracks);
  tracksRef.current = tracks;

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal });
        const data = (await res.json()) as { tracks: Track[] };
        setResults(data.tracks);
      } catch {
        // aborted or offline: keep the previous results
      } finally {
        setSearching(false);
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query]);

  /** Adds what is new, up to the tape's limit; returns how many went in. */
  function addTracks(list: Track[]): number {
    const known = new Set(tracksRef.current.map(identity));
    const room = Math.max(0, MAX_TRACKS - tracksRef.current.length);
    const added = list.filter((t) => !known.has(identity(t)) && known.add(identity(t))).slice(0, room);
    tracksRef.current = [...tracksRef.current, ...added.map(withKey)];
    if (added.length) {
      setLastAdd((prev) => ({
        id: (prev?.id ?? 0) + 1,
        label: added.length === 1 ? `${added[0].title} · ${added[0].artist}` : `+${added.length} faixas na fita`,
      }));
    }
    setTracks((current) => {
      const seen = new Set(current.map(identity));
      const fresh = list.filter((t) => !seen.has(identity(t)) && seen.add(identity(t)));
      return [...current, ...fresh.map(withKey)].slice(0, MAX_TRACKS);
    });
    return added.length;
  }

  function annotate(key: string, patch: Partial<Pick<Draft, "rating" | "note">>) {
    setTracks((current) => current.map((t) => (t.key === key ? { ...t, ...patch } : t)));
  }

  function toggleNote(key: string) {
    setNotesOpen((open) => {
      const next = new Set(open);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function addFromSearch(button: HTMLElement, t: Track) {
    const wait = flyToDeck(button);
    if (wait) setTimeout(() => addTracks([t]), wait);
    else addTracks([t]);
  }

  function move(index: number, delta: number) {
    setTracks((current) => {
      const next = [...current];
      const [item] = next.splice(index, 1);
      next.splice(index + delta, 0, item);
      return next;
    });
  }

  function remove(index: number) {
    setTracks((current) => current.filter((_, i) => i !== index));
  }

  /**
   * Resolves the paste a few lines at a time, so a long list fills the tape as
   * it goes, shows progress and can be stopped. Whatever failed (or was not
   * reached) stays in the box to fix and pull again.
   */
  async function pull() {
    const lines = pasteLines(paste);
    if (!lines.length || busy) return;
    const stop = new AbortController();
    stopRef.current = stop;
    setBusy("resolve");
    setErrors([]);
    setProgress({ done: 0, total: lines.length, found: 0 });

    const failed: ResolveError[] = [];
    let done = 0;
    let found = 0;
    let full = false;
    for (const group of batches(lines)) {
      if (stop.signal.aborted || full) break;
      try {
        const res = await fetch("/api/resolve", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ input: group.join("\n") }),
          signal: stop.signal,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "deu ruim");
        found += addTracks(data.tracks);
        failed.push(...(data.errors as ResolveError[]));
        full = tracksRef.current.length >= MAX_TRACKS;
      } catch (err) {
        if (stop.signal.aborted) break;
        const message = err instanceof Error ? err.message : "deu ruim";
        failed.push(...group.map((input) => ({ input, message })));
      }
      done += group.length;
      setProgress({ done, total: lines.length, found });
      setErrors(failed.map((e) => `${e.input} → ${e.message}`));
    }

    const notReached = lines.slice(done);
    if (full && notReached.length) setErrors((e) => [...e, `a fita encheu: ${MAX_TRACKS} faixas é o máximo por FWD`]);
    // keep only what failed or was not reached, so it can be fixed and retried
    setPaste([...failed.map((e) => e.input), ...notReached].join("\n"));
    stopRef.current = null;
    setProgress(null);
    setBusy(null);
  }

  async function importFiles(files: FileList | File[] | null) {
    const list = Array.from(files ?? []).slice(0, 5);
    if (!list.length) return;
    const texts = await Promise.all(list.map((f) => f.text().catch(() => "")));
    const lines = pasteLines([paste, ...texts].join("\n"));
    setPaste(lines.join("\n"));
    setMode("paste");
  }

  async function send() {
    if (!tracks.length || busy) return;
    setBusy("save");
    setErrors([]);
    try {
      // subject, sender and note are encrypted here; the key only ever lives in the link's #fragment.
      // An edit re-encrypts with the same key, so links already sent keep working.
      const key = edit?.key ?? generateKey();
      const notes: Record<number, TrackNote> = {};
      tracks.forEach((t, i) => {
        if (t.rating || t.note.trim()) notes[i] = { rating: t.rating, note: t.note };
      });
      const secret = await encryptSecret(key, {
        title: title.trim() || "ouve isso",
        author: author.trim(),
        note: note.trim(),
        tracks: notes,
      });
      if (!ENVELOPE_RE.test(secret)) throw new Error("as observações ficaram grandes demais. encurta umas e tenta de novo");
      // saved tracks go by id (they keep their links and reactions); new ones go whole
      const list = tracks.map(({ key: _k, rating: _r, note: _n, id, ...t }) => (id ? { id } : t));
      const res = await fetch(edit ? `/api/mixes/${edit.mixId}` : "/api/mixes", {
        method: edit ? "PUT" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(edit ? { token: edit.token, secret, tracks: list } : { secret, tracks: list }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "não deu pra salvar");
      if (edit) {
        // a full load, so the page shows what was just saved
        window.location.assign(`/m/${edit.mixId}?editado=1#k=${key}`);
        return;
      }
      router.push(`/m/${data.id}?novo=1#k=${key}&e=${data.editToken}`);
    } catch (err) {
      setErrors([err instanceof Error ? err.message : "não deu pra salvar"]);
      setBusy(null);
    }
  }

  const total = totalDuration(tracks);
  const pasteCount = paste.trim() ? pasteLines(paste, Infinity).length : 0;
  const inTape = new Set(tracks.map(identity));

  return (
    <section className="window" aria-label={edit ? "Editar FWD" : "Novo FWD"}>
      <div className="window-bar">
        <span className="window-title">{edit ? `editando_${edit.mixId}.fwd` : "nova_mensagem.fwd"}</span>
        <span className="window-ctrl">[–][□][×]</span>
      </div>

      <div className="window-body">
        <label className="field-row">
          <span className="field-label">Assunto:</span>
          <span className="fwd-prefix">FWD:</span>
          <input
            className="bare"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="ouve isso"
            maxLength={120}
          />
        </label>
        <label className="field-row">
          <span className="field-label">De:</span>
          <input
            className="bare"
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
            placeholder="seu nome (opcional)"
            maxLength={60}
          />
        </label>
        <label className="field-row field-row-top">
          <span className="field-label">Msg:</span>
          <textarea
            className="bare"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="escreve um recado: por que essa tem que tocar agora?"
            maxLength={500}
          />
        </label>

        <div className="tabs" role="tablist">
          <button
            type="button"
            role="tab"
            className="tab"
            aria-selected={mode === "paste"}
            onClick={() => setMode("paste")}
          >
            colar links
          </button>
          <button
            type="button"
            role="tab"
            className="tab"
            aria-selected={mode === "search"}
            onClick={() => setMode("search")}
          >
            buscar música
          </button>
        </div>

        {mode === "paste" ? (
          <div
            className={`pane${dragging ? " pane-drop" : ""}`}
            role="tabpanel"
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes("Files")) return;
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              if (!e.dataTransfer.files.length) return;
              e.preventDefault();
              setDragging(false);
              importFiles(e.dataTransfer.files);
            }}
          >
            <textarea
              className="input mono"
              rows={pasteCount > 4 ? 8 : 4}
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) pull();
              }}
              readOnly={busy === "resolve"}
              placeholder={
                "https://open.spotify.com/track/...\nhttps://www.deezer.com/playlist/...\nou só: Racionais - Negro Drama\n\n(pode colar uma lista inteira, ou soltar um .txt / .m3u aqui)"
              }
              aria-label="Links ou nomes de músicas, um por linha"
            />
            {progress && (
              <div className="bulk" role="status" aria-live="polite">
                <div className="bulk-bar" aria-hidden="true">
                  <span style={{ width: `${(progress.done / progress.total) * 100}%` }} />
                </div>
                <span className="hint">
                  puxando {progress.done}/{progress.total} {progress.total === 1 ? "linha" : "linhas"} ·{" "}
                  {progress.found} {progress.found === 1 ? "faixa nova" : "faixas novas"}
                </span>
              </div>
            )}
            <div className="pane-foot">
              <span className="hint">
                {pasteCount > 0
                  ? `${pasteCount} ${pasteCount === 1 ? "linha" : "linhas"}${pasteCount > MAX_PASTE_LINES ? ` · só as ${MAX_PASTE_LINES} primeiras entram` : ""} · ctrl+enter`
                  : "um por linha · faixa, álbum ou playlist do Deezer · ctrl+enter"}
              </span>
              <div className="pane-actions">
                <input
                  ref={fileRef}
                  type="file"
                  accept={FILE_TYPES}
                  multiple
                  hidden
                  onChange={(e) => {
                    importFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
                {busy === "resolve" ? (
                  <button type="button" className="btn" onClick={() => stopRef.current?.abort()}>
                    ■ parar
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => fileRef.current?.click()}
                      disabled={busy !== null}
                      title="importar uma lista (.txt ou .m3u)"
                    >
                      ⇪ arquivo
                    </button>
                    <button type="button" className="btn" onClick={pull} disabled={!pasteCount || busy !== null}>
                      puxar ↵
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="pane" role="tabpanel">
            <input
              className="input"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="artista, música, álbum..."
              aria-label="Buscar música"
              autoFocus
            />
            {searching && <p className="hint">buscando...</p>}
            {results.length > 0 && (
              <ul className="results">
                {results.map((t) => {
                  const added = inTape.has(identity(t));
                  return (
                    <li key={identity(t)} className={added ? "result result-added" : "result"}>
                      <Cover src={t.cover} />
                      <div className="meta">
                        <strong>{t.title}</strong>
                        <span className="artist">{t.artist}</span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={added}
                        onClick={(e) => addFromSearch(e.currentTarget, t)}
                      >
                        {added ? "✓ na fita" : "+ add"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {errors.length > 0 && (
          <ul className="errors" role="alert">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}

        <div className="attach-head">
          <strong>[anexos]</strong>
          <span>
            {tracks.length} {tracks.length === 1 ? "faixa" : "faixas"}
            {total > 0 && ` · ${formatDuration(total)}`}
          </span>
        </div>

        <TapeDeck
          tape={
            tracks.length
              ? {
                  key: lastAdd?.id ?? 0,
                  label: `FWD: ${title.trim() || "ouve isso"}`,
                  palette: tapeFor(title.trim() || "ouve isso"),
                  progress: total / SIDE_SECONDS,
                }
              : null
          }
          active={tracks.length ? "rew" : null}
          lcd={
            tracks.length ? (
              <>
                <span>FX {String(tracks.length).padStart(2, "0")}</span>
                <span className={total > SIDE_SECONDS ? "deck-over" : undefined}>
                  {deckClock(total)}/{deckClock(SIDE_SECONDS)}
                </span>
              </>
            ) : (
              <span>INSIRA UMA FITA</span>
            )
          }
          msg={
            tracks.length ? (
              <span key={lastAdd?.id ?? 0} className="deck-toast">
                {lastAdd ? `▸ ${lastAdd.label}` : `${tracks.length} na fita`}
                {total > SIDE_SECONDS && <span className="deck-warn"> · passou de um lado</span>}
              </span>
            ) : (
              "nenhuma faixa ainda. cola um link aí em cima ↑"
            )
          }
        />

        {tracks.length > 0 && (
          <ol className="tracklist compact">
            {tracks.map((t, i) => {
              const noteOpen = notesOpen.has(t.key) || t.note !== "";
              return (
                <li key={t.key} className="track track-edit">
                  <span className="idx">{String(i + 1).padStart(2, "0")}</span>
                  <Cover src={t.cover} />
                  <div className="meta">
                    <strong>{t.title}</strong>
                    <span className="artist">{t.artist}</span>
                  </div>
                  <TapeRating
                    className="track-rate"
                    value={t.rating}
                    onChange={(rating) => annotate(t.key, { rating })}
                    label={`Quanto você gosta de ${t.title}`}
                  />
                  <div className="row-actions">
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => toggleNote(t.key)}
                      aria-expanded={noteOpen}
                      aria-label={noteOpen ? "Fechar observação" : "Escrever observação"}
                      title="observação"
                      disabled={t.note !== ""}
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => move(i, -1)}
                      disabled={i === 0}
                      aria-label="Subir"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => move(i, 1)}
                      disabled={i === tracks.length - 1}
                      aria-label="Descer"
                    >
                      ↓
                    </button>
                    <button type="button" className="icon-btn" onClick={() => remove(i)} aria-label="Remover">
                      ×
                    </button>
                  </div>
                  {noteOpen && (
                    <input
                      className="track-note-input"
                      value={t.note}
                      onChange={(e) => annotate(t.key, { note: e.target.value })}
                      onBlur={() => !t.note.trim() && annotate(t.key, { note: "" })}
                      placeholder="observação: o que tem de bom nessa? (opcional)"
                      maxLength={TRACK_NOTE_MAX}
                      aria-label={`Observação sobre ${t.title}`}
                      autoFocus={notesOpen.has(t.key) && t.note === ""}
                    />
                  )}
                </li>
              );
            })}
          </ol>
        )}

        <div className="send-row">
          <button
            type="button"
            className="btn btn-primary btn-big"
            onClick={send}
            disabled={!tracks.length || busy !== null}
          >
            {edit
              ? busy === "save"
                ? "salvando..."
                : "salvar edição →"
              : busy === "save"
                ? "encaminhando..."
                : "FWD → gerar link"}
          </button>
        </div>
      </div>
    </section>
  );
}
