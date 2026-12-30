import type { AppConfig, VideoHistoryItem } from "../types";

export const STORAGE_KEY = "titandesk-config";
export const REMOTE_PORT = 8765;
export const FAVORITES_ID = "__favorites__";

const emptyConfig: AppConfig = {
  videoDirs: [],
  musicDirs: [],
  games: [],
  videoItems: [],
  videoHistory: [],
  musicFiles: [],
  musicQueue: [],
  potPlayerPath: "",
  gameLastOpened: {},
  musicLastOpened: {},
};

const parseOpenedMap = (value: unknown): Record<string, number> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, number> = {};
  for (const [key, timestamp] of Object.entries(value as Record<string, unknown>)) {
    if (typeof timestamp === "number" && Number.isFinite(timestamp)) {
      result[key] = timestamp;
    }
  }
  return result;
};

export const loadConfig = (): AppConfig => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyConfig;
    const parsed = JSON.parse(raw) as Partial<AppConfig>;
    const rawHistory = Array.isArray(parsed.videoHistory) ? (parsed.videoHistory as unknown[]) : [];
    const videoHistory = rawHistory.slice(0, 3).map((item) => {
      if (typeof item === "string") return { path: item, lastPlayedAt: 0 };
      const entry = item as Partial<VideoHistoryItem>;
      return {
        path: typeof entry.path === "string" ? entry.path : "",
        lastPlayedAt: typeof entry.lastPlayedAt === "number" ? entry.lastPlayedAt : 0,
      };
    }).filter((item) => item.path);
    return {
      videoDirs: Array.isArray(parsed.videoDirs) ? parsed.videoDirs : [],
      musicDirs: Array.isArray(parsed.musicDirs) ? parsed.musicDirs : [],
      games: Array.isArray(parsed.games) ? parsed.games : [],
      videoItems: Array.isArray(parsed.videoItems) ? parsed.videoItems : [],
      videoHistory,
      musicFiles: Array.isArray(parsed.musicFiles) ? parsed.musicFiles : [],
      musicQueue: Array.isArray(parsed.musicQueue) ? parsed.musicQueue : [],
      potPlayerPath: typeof parsed.potPlayerPath === "string" ? parsed.potPlayerPath : "",
      gameLastOpened: parseOpenedMap(parsed.gameLastOpened),
      musicLastOpened: parseOpenedMap(parsed.musicLastOpened),
    };
  } catch {
    return emptyConfig;
  }
};