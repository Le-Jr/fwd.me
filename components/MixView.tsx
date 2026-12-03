"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Cover from "./Cover";
import MixDeck, { type NowPlaying } from "./MixDeck";
import PlayAll, { type Playlist } from "./PlayAll";
import TapeRating from "./TapeRating";
import { TrackLink } from "./StreamLink";
import { decryptSecret, editTokenFromHash, keyFromHash, type MixSecret } from "@/lib/crypto";
import { formatDuration, fwPrefix, totalDuration } from "@/lib/format";
import { editKey, forwardedKey, reactedKey, readStore, writeStore } from "@/lib/mine";
import { detectDevice, inAppBrowser, type Device } from "@/lib/open";
import { getPlatform, isPlatformId, PLATFORMS, platformStyle } from "@/lib/platforms";
import type { Links, Mix, PlatformId, ReactionKind, Reactions, StoredTrack } from "@/lib/types";

const REACTIONS: { kind: ReactionKind; emoji: string; label: string }[] = [
  { kind: "fire", emoji: "🔥", label: "brabo" },
  { kind: "skull", emoji: "💀", label: "morri" },
];

type Reacted = Record<string, ReactionKind[]>;

const STORAGE_KEY = "fwd.platform";
const queueKey = (id: string) => `fwd.queue.${id}`;
const nowKey = (id: string) => `fwd.now.${id}`;

/** Subject/sender/note as shown: decrypted from the link key, or legacy plaintext. */
type Letter =
  | { state: "open"; secret: MixSecret }
  | { state: "decrypting" }
  | { state: "no-key" }
  | { state: "bad-key" };

function legacyLetter(mix: Mix): Letter {
  return { state: "open", secret: { title: mix.title, author: mix.author ?? "", note: mix.note ?? "" } };
}

