export const RECENT_THRESHOLD_MS = 7 * 24 * 60 * 60 * 1000;

const CARD_THEME_COUNT = 12;

export const padNumber = (value: number) => String(value).padStart(2, "0");

export const formatPlayedAt = (timestamp: number) =>
  timestamp > 0
    ? new Date(timestamp).toLocaleString("en-US", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

const hashString = (value: string) => {
  let hash = 0;
  for (const ch of value) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return hash;
};

export const getCardTheme = (key: string) => hashString(key) % CARD_THEME_COUNT;

export const getLetterAvatar = (name: string) => Array.from(name.trim())[0]?.toUpperCase() ?? "?";