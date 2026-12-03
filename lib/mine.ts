/**
 * What this browser remembers about FWDs, in localStorage. No login: the edit
 * token says "I made this one", and the other keys keep one tap per person.
 */

/** the secret edit token of a FWD made in this browser */
export const editKey = (mixId: string) => `fwd.edit.${mixId}`;
/** set once this browser has forwarded the FWD on (counted one "FW:") */
export const forwardedKey = (mixId: string) => `fwd.fwded.${mixId}`;
/** this browser's 🔥 / 💀 taps on a FWD's tracks: `{ [trackId]: ["fire", "skull"] }` */
export const reactedKey = (mixId: string) => `fwd.reacted.${mixId}`;

export function readStore(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStore(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // storage blocked: it lasts this visit
  }
}