export default function MixView({ mix, isNew, edited = false }: { mix: Mix; isNew: boolean; edited?: boolean }) {
  const [platform, setPlatform] = useState<PlatformId | null>(null);
  const [shareUrl, setShareUrl] = useState(`/m/${mix.id}`);
  const [copied, setCopied] = useState(false);
  const [device, setDevice] = useState<Device>("desktop");
  const [embeddedIn, setEmbeddedIn] = useState<string | null>(null);
  const [tracks, setTracks] = useState<StoredTrack[]>(mix.tracks);
  const [playlist, setPlaylist] = useState<Playlist | null>(null);
  const [linksLoading, setLinksLoading] = useState(true);
  const [queuePos, setQueuePosState] = useState<number | null>(null);
  const [letter, setLetter] = useState<Letter>(() => (mix.secret ? { state: "decrypting" } : legacyLetter(mix)));
  const [linkKey, setLinkKey] = useState<string | null>(null);
  const [now, setNow] = useState<NowPlaying | null>(null);
  const [forwards, setForwards] = useState(mix.forwards);
  /** this browser's edit token: it made this FWD */
  const [editToken, setEditToken] = useState<string | null>(null);
  const [editCopied, setEditCopied] = useState(false);
  const [reacted, setReacted] = useState<Reacted>({});

  // the edit token arrives once, in the new FWD's #fragment: keep it here and take it out of the address bar
  useEffect(() => {
    const fromHash = editTokenFromHash(window.location.hash);
    if (fromHash) {
      writeStore(editKey(mix.id), fromHash);
      const params = new URLSearchParams(window.location.hash.slice(1));
      params.delete("e");
      history.replaceState(null, "", `${window.location.pathname}${window.location.search}#${params}`);
    }
    setEditToken(fromHash ?? readStore(editKey(mix.id)));
    try {
      setReacted(JSON.parse(readStore(reactedKey(mix.id)) ?? "{}") as Reacted);
    } catch {
      // a broken entry: start over
    }
  }, [mix.id]);

  // the key sits in the #fragment, which never reaches the server: decrypt here
  useEffect(() => {
    if (!mix.secret) return;
    const envelope = mix.secret;
    let alive = true;
    function unlock() {
      const key = keyFromHash(window.location.hash);
      setLinkKey(key);
      if (!key) {
        setLetter({ state: "no-key" });
        return;
      }
      setLetter({ state: "decrypting" });
      decryptSecret(key, envelope)
        .then((secret) => alive && setLetter({ state: "open", secret }))
        .catch(() => alive && setLetter({ state: "bad-key" }));
    }
    unlock();
    // someone may paste the full link over a key-less one in the same tab
    window.addEventListener("hashchange", unlock);
    return () => {
      alive = false;
      window.removeEventListener("hashchange", unlock);
    };
  }, [mix.secret]);

  // the server-side <title> can only say "N faixas"; show the real subject once decrypted
  useEffect(() => {
    if (letter.state !== "open" || !mix.secret) return;
    const title = `${fwPrefix(forwards)} ${letter.secret.title} · fwd.fm`;
    document.title = title;
    // Next applies route metadata right after navigation; set it again once that settles
    const t = window.setTimeout(() => (document.title = title), 300);
    return () => window.clearTimeout(t);
  }, [letter, mix.secret, forwards]);

  // look every link up before anyone taps, and build the "play all" playlist
  useEffect(() => {
    let alive = true;
    fetch(`/api/mixes/${mix.id}/links`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { tracks: { id: string; links: Links }[]; playlist: Playlist | null } | null) => {
        if (!alive || !data) return;
        const byId = new Map(data.tracks.map((t) => [t.id, t.links]));
        setTracks((prev) => prev.map((t) => ({ ...t, links: { ...t.links, ...byId.get(t.id) } })));
        setPlaylist(data.playlist);
      })
      .catch(() => {
        // the per-track /go lookup still works
      })
      .finally(() => alive && setLinksLoading(false));
    return () => {
      alive = false;
    };
  }, [mix.id]);

  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(queueKey(mix.id)));
      if (saved > 0) setQueuePosState(saved);
      const playing = JSON.parse(localStorage.getItem(nowKey(mix.id)) ?? "null") as NowPlaying | null;
      if (playing && playing.index >= 0 && playing.index < mix.tracks.length) setNow(playing);
    } catch {
      // storage blocked: the queue lasts this visit
    }
  }, [mix.id]);

  function setQueuePos(pos: number | null) {
    setQueuePosState(pos);
    try {
      if (pos === null) localStorage.removeItem(queueKey(mix.id));
      else localStorage.setItem(queueKey(mix.id), String(pos));
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    setShareUrl(`${window.location.origin}/m/${mix.id}`);
    setDevice(detectDevice(navigator.userAgent, navigator.maxTouchPoints));
    setEmbeddedIn(inAppBrowser(navigator.userAgent));
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved && isPlatformId(saved)) setPlatform(saved);
    } catch {
      // storage blocked: the picker still works for this visit
    }
  }, [mix.id]);

  /** a track was opened: swap the deck's tape, and remember it for when they come back */
  function played(index: number) {
    const next = { index, at: Date.now() };
    setNow(next);
    try {
      localStorage.setItem(nowKey(mix.id), JSON.stringify(next));
    } catch {
      // ignore
    }
  }

  function choose(id: PlatformId) {
    setPlatform(id);
    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch {
      // ignore
    }
  }

  /** Someone other than the sender passed it on: one more "FW:", once per browser. */
  function countForward() {
    if (editToken || readStore(forwardedKey(mix.id))) return;
    writeStore(forwardedKey(mix.id), "1");
    setForwards((n) => n + 1);
    fetch(`/api/mixes/${mix.id}/forward`, { method: "POST" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { forwards: number } | null) => data && setForwards(data.forwards))
      .catch(() => null);
  }

  async function react(track: StoredTrack, kind: ReactionKind) {
    const mine = reacted[track.id] ?? [];
    const undo = mine.includes(kind);
    const next: Reacted = { ...reacted, [track.id]: undo ? mine.filter((k) => k !== kind) : [...mine, kind] };
    setReacted(next);
    writeStore(reactedKey(mix.id), JSON.stringify(next));
    const bump = (r: Reactions): Reactions => ({ ...r, [kind]: Math.max(0, r[kind] + (undo ? -1 : 1)) });
    setTracks((prev) => prev.map((t) => (t.id === track.id ? { ...t, reactions: bump(t.reactions) } : t)));
    try {
      const res = await fetch(`/api/tracks/${track.id}/react`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, undo }),
      });
      const data = (await res.json()) as { reactions?: Reactions };
      if (data.reactions) setTracks((prev) => prev.map((t) => (t.id === track.id ? { ...t, reactions: data.reactions! } : t)));
    } catch {
      // offline: the count shown stays optimistic until the next visit
    }
  }

  async function copyEditLink() {
    const url = `${window.location.origin}/m/${mix.id}/editar#k=${linkKey}&e=${editToken}`;
    try {
      await navigator.clipboard.writeText(url);
      setEditCopied(true);
      setTimeout(() => setEditCopied(false), 1800);
    } catch {
      window.prompt("guarda esse link de edição:", url);
    }
  }

  async function copy() {
    countForward();
    try {
      await navigator.clipboard.writeText(fullShareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("copia o link:", fullShareUrl);
    }
  }

  async function share() {
    if (navigator.share) {
      try {
        await navigator.share({ title: `${fwPrefix(forwards)} ${open?.title ?? "ouve isso"}`, url: fullShareUrl });
        countForward();
        return;
      } catch {
        // cancelled: fall through to copy
      }
    }
    copy();
  }

  const open = letter.state === "open" ? letter.secret : null;
  // the share link must carry the key, or friends get a locked letter
  const fullShareUrl = linkKey ? `${shareUrl}#k=${linkKey}` : shareUrl;
  const locked = letter.state === "no-key" || letter.state === "bad-key";
  const current = platform ? getPlatform(platform)! : null;
  const total = totalDuration(tracks);
  const queueOn = queuePos !== null && current !== null && current.id !== "youtube" && current.id !== "ytmusic";

  return (
    <>
      <section className="window window-cyan" aria-labelledby="mix-title">
        <div className="window-bar">
          <span className="window-title">fwd.fm/m/{mix.id}</span>
          <span className="window-ctrl">[–][□][×]</span>
        </div>

        <div className="window-body">
          {isNew && (
            <div className="banner">
              <span>✓ link pronto. agora é só mandar pros amigos</span>
              <button type="button" className="btn btn-primary btn-sm" onClick={copy}>
                {copied ? "copiado!" : "copiar link"}
              </button>
            </div>
          )}

          {edited && (
            <div className="banner">
              <span>✓ edição salva. quem já tem o link vê a versão nova</span>
            </div>
          )}

          {isNew && editToken && linkKey && (
            <div className="edit-link">
              <span>
                <b>link de edição</b>: guarda só pra você. com ele dá pra mudar faixas, notas e mensagem depois
              </span>
              <button type="button" className="btn btn-sm" onClick={copyEditLink}>
                {editCopied ? "copiado!" : "copiar link de edição"}
              </button>
            </div>
          )}

          <h1 id="mix-title" className="mix-title">
            <span>{fwPrefix(forwards)}</span>{" "}
            {open ? open.title : locked ? <span className="locked">🔒 mensagem trancada</span> : <span className="locked">…</span>}
          </h1>

          <dl className="headers" style={{ marginTop: 14 }}>
            <div>
              <dt>De:</dt>
              <dd>{open ? open.author || "alguém com bom gosto" : locked ? "🔒" : "…"}</dd>
            </div>
            <div>
              <dt>Para:</dt>
              <dd>você</dd>
            </div>
            {forwards > 0 && (
              <div>
                <dt>Encaminhado:</dt>
                <dd>
                  {forwards} {forwards === 1 ? "vez" : "vezes"}
                </dd>
              </div>
            )}
            <div>
              <dt>Anexos:</dt>
              <dd>
                {mix.tracks.length} {mix.tracks.length === 1 ? "faixa" : "faixas"}
                {total > 0 && ` · ${formatDuration(total)}`}
              </dd>
            </div>
          </dl>

          {open?.note && <p className="note">{open.note}</p>}

          {locked && (
            <p className="notice" role="note">
              {letter.state === "no-key" ? (
                <>
                  Esse link chegou <b>sem a chave</b> (a parte depois do <b>#</b>). As músicas abrem normal, mas o
                  assunto, o remetente e a mensagem só aparecem com o link completo.
                </>
              ) : (
                <>
                  A chave desse link <b>não confere</b>. Pede pra quem mandou copiar o link de novo, inteiro.
                </>
              )}
            </p>
          )}

          {embeddedIn && (
            <p className="notice" role="note">
              Você tá no navegador do <b>{embeddedIn}</b>, que costuma não abrir o app de música. Toca nos{" "}
              <b>três pontinhos</b> e escolhe <b>abrir no navegador</b> pra música tocar direto no app.
            </p>
          )}

          <MixDeck
            tracks={tracks}
            now={now}
            subject={open ? open.title : locked ? null : "…"}
            mixId={mix.id}
            platformName={current?.name ?? null}
          />

          <div className="picker">
            <p className="picker-label">
              {current ? (
                <>
                  abrindo tudo no <b>{current.name}</b>. troca quando quiser
                </>
              ) : (
                "onde você ouve? escolhe uma vez que a gente lembra"
              )}
            </p>
            <div className="chips">
              {PLATFORMS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="chip"
                  style={platformStyle(p)}
                  aria-pressed={platform === p.id}
                  onClick={() => choose(p.id)}
                >
                  <b>{p.code}</b>
                  {p.name}
                </button>
              ))}
            </div>
          </div>

          {current && (
            <PlayAll
              platform={current}
              tracks={tracks}
              playlist={playlist}
              loading={linksLoading}
              device={device}
              embedded={embeddedIn !== null}
              pos={queuePos}
              setPos={setQueuePos}
              onPlay={played}
            />
          )}

          <ol className="tracklist">
            {tracks.map((t, i) => (
              <li
                key={t.id}
                className={`track${queueOn && i < queuePos! ? " track-played" : ""}${queueOn && i === queuePos ? " track-next" : ""}${now?.index === i ? " track-now" : ""}`}
              >
                <span className="idx">{String(i + 1).padStart(2, "0")}</span>
                <Cover src={t.cover} />
                <div className="meta">
                  <strong>{t.title}</strong>
                  <span className="artist">{t.artist}</span>
                  {open?.tracks?.[i]?.rating ? <TapeRating className="track-rate" value={open.tracks[i].rating!} /> : null}
                  {open?.tracks?.[i]?.note && <q className="track-note">{open.tracks[i].note}</q>}
                  <span className="reacts">
                    {REACTIONS.map((r) => {
                      const on = reacted[t.id]?.includes(r.kind) ?? false;
                      const count = t.reactions[r.kind];
                      return (
                        <button
                          key={r.kind}
                          type="button"
                          className="react"
                          aria-pressed={on}
                          onClick={() => react(t, r.kind)}
                          aria-label={`${r.label}: ${count}`}
                          title={r.label}
                        >
                          <span aria-hidden="true">{r.emoji}</span>
                          {count > 0 && <span className="react-n">{count}</span>}
                        </button>
                      );
                    })}
                  </span>
                  <span className="alts">
                    {PLATFORMS.filter((p) => p.id !== platform).map((p) => (
                      <TrackLink
                        key={p.id}
                        track={t}
                        platform={p}
                        device={device}
                        embedded={embeddedIn !== null}
                        onOpen={() => played(i)}
                        title={`Abrir no ${p.name}`}
                      >
                        {p.code}
                      </TrackLink>
                    ))}
                  </span>
                </div>
                {current ? (
                  <TrackLink
                    className="open-btn"
                    track={t}
                    onOpen={() => {
                      played(i);
                      if (queueOn) setQueuePos(i + 1);
                    }}
                    platform={current}
                    device={device}
                    embedded={embeddedIn !== null}
                    aria-label={`Abrir ${t.title} no ${current.name}`}
                  >
                    ▶ <span>abrir</span>
                  </TrackLink>
                ) : (
                  <span className="open-btn open-btn-idle">
                    ↑ <span>escolhe</span>
                  </span>
                )}
              </li>
            ))}
          </ol>

          <div className="share-row">
            <code>{fullShareUrl}</code>
            <button type="button" className="btn btn-primary" onClick={share}>
              {copied ? "copiado!" : "encaminhar ↗"}
            </button>
          </div>
        </div>
      </section>

      <p className="cta">
        {editToken && linkKey && (
          <>
            <Link href={`/m/${mix.id}/editar#k=${linkKey}`}>✎ editar esse FWD</Link>
            <span className="cta-sep"> · </span>
          </>
        )}
        <Link href="/">+ fazer o seu FWD</Link>
      </p>
    </>
  );
}

