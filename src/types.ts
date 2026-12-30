export type VideoItem = {
  name: string;
  path: string;
};

export type GameShortcut = {
  name: string;
  path: string;
};

export type VideoHistoryItem = {
  path: string;
  lastPlayedAt: number;
};

export type VideoFolder = {
  path: string;
  name: string;
  files: VideoItem[];
};

export type MusicFolder = {
  path: string;
  name: string;
  files: string[];
};

export type AppConfig = {
  videoDirs: string[];
  musicDirs: string[];
  games: GameShortcut[];
  videoItems: VideoItem[];
  videoHistory: VideoHistoryItem[];
  musicFiles: string[];
  musicQueue: string[];
  potPlayerPath: string;
  gameLastOpened: Record<string, number>;
  musicLastOpened: Record<string, number>;
};

export type ConfirmDialog = {
  title: string;
  text: string;
  okText: string;
  onConfirm: () => void;
};

export type Section = "game" | "video" | "music";

export const SECTION_ANGLE: Record<Section, number> = { game: 0, video: -90, music: 90 };