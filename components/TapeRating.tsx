"use client";

import { useState } from "react";
import { cleanRating, MAX_RATING } from "@/lib/crypto";

/** Tiny cassette glyph; the filled copy sits on top, clipped to a whole or half tape. */
function TapeGlyph() {
  return (
    <svg viewBox="0 0 22 14" aria-hidden="true" focusable="false">
      <rect x="0.75" y="0.75" width="20.5" height="12.5" rx="2" />
      <rect className="tr-window" x="5" y="4" width="12" height="4.5" rx="2.25" />
      <circle className="tr-reel" cx="7.75" cy="6.25" r="1.3" />
      <circle className="tr-reel" cx="14.25" cy="6.25" r="1.3" />
      <path className="tr-base" d="M5 13.25 6.5 10.5h9l1.5 2.75" />
    </svg>
  );
}

export function ratingText(value: number): string {
  if (!value) return "sem nota";
  const n = String(value).replace(".", ",");
  return `${n} de ${MAX_RATING} ${value === 1 ? "fita" : "fitas"}`;
}

type Props = {
  value: number;
  /** omit for a read-only display */
  onChange?: (value: number) => void;
  /** what is being rated, for screen readers */
  label?: string;
  className?: string;
};

/**
 * 0–5 cassettes in half steps. Click the left half of a tape for a half, the
 * right half for a whole one; clicking the current value clears it. Keyboard:
 * arrows move half a tape, Home/End jump, 0–5 set whole tapes.
 */
export default function TapeRating({ value, onChange, label = "nota", className = "" }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? value;
  const tapes = Array.from({ length: MAX_RATING }, (_, i) => {
    const fill = Math.min(1, Math.max(0, shown - i));
    return (
      <span key={i} className="tr-tape">
        <TapeGlyph />
        <span className="tr-fill" style={{ width: `${fill * 100}%` }}>
          <TapeGlyph />
        </span>
      </span>
    );
  });

  if (!onChange) {
    return (
      <span className={`tape-rating tape-rating-ro ${className}`} role="img" aria-label={ratingText(value)}>
        {tapes}
      </span>
    );
  }

  function valueAt(e: React.MouseEvent<HTMLElement>): number {
    const box = e.currentTarget.getBoundingClientRect();
    const x = Math.min(Math.max(e.clientX - box.left, 0), box.width - 0.01);
    return Math.floor((x / box.width) * MAX_RATING * 2 + 1) / 2;
  }

  function set(next: number) {
    onChange!(cleanRating(next));
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const keys: Record<string, number> = {
      ArrowRight: value + 0.5,
      ArrowUp: value + 0.5,
      ArrowLeft: value - 0.5,
      ArrowDown: value - 0.5,
      Home: 0,
      End: MAX_RATING,
    };
    let next = keys[e.key];
    if (next === undefined && /^[0-5]$/.test(e.key)) next = Number(e.key);
    if (next === undefined) return;
    e.preventDefault();
    set(next);
  }

  return (
    <span
      className={`tape-rating ${className}`}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={MAX_RATING}
      aria-valuenow={value}
      aria-valuetext={ratingText(value)}
      title={hover !== null ? ratingText(hover) : ratingText(value)}
      onPointerMove={(e) => e.pointerType === "mouse" && setHover(valueAt(e))}
      onPointerLeave={() => setHover(null)}
      onClick={(e) => {
        const next = valueAt(e);
        set(next === value ? 0 : next);
      }}
      onKeyDown={onKeyDown}
    >
      {tapes}
    </span>
  );
}
