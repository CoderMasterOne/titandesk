import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { readDir } from "@tauri-apps/plugin-fs";
import { openPath } from "@tauri-apps/plugin-opener";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import xboxIcon from "./assets/xbox.png";
import youtubeIcon from "./assets/youtube.png";
import videoLogo from "./assets/video.png";
import "./App.css";

type VideoItem = {
  name: string;
  path: string;
};

type GameShortcut = {
  name: string;
  path: string;
};

type VideoHistoryItem = {
  path: string;
  position: number;
  lastPlayedAt: number;
};

type VideoFolder = {
  path: string;
  name: string;
  files: VideoItem[];
};

type MusicFolder = {
  path: string;
  name: string;
  files: string[];
};

type AppConfig = {
  videoDirs: string[];
  musicDirs: string[];
  games: GameShortcut[];
  videoItems: VideoItem[];
  videoHistory: VideoHistoryItem[];
  musicFiles: string[];
  musicQueue: string[];
  potPlayerPath: string;
};

type ConfirmDialog = {
  title: string;
  text: string;
  okText: string;
  onConfirm: () => void;
};

type Section = "game" | "video" | "music";

const SECTION_ANGLE: Record<Section, number> = { game: 0, video: -90, music: 90 };

const STORAGE_KEY = "titandesk-config";
const REMOTE_PORT = 8765;
const FAVORITES_ID = "__favorites__";
const VIDEO_EXTS = [".mp4", ".mkv", ".avi", ".mov", ".wmv", ".flv", ".webm", ".m4v", ".ts", ".rmvb", ".rm", ".3gp", ".mpeg", ".mpg"];
const MUSIC_EXTS = [".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg", ".wma", ".ape", ".aiff"];
const MAX_SCAN_DEPTH = 8;
const KEY_ALIAS: Record<string, string> = {
  ArrowUp: "ArrowUp",
  ArrowDown: "ArrowDown",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  Up: "ArrowUp",
  Down: "ArrowDown",
  Left: "ArrowLeft",
  Right: "ArrowRight",
};

const emptyConfig: AppConfig = {
  videoDirs: [],
  musicDirs: [],
  games: [],
  videoItems: [],
  videoHistory: [],
  musicFiles: [],
  musicQueue: [],
  potPlayerPath: "",
};

const loadConfig = (): AppConfig => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyConfig;
    const parsed = JSON.parse(raw) as Partial<AppConfig>;
    const rawHistory = Array.isArray(parsed.videoHistory) ? (parsed.videoHistory as unknown[]) : [];
    const videoHistory = rawHistory.slice(0, 3).map((item) => {
      if (typeof item === "string") return { path: item, position: 0, lastPlayedAt: 0 };
      const entry = item as Partial<VideoHistoryItem>;
      return {
        path: typeof entry.path === "string" ? entry.path : "",
        position: typeof entry.position === "number" ? entry.position : 0,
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
    };
  } catch {
    return emptyConfig;
  }
};

const getFileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
const getDirName = (path: string) => path.replace(/[\\/][^\\/]*$/, "");
const padNumber = (value: number) => String(value).padStart(2, "0");

const formatSeek = (seconds: number) => {
  const total = Math.max(0, Math.round(seconds));
  return `${padNumber(Math.floor(total / 3600))}:${padNumber(Math.floor((total % 3600) / 60))}:${padNumber(total % 60)}.00`;
};

const formatPosition = (seconds: number) => {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  return hours > 0
    ? `${padNumber(hours)}:${padNumber(minutes)}:${padNumber(rest)}`
    : `${padNumber(minutes)}:${padNumber(rest)}`;
};

const formatPlayedAt = (timestamp: number) =>
  timestamp > 0
    ? new Date(timestamp).toLocaleString("en-US", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

const collectFiles = async (dir: string, exts: string[], depth = 0): Promise<string[] | null> => {
  try {
    const entries = await readDir(dir);
    const files: string[] = [];
    for (const entry of entries) {
      const entryPath = `${dir}/${entry.name}`;
      if (entry.isDirectory && !entry.isSymlink && depth < MAX_SCAN_DEPTH) {
        const nested = await collectFiles(entryPath, exts, depth + 1);
        if (nested) files.push(...nested);
      } else if (entry.isFile && exts.some((ext) => entry.name.toLowerCase().endsWith(ext))) {
        files.push(entryPath);
      }
    }
    return files;
  } catch (error) {
    console.error(error);
    return null;
  }
};

const scanVideoDir = async (dir: string): Promise<VideoItem[] | null> => {
  const files = await collectFiles(dir, VIDEO_EXTS);
  if (files === null) return null;
  return files.map((path) => ({ name: getFileName(path), path }));
};

const scanMusicDir = async (dir: string): Promise<string[] | null> => collectFiles(dir, MUSIC_EXTS);

const findRenamedVideo = async (oldPath: string): Promise<VideoItem | null> => {
  const dir = getDirName(oldPath);
  const files = await scanVideoDir(dir);
  if (!files || files.length === 0) return null;

  const oldName = getFileName(oldPath);
  const episode = oldName.match(/P(\d+)/i)?.[1];
  if (episode) {
    const pattern = new RegExp(`P0*${episode}(?![0-9])`, "i");
    const byEpisode = files.find((file) => pattern.test(file.name));
    if (byEpisode) return byEpisode;
  }

  const oldStem = oldName.replace(/\.[^.]+$/, "");
  const tail = oldStem.slice(-8);
  return files.find((file) => file.name.replace(/\.[^.]+$/, "").includes(tail)) ?? null;
};

const syncVideoHistory = async (
  history: VideoHistoryItem[],
  scannedVideos: VideoItem[] | null,
): Promise<VideoHistoryItem[]> => {
  if (!scannedVideos) return history;
  const paths = new Set(scannedVideos.map((item) => item.path));
  const result: VideoHistoryItem[] = [];
  for (const item of history) {
    if (paths.has(item.path)) {
      result.push(item);
      continue;
    }
    const renamed = await findRenamedVideo(item.path);
    if (renamed && !paths.has(renamed.path)) {
      paths.add(renamed.path);
      result.push({ ...item, path: renamed.path });
    }
  }
  return result;
};

const repairVideoDirs = async (dirs: string[]): Promise<string[]> => {
  const repaired: string[] = [];
  for (const dir of dirs) {
    const existing = await scanVideoDir(dir);
    if (existing !== null) {
      repaired.push(dir);
      continue;
    }

    const parent = getDirName(dir);
    if (!parent || parent === dir) {
      repaired.push(dir);
      continue;
    }

    const oldName = getFileName(dir);
    const tokens = Array.from(oldName.matchAll(/[\p{Script=Han}]{2,}|[A-Za-z]{3,}|\d{4}/gu)).map((match) => match[0]);
    try {
      const entries = await readDir(parent);
      let best: { path: string; score: number } | null = null;
      for (const entry of entries) {
        if (!entry.isDirectory) continue;
        const candidate = `${parent}/${entry.name}`;
        if (dirs.includes(candidate)) continue;
        const score = tokens.filter((token) => entry.name.includes(token)).length;
        if (score > 0 && (best === null || score > best.score)) best = { path: candidate, score };
      }
      repaired.push(best?.path ?? dir);
    } catch {
      repaired.push(dir);
    }
  }
  return repaired;
};

const scanAllMedia = async (videoDirs: string[], musicDirs: string[]) => {
  const videoResults = await Promise.all(videoDirs.map(scanVideoDir));
  const musicResults = await Promise.all(musicDirs.map(scanMusicDir));
  const videos = videoResults.every((result) => result !== null)
    ? videoResults.flatMap((result) => result ?? [])
    : null;
  const music = musicResults.every((result) => result !== null)
    ? musicResults.flatMap((result) => result ?? [])
    : null;
  return { videos, music };
};

const loadMediaLibrary = async (
  videoDirs: string[],
  musicDirs: string[],
  history: VideoHistoryItem[],
) => {
  const repairedDirs = await repairVideoDirs(videoDirs);
  const { videos, music } = await scanAllMedia(repairedDirs, musicDirs);
  const videoHistory = await syncVideoHistory(history, videos);
  return { repairedDirs, videos, music, videoHistory };
};

const IconShineDefs = () => (
  <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
    <defs>
      <linearGradient id="shineGreen" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#9bf0b4" />
        <stop offset="0.5" stopColor="#4caf6d" />
        <stop offset="1" stopColor="#22643b" />
      </linearGradient>
      <linearGradient id="shineBlue" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#8fd8fb" />
        <stop offset="0.5" stopColor="#38a8e8" />
        <stop offset="1" stopColor="#14589e" />
      </linearGradient>
      <linearGradient id="shineCyan" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#a8e6f8" />
        <stop offset="0.5" stopColor="#5bb3dd" />
        <stop offset="1" stopColor="#2b6d95" />
      </linearGradient>
      <linearGradient id="shineFolderBack" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#7fe0f7" />
        <stop offset="0.55" stopColor="#2aa9e6" />
        <stop offset="1" stopColor="#1668c9" />
      </linearGradient>
      <linearGradient id="shineFolderFront" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#9de6ff" />
        <stop offset="0.55" stopColor="#3fb0f0" />
        <stop offset="1" stopColor="#1258ad" />
      </linearGradient>
    </defs>
  </svg>
);

const PlayIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 5l11 7-11 7V5z" />
  </svg>
);

const PauseIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <path d="M9 5v14M15 5v14" />
  </svg>
);

const ListIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 6h11M9 12h11M9 18h11" />
    <path d="M4 6h.01M4 12h.01M4 18h.01" />
  </svg>
);

const NextIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 5l10 7-10 7V5z" />
    <path d="M19 5v14" />
  </svg>
);

const PlusIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
);

const CloseIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

const StarIcon = ({ filled }: { filled: boolean }) => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3.2l2.7 5.6 6.1.86-4.45 4.28 1.08 6.06L12 17.1l-5.43 2.9 1.08-6.06L3.2 9.66l6.1-.86z" />
  </svg>
);

const ExeIcon = () => (
  <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
    <path d="M6 2h8l6 6v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" fill="url(#shineBlue)" />
    <path d="M14 2v6h6" fill="#b6e8fb" />
    <text x="12" y="17" textAnchor="middle" fontSize="7" fontWeight="bold" fill="#fff" fontFamily="sans-serif">EXE</text>
  </svg>
);

const SearchIcon = () => (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <circle cx="11" cy="11" r="6.5" />
    <path d="M16 16l4.5 4.5" />
  </svg>
);

const SettingsIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
    <path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.61l-1.92-3.32a.5.5 0 0 0-.59-.22l-2.39.96a7.6 7.6 0 0 0-1.62-.94L14.4 2.81a.5.5 0 0 0-.48-.41h-3.84a.5.5 0 0 0-.47.41L9.25 5.35c-.59.24-1.13.56-1.62.94L5.24 5.33a.5.5 0 0 0-.59.22L2.73 8.87a.5.5 0 0 0 .12.61l2.03 1.58c-.04.3-.06.62-.06.94s.02.64.06.94l-2.03 1.58a.5.5 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .43-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.5.5 0 0 0-.12-.61l-2.03-1.58zM12 15.6a3.6 3.6 0 1 1 0-7.2 3.6 3.6 0 0 1 0 7.2z" />
  </svg>
);

const NoteIcon = () => (
  <svg className="note-icon" viewBox="0 0 24 24" aria-hidden="true">
    <rect className="eq-bar" x="2.5" y="6" width="5" height="14" rx="1.6" />
    <rect className="eq-bar" x="9.5" y="3" width="5" height="17" rx="1.6" />
    <rect className="eq-bar" x="16.5" y="8" width="5" height="12" rx="1.6" />
  </svg>
);

const MusicAppIcon = () => (
  <svg className="music-app-icon" viewBox="0 0 48 48" aria-hidden="true">
    <defs>
      <linearGradient id="musicAppBg" x1="0" y1="0" x2="0.35" y2="1">
        <stop offset="0" stopColor="#5bb8ff" />
        <stop offset="1" stopColor="#1f83ea" />
      </linearGradient>
    </defs>
    <rect width="48" height="48" rx="11" fill="url(#musicAppBg)" />
    <g fill="#ffffff">
      <circle cx="17.5" cy="31.3" r="6.4" />
      <rect x="21.6" y="10.4" width="4.9" height="21.4" rx="2.45" />
    </g>
    <path d="M24 12.4l8.4 2.7" stroke="#ffffff" strokeWidth="5.4" strokeLinecap="round" fill="none" />
  </svg>
);

const PlaylistIcon = () => (
  <svg className="note-icon" viewBox="0 0 24 24" aria-hidden="true">
    <g fill="url(#shineGreen)">
      <rect x="2.5" y="5.5" width="10.5" height="2.1" rx="1.05" />
      <rect x="2.5" y="10.2" width="8" height="2.1" rx="1.05" />
      <rect x="2.5" y="14.9" width="6" height="2.1" rx="1.05" />
      <path d="M18.2 4.2a1 1 0 0 0-.53.08l-4 1.55a1 1 0 0 0-.65.93v7.9a2.4 2.4 0 1 0 1.35 2.17V8.6l2.65-1.03v4.53a2.4 2.4 0 1 0 1.35 2.17V5.1a1 1 0 0 0-1.17-.9z" />
    </g>
  </svg>
);

const FavoritesIcon = () => (
  <svg className="favorites-icon" viewBox="0 0 48 48" aria-hidden="true">
    <defs>
      <linearGradient id="favRing" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#f0455a" />
        <stop offset="0.5" stopColor="#b23bd6" />
        <stop offset="1" stopColor="#3fb6f0" />
      </linearGradient>
      <linearGradient id="favNote" x1="0" y1="0" x2="0.6" y2="1">
        <stop offset="0" stopColor="#f0455a" />
        <stop offset="0.5" stopColor="#b23bd6" />
        <stop offset="1" stopColor="#3fb6f0" />
      </linearGradient>
      <clipPath id="favClip">
        <circle cx="24" cy="24" r="23" />
      </clipPath>
    </defs>
    <g clipPath="url(#favClip)">
      <circle cx="24" cy="24" r="23" fill="url(#favRing)" />
      <circle cx="24" cy="24" r="19.5" fill="#eef1f8" />
      <g fill="url(#favNote)">
        <ellipse cx="17.5" cy="31" rx="4.6" ry="3.7" />
        <ellipse cx="28.5" cy="29" rx="4.6" ry="3.7" />
        <rect x="20.6" y="13" width="3" height="18" />
        <rect x="31.6" y="11" width="3" height="18" />
        <path d="M20.6 13 L34.6 11 L34.6 15.5 L20.6 17.5 Z" />
      </g>
    </g>
  </svg>
);

const MusicListIcon = () => (
  <svg className="music-list-icon" viewBox="0 0 48 48" aria-hidden="true">
    <defs>
      <linearGradient id="musicListBg" x1="0" y1="0" x2="0.4" y2="1">
        <stop offset="0" stopColor="#8a5cf0" />
        <stop offset="1" stopColor="#5b3fd6" />
      </linearGradient>
    </defs>
    <rect width="48" height="48" rx="12" fill="url(#musicListBg)" />
    <g fill="#ffffff">
      <rect x="8" y="12" width="24" height="4.4" rx="2.2" />
      <rect x="8" y="21" width="18" height="4.4" rx="2.2" />
      <rect x="8" y="30" width="12" height="4.4" rx="2.2" />
      <ellipse cx="30" cy="33" rx="4.8" ry="4.2" />
      <rect x="33" y="15" width="3.4" height="18" />
      <path d="M33 15 q7 1.6 7 8 q-1.8 -4.4 -7 -5.2 z" />
    </g>
  </svg>
);

const FolderIcon = () => (
  <svg className="folder-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M2 6.5A1.5 1.5 0 0 1 3.5 5h5l1.8 2h9.2A1.5 1.5 0 0 1 21 8.5v10A1.5 1.5 0 0 1 19.5 20h-16A1.5 1.5 0 0 1 2 18.5z" fill="url(#shineFolderBack)" />
    <path d="M2 9.2h20v9.3A1.5 1.5 0 0 1 20.5 20h-17A1.5 1.5 0 0 1 2 18.5z" fill="url(#shineFolderFront)" />
    <rect x="2.9" y="9.7" width="18.2" height="1.1" rx="0.55" fill="#ffffff" fillOpacity="0.9" />
  </svg>
);

const ShuffleIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
    <path d="M10.59 9.17 5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z" />
  </svg>
);

const SectionLabel = ({ label }: { label: string }) => (
  <div className="section-heading">
    <span className="section-label">{label}</span>
  </div>
);

const Dice = ({ section }: { section: Section }) => (
  <div className="dice-scene" data-section={section} title={`${section.toUpperCase()} library`}>
    <div className="dice" style={{ transform: `rotateX(-12deg) rotateY(${SECTION_ANGLE[section]}deg)` }}>
      <div className="dice-face dice-face--front"><img src={xboxIcon} alt="" /></div>
      <div className="dice-face dice-face--back"><PlusIcon /></div>
      <div className="dice-face dice-face--right"><img src={youtubeIcon} alt="" /></div>
      <div className="dice-face dice-face--left"><MusicAppIcon /></div>
      <div className="dice-face dice-face--top"><span className="dice-letter">T</span></div>
      <div className="dice-face dice-face--bottom"><span className="dice-dot" /></div>
    </div>
  </div>
);

const MarqueeText = ({ text, className = "" }: { text: string; className?: string }) => {
  const hostRef = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const measure = () => setOverflow(host.scrollWidth > host.clientWidth + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [text]);

  return (
    <span ref={hostRef} className={`marquee-host ${className}`}>
      {overflow ? (
        <span className="marquee-track" style={{ animationDuration: `${Math.max(72, text.length * 3.6)}s` }}>
          <span className="marquee-item">{text}</span>
          <span className="marquee-item" aria-hidden="true">{text}</span>
        </span>
      ) : (
        text
      )}
    </span>
  );
};

function MainApp() {
  const [config, setConfig] = useState<AppConfig>(loadConfig);
  const [showSettingsButton, setShowSettingsButton] = useState(false);
  const [remoteIp, setRemoteIp] = useState("");
  const [showQr, setShowQr] = useState(false);
  const [qrSvg, setQrSvg] = useState("");
  const lastRemoteKey = useRef<{ key: string; time: number }>({ key: "", time: 0 });
  const [keyboardCard, setKeyboardCard] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<Section>("game");
  const activeSectionRef = useRef<Section>("game");
  const [navDir, setNavDir] = useState<"up" | "down" | null>(null);
  const [selectedGamePath, setSelectedGamePath] = useState<string | null>(null);
  const [gameIcons, setGameIcons] = useState<Record<string, string>>({});
  const [videoDurations, setVideoDurations] = useState<Record<string, number>>({});
  const [notice, setNotice] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [newGameName, setNewGameName] = useState("");
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialog | null>(null);
  const [episodeFolder, setEpisodeFolder] = useState<VideoFolder | null>(null);
  const [musicFolderDialog, setMusicFolderDialog] = useState<MusicFolder | null>(null);
  const [musicSearch, setMusicSearch] = useState("");
  const [showMusicSearch, setShowMusicSearch] = useState(false);
  const [playingVideo, setPlayingVideo] = useState<{ path: string; startedAt: number } | null>(null);
  const [videoPaused, setVideoPaused] = useState(false);
  const [currentSong, setCurrentSong] = useState("");
  const [musicPlaying, setMusicPlaying] = useState(false);
  const [playMode, setPlayMode] = useState<"none" | "queue" | "folder">("none");
  const [folderPlayList, setFolderPlayList] = useState<string[]>([]);
  const [folderPlayIndex, setFolderPlayIndex] = useState(0);
  const [playingMusicFolder, setPlayingMusicFolder] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const gameStripRef = useRef<HTMLDivElement>(null);

  const closeAllOverlays = useCallback(() => {
    setConfirmDialog(null);
    setShowAddDialog(false);
    setEpisodeFolder(null);
    setMusicFolderDialog(null);
    setShowSettings(false);
    setShowQr(false);
  }, []);

  const selectedGame = useMemo(
    () => config.games.find((game) => game.path === selectedGamePath) ?? config.games[0] ?? null,
    [config.games, selectedGamePath],
  );

  const musicFolders = useMemo(() => {
    const groups = new Map<string, string[]>();
    config.musicFiles.forEach((songPath) => {
      const dir = getDirName(songPath);
      const group = groups.get(dir);
      if (group) group.push(songPath);
      else groups.set(dir, [songPath]);
    });
    groups.forEach((files) =>
      files.sort((a, b) => getFileName(a).localeCompare(getFileName(b), "en", { numeric: true })),
    );
    return Array.from(groups, ([path, files]) => ({ path, name: getFileName(path), files })).sort((a, b) =>
      a.name.localeCompare(b.name, "en"),
    ) as MusicFolder[];
  }, [config.musicFiles]);

  const videoFolders = useMemo(() => {
    const groups = new Map<string, VideoItem[]>();
    config.videoItems.forEach((video) => {
      const dir = getDirName(video.path);
      const group = groups.get(dir);
      if (group) group.push(video);
      else groups.set(dir, [video]);
    });
    return Array.from(groups, ([path, files]) => ({ path, name: getFileName(path), files })).sort((a, b) =>
      a.name.localeCompare(b.name, "en"),
    );
  }, [config.videoItems]);

  const filteredFolderTracks = useMemo(() => {
    if (!musicFolderDialog) return [];
    const keyword = musicSearch.trim().toLowerCase();
    if (!keyword) return musicFolderDialog.files;
    return musicFolderDialog.files.filter((path) => getFileName(path).toLowerCase().includes(keyword));
  }, [musicFolderDialog, musicSearch]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  }, [config]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void listen<string>("remote-key", (event) => {
      const now = Date.now();
      if (event.payload === lastRemoteKey.current.key && now - lastRemoteKey.current.time < 120) return;
      lastRemoteKey.current = { key: event.payload, time: now };
      if (event.payload === "Home") {
        closeAllOverlays();
        document.querySelector<HTMLElement>(".game-card")?.focus();
        return;
      }
      if (event.payload === "Back") {
        closeAllOverlays();
        return;
      }
      window.dispatchEvent(new KeyboardEvent("keydown", { key: event.payload, bubbles: true }));
    }).then((dispose) => {
      // Guard against React StrictMode's mount→unmount→mount: if the effect was
      // already cleaned up before the async subscription resolved, dispose now so
      // we don't keep a duplicate listener (which would fire every key twice).
      if (disposed) dispose();
      else unlisten = dispose;
    });
    void invoke<string>("get_local_ip").then(setRemoteIp).catch(console.error);
    void invoke<string>("get_remote_qr").then(setQrSvg).catch(console.error);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [closeAllOverlays]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void listen<string>("gamepad-key", (event) => {
      if (disposed) return;
      window.dispatchEvent(new KeyboardEvent("keydown", { key: event.payload, bubbles: true }));
    }).then((dispose) => {
      if (disposed) dispose();
      else unlisten = dispose;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (!confirmDialog && !showAddDialog && !episodeFolder && !musicFolderDialog && !showSettings && !showQr) return;
      event.preventDefault();
      closeAllOverlays();
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [confirmDialog, showAddDialog, episodeFolder, musicFolderDialog, showSettings, showQr, closeAllOverlays]);

  useEffect(() => {
    if (!playingVideo) return;
    const timer = window.setInterval(async () => {
      try {
        const running = await invoke<boolean>("is_player_running");
        if (running) return;

        const position = Math.max(1, Math.round((Date.now() - playingVideo.startedAt) / 1000));
        setConfig((prev) => ({
          ...prev,
          videoHistory: [
            { path: playingVideo.path, position, lastPlayedAt: Date.now() },
            ...prev.videoHistory.filter((item) => item.path !== playingVideo.path),
          ].slice(0, 3),
        }));
        setPlayingVideo(null);
        setVideoPaused(false);
        await invoke("hide_player_control");
      } catch (error) {
        console.error(error);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [playingVideo]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const results = await Promise.all(
        config.games.map(async (game) => {
          try {
            const iconPath = await invoke<string>("get_game_icon", { path: game.path });
            return [game.path, iconPath] as const;
          } catch {
            return null;
          }
        }),
      );
      if (cancelled) return;
      const icons: Record<string, string> = {};
      results.forEach((result) => {
        if (result) icons[result[0]] = result[1];
      });
      setGameIcons(icons);
    })();
    return () => {
      cancelled = true;
    };
  }, [config.games]);

  useEffect(() => {
    const paths = config.videoHistory.map((item) => item.path).filter((path) => !(path in videoDurations));
    if (paths.length === 0) return;
    let cancelled = false;
    const probe = document.createElement("video");
    probe.preload = "metadata";
    const results: Record<string, number> = {};
    let detachListeners: (() => void) | null = null;
    const loadOne = (index: number) => {
      if (cancelled || index >= paths.length) {
        if (!cancelled && Object.keys(results).length > 0) {
          setVideoDurations((prev) => ({ ...prev, ...results }));
        }
        return;
      }
      const path = paths[index];
      const onLoaded = () => {
        if (Number.isFinite(probe.duration) && probe.duration > 0) results[path] = probe.duration;
        detachListeners?.();
        loadOne(index + 1);
      };
      const onError = () => {
        detachListeners?.();
        loadOne(index + 1);
      };
      const cleanup = () => {
        probe.removeEventListener("loadedmetadata", onLoaded);
        probe.removeEventListener("error", onError);
      };
      detachListeners = cleanup;
      probe.addEventListener("loadedmetadata", onLoaded);
      probe.addEventListener("error", onError);
      probe.src = convertFileSrc(path);
    };
    loadOne(0);
    return () => {
      cancelled = true;
      detachListeners?.();
      probe.removeAttribute("src");
    };
  }, [config.videoHistory]);

  useEffect(() => {
    if (!selectedGame || !gameStripRef.current) return;
    const card = Array.from(gameStripRef.current.children).find(
      (child) => (child as HTMLElement).dataset.gamePath === selectedGame.path,
    );
    card?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }, [selectedGame]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { repairedDirs, videos, music, videoHistory } = await loadMediaLibrary(
        config.videoDirs,
        config.musicDirs,
        config.videoHistory,
      );
      if (cancelled) return;

      setConfig((prev) => ({
        ...prev,
        videoDirs: repairedDirs,
        videoItems: videos ?? prev.videoItems,
        videoHistory,
        musicFiles: music ?? prev.musicFiles,
      }));
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    activeSectionRef.current = activeSection;
  }, [activeSection]);

  useEffect(() => {
    const FOCUSABLE = 'button, [role="button"], [tabindex], input';
    let mouseX = window.innerWidth / 2;
    let mouseY = window.innerHeight / 2;
    let hoverFrame = 0;
    const handleMouseMove = (event: MouseEvent) => {
      mouseX = event.clientX;
      mouseY = event.clientY;
      if (hoverFrame) return;
      hoverFrame = window.requestAnimationFrame(() => {
        hoverFrame = 0;
        const x = mouseX;
        const y = mouseY;
        setShowSettingsButton((prev) => {
          const next = x > window.innerWidth - 130 && y < 90;
          return prev === next ? prev : next;
        });
        const active = document.activeElement as HTMLElement | null;
        if (active && ["INPUT", "TEXTAREA"].includes(active.tagName)) return;
        const card = document
          .elementFromPoint(x, y)
          ?.closest<HTMLElement>(".game-card, .media-card");
        if (card && card !== active) card.focus();
      });
    };

    const isVisible = (el: HTMLElement) => {
      if (el.hasAttribute("disabled")) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const style = window.getComputedStyle(el);
      return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0;
    };

    const getOverlay = () => {
      const overlays = Array.from(document.querySelectorAll<HTMLElement>(".modal-overlay, .settings-overlay"));
      for (let index = overlays.length - 1; index >= 0; index -= 1) {
        if (isVisible(overlays[index])) return overlays[index];
      }
      return null;
    };

    const getFocusables = () => {
      const root: ParentNode = getOverlay() ?? document;
      return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(isVisible);
    };

    const centerOf = (el: HTMLElement) => {
      const rect = el.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    };

    const nearestTo = (items: HTMLElement[], x: number, y: number) => {
      let best: HTMLElement | null = null;
      let bestScore = Infinity;
      for (const el of items) {
        const c = centerOf(el);
        const score = (c.x - x) ** 2 + (c.y - y) ** 2;
        if (score < bestScore) {
          bestScore = score;
          best = el;
        }
      }
      return best;
    };

    const DIRECTIONS: Record<string, [number, number]> = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    };

    let syntheticEnter = false;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (syntheticEnter) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) return;

      if (event.key === "Enter") {
        if (active && active !== document.body && typeof active.click === "function") {
          event.preventDefault();
          if (active.dataset.enterHandler === "true") {
            syntheticEnter = true;
            active.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
            syntheticEnter = false;
          } else {
            active.click();
          }
        }
        return;
      }

      const navKey = KEY_ALIAS[event.key];
      if (!navKey) return;
      event.preventDefault();

      const dir = DIRECTIONS[navKey];
      const overlay = getOverlay();

      // ---- overlays (modals / settings) keep geometric navigation ----
      if (overlay) {
        const modalItems = getFocusables();
        if (modalItems.length === 0) return;
        if (!active || active === document.body || !modalItems.includes(active)) {
          nearestTo(modalItems, mouseX, mouseY)?.focus();
          return;
        }
        const from = centerOf(active);
        let best: HTMLElement | null = null;
        let bestScore = Infinity;
        for (const el of modalItems) {
          if (el === active || active.contains(el)) continue;
          const c = centerOf(el);
          const dx = c.x - from.x;
          const dy = c.y - from.y;
          const along = dx * dir[0] + dy * dir[1];
          if (along <= 4) continue;
          const perp = Math.abs(dx * dir[1] - dy * dir[0]);
          const score = along + perp * 2.2;
          if (score < bestScore) {
            bestScore = score;
            best = el;
          }
        }
        if (!best) best = nearestTo(modalItems.filter((el) => el !== active), from.x, from.y);
        best?.focus();
        return;
      }

      const isVertical = navKey === "ArrowUp" || navKey === "ArrowDown";
      const isFloat = !!active?.classList.contains("card-float");

      // When a card's action buttons are open (after Enter), Right steps
      // onto the Shuffle / List buttons and Left steps back to the card.
      if (!isVertical) {
        const wrap = active?.closest<HTMLElement>(".media-card-wrap");
        if (wrap?.classList.contains("keyboard-open")) {
          const floats = Array.from(wrap.querySelectorAll<HTMLElement>(".card-float")).filter(isVisible);
          if (isFloat) {
            const floatIndex = floats.indexOf(active!);
            const nextFloat = navKey === "ArrowRight" ? floats[floatIndex + 1] : floats[floatIndex - 1];
            if (nextFloat) {
              nextFloat.focus();
              return;
            }
            if (navKey === "ArrowLeft") {
              wrap.querySelector<HTMLElement>(".media-card")?.focus();
              return;
            }
          } else if (navKey === "ArrowRight" && floats.length > 0) {
            const card = wrap.querySelector<HTMLElement>(".media-card");
            if (card && (active === card || card.contains(active))) {
              floats[0].focus();
              return;
            }
          }
        }
      }


      // Up / Down move one visual row inside the current section first
      // (e.g. card 1 -> card 6); only at the top/bottom row do they
      // switch to the previous/next section.
      if (isVertical) {
        // While on an open card's action buttons, Up / Down toggle between them.
        if (isFloat) {
          const openWrap = active!.closest<HTMLElement>(".media-card-wrap.keyboard-open");
          if (openWrap) {
            const openFloats = Array.from(openWrap.querySelectorAll<HTMLElement>(".card-float")).filter(isVisible);
            const openIndex = openFloats.indexOf(active!);
            const nextFloat = navKey === "ArrowDown" ? openFloats[openIndex + 1] : openFloats[openIndex - 1];
            if (nextFloat) {
              nextFloat.focus();
              return;
            }
          }
        }
        const row =
          active?.closest<HTMLElement>(".game-cards, .media-scroller") ??
          document.querySelector<HTMLElement>(".section-row.is-active .game-cards, .section-row.is-active .media-scroller");
        if (row) {
          const cards = Array.from(row.querySelectorAll<HTMLElement>(".game-card, .media-card")).filter(isVisible);
          let index = -1;
          if (active) {
            if (isFloat) {
              const ownerCard = active.closest(".media-card-wrap")?.querySelector<HTMLElement>(".media-card");
              if (ownerCard) index = cards.indexOf(ownerCard);
            } else {
              index = cards.indexOf(active);
              if (index < 0) index = cards.findIndex((el) => el.contains(active));
            }
          }
          if (index >= 0) {
            const centerY = (el: HTMLElement) => {
              const rect = el.getBoundingClientRect();
              return rect.top + rect.height / 2;
            };
            const ys = cards.map(centerY);
            const sorted = [...ys].sort((a, b) => a - b);
            const rowCenters: number[] = [];
            for (const y of sorted) {
              const last = rowCenters[rowCenters.length - 1];
              if (last === undefined || y - last > 80) rowCenters.push(y);
            }
            const rowOf = (y: number) => {
              let best = 0;
              let bestDistance = Infinity;
              rowCenters.forEach((center, i) => {
                const distance = Math.abs(y - center);
                if (distance < bestDistance) {
                  bestDistance = distance;
                  best = i;
                }
              });
              return best;
            };
            const currentRow = rowOf(ys[index]);
            const nextRow = currentRow + (navKey === "ArrowDown" ? 1 : -1);
            if (nextRow >= 0 && nextRow < rowCenters.length) {
              const currentLeft = cards[index].getBoundingClientRect().left;
              const candidates = cards.filter((_, i) => rowOf(ys[i]) === nextRow);
              let targetCard = candidates[0];
              let bestDistance = Infinity;
              for (const el of candidates) {
                const distance = Math.abs(el.getBoundingClientRect().left - currentLeft);
                if (distance < bestDistance) {
                  bestDistance = distance;
                  targetCard = el;
                }
              }
              targetCard?.focus();
              targetCard?.scrollIntoView({ block: "nearest", inline: "nearest" });
              return;
            }
          }
        }
        const order: Section[] = ["game", "video", "music"];
        const current = order.indexOf(activeSectionRef.current);
        const delta = navKey === "ArrowDown" ? 1 : -1;
        const next = Math.min(order.length - 1, Math.max(0, current + delta));
        if (next === current) return;
        const target = order[next];
        setNavDir(delta > 0 ? "down" : "up");
        setActiveSection(target);
        requestAnimationFrame(() => {
          document
            .querySelector<HTMLElement>(`[data-section="${target}"] .game-card, [data-section="${target}"] .media-card`)
            ?.focus();
        });
        return;
      }

      // Left / Right move exactly one card at a time within the active row,
      // using DOM order so focus never leaps to the far end of the list.
      const row =
        active?.closest<HTMLElement>(".game-cards, .media-scroller") ??
        document.querySelector<HTMLElement>(".section-row.is-active .game-cards, .section-row.is-active .media-scroller");
      if (!row) return;
      const cards = Array.from(row.querySelectorAll<HTMLElement>(".game-card, .media-card")).filter(isVisible);
      if (cards.length === 0) return;

      let index = -1;
      if (active) {
        if (isFloat) {
          const ownerCard = active.closest(".media-card-wrap")?.querySelector<HTMLElement>(".media-card");
          if (ownerCard) index = cards.indexOf(ownerCard);
        } else {
          index = cards.indexOf(active);
          if (index < 0) index = cards.findIndex((el) => el.contains(active));
        }
      }
      // Nothing focused yet: select the first card instead of jumping around.
      if (index < 0) {
        cards[0].focus();
        return;
      }

      const targetCard = navKey === "ArrowRight" ? cards[index + 1] : cards[index - 1];
      if (targetCard) {
        targetCard.focus();
        targetCard.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("keydown", handleKeyDown);
      if (hoverFrame) window.cancelAnimationFrame(hoverFrame);
    };
  }, []);

  const addVideoDir = async () => {
    try {
      const selected = await open({ directory: true, multiple: false, title: "Select a video folder" });
      if (typeof selected !== "string") return;
      if (config.videoDirs.includes(selected)) {
        setNotice("This video folder is already in your library.");
        return;
      }
      const items = await scanVideoDir(selected);
      if (items === null) {
        setNotice("Could not read that folder. Check its permissions.");
        return;
      }
      setConfig((prev) => ({
        ...prev,
        videoDirs: [...prev.videoDirs, selected],
        videoItems: [...prev.videoItems, ...items],
      }));
      setNotice(items.length > 0 ? `Added ${items.length} video(s).` : "Folder added, but no supported videos were found.");
    } catch (error) {
      console.error(error);
      setNotice("Failed to add the video folder. See the console for details.");
    }
  };

  const removeVideoDir = (dir: string) => {
    setConfig((prev) => ({
      ...prev,
      videoDirs: prev.videoDirs.filter((item) => item !== dir),
      videoItems: prev.videoItems.filter((item) => !item.path.startsWith(`${dir}/`)),
      videoHistory: prev.videoHistory.filter((item) => !item.path.startsWith(`${dir}/`)),
    }));
  };

  const addMusicDir = async () => {
    try {
      const selected = await open({ directory: true, multiple: false, title: "Select a music folder" });
      if (typeof selected !== "string") return;
      if (config.musicDirs.includes(selected)) {
        setNotice("This music folder is already in your library.");
        return;
      }
      const files = await scanMusicDir(selected);
      if (files === null) {
        setNotice("Could not read that folder. Check its permissions.");
        return;
      }
      setConfig((prev) => ({
        ...prev,
        musicDirs: [...prev.musicDirs, selected],
        musicFiles: [...prev.musicFiles, ...files],
      }));
      setNotice(files.length > 0 ? `Added ${files.length} track(s).` : "Folder added, but no supported tracks were found.");
    } catch (error) {
      console.error(error);
      setNotice("Failed to add the music folder. See the console for details.");
    }
  };

  const removeMusicDir = (dir: string) => {
    setConfig((prev) => ({
      ...prev,
      musicDirs: prev.musicDirs.filter((item) => item !== dir),
      musicFiles: prev.musicFiles.filter((item) => !item.startsWith(`${dir}/`)),
      musicQueue: prev.musicQueue.filter((item) => !item.startsWith(`${dir}/`)),
    }));
  };

  const selectGameFile = async () => {
    try {
      const selected = await open({
        multiple: false,
        title: "Select a program to add",
        filters: [{ name: "Executable", extensions: ["exe", "bat", "cmd", "lnk"] }],
      });
      if (typeof selected !== "string") return;
      if (config.games.some((game) => game.path === selected)) {
        setNotice("That program is already in your library.");
        return;
      }
      const name = newGameName.trim() || getFileName(selected).replace(/\.[^.]+$/, "");
      setConfig((prev) => ({
        ...prev,
        games: [...prev.games, { name, path: selected }],
      }));
      setNewGameName("");
      setShowAddDialog(false);
      setSelectedGamePath(selected);
      setNotice(`Added “${name}” to your library.`);
    } catch (error) {
      console.error(error);
      setNotice("Failed to add the program. See the console for details.");
    }
  };

  const selectPotPlayer = async () => {
    try {
      const selected = await open({
        multiple: false,
        title: "Select PotPlayer",
        filters: [{ name: "Executable", extensions: ["exe"] }],
      });
      if (typeof selected !== "string") return;
      setConfig((prev) => ({ ...prev, potPlayerPath: selected }));
      setNotice(`Player set to ${getFileName(selected)}.`);
    } catch (error) {
      console.error(error);
      setNotice("Failed to select the player. See the console for details.");
    }
  };

  const refreshMedia = async () => {
    const { repairedDirs, videos, music, videoHistory } = await loadMediaLibrary(
      config.videoDirs,
      config.musicDirs,
      config.videoHistory,
    );
    setConfig((prev) => ({
      ...prev,
      videoDirs: repairedDirs,
      videoItems: videos ?? prev.videoItems,
      videoHistory: videos ? videoHistory : prev.videoHistory,
      musicFiles: music ?? prev.musicFiles,
    }));
    setNotice(`Library refreshed: ${videos?.length ?? 0} videos, ${music?.length ?? 0} tracks.`);
  };

  const removeGame = (path: string) => {
    setConfig((prev) => ({
      ...prev,
      games: prev.games.filter((game) => game.path !== path),
    }));
    if (selectedGamePath === path) setSelectedGamePath(null);
    setNotice("Removed from library.");
  };

  const handleContextMenu = (event: React.MouseEvent) => {
    const target = event.target as HTMLElement;
    if (["INPUT", "TEXTAREA"].includes(target.tagName) || target.isContentEditable) return;
    event.preventDefault();
    void refreshMedia();
  };

  const launchGame = async (path: string) => {
    try {
      await invoke("launch_game", { path });
      setNotice("Launching…");
    } catch (error) {
      console.error(error);
      setNotice(`Failed to launch: ${String(error)}`);
    }
  };

  const pauseMusic = () => {
    const audio = audioRef.current;
    if (audio && !audio.paused) {
      audio.pause();
      setMusicPlaying(false);
    }
  };

  const pauseVideo = async () => {
    if (!playingVideo || videoPaused || !config.potPlayerPath) return;
    try {
      await invoke("send_player_command", {
        player: config.potPlayerPath,
        command: "/pause",
      });
      setVideoPaused(true);
    } catch (error) {
      console.error(error);
    }
  };

  const playSong = (songPath: string, mode: "none" | "queue" | "folder" = "none") => {
    void pauseVideo();
    setCurrentSong(songPath);
    setPlayMode(mode);
    setMusicPlaying(true);
    if (mode !== "folder") setPlayingMusicFolder(null);
    if (audioRef.current) {
      audioRef.current.src = convertFileSrc(songPath);
      audioRef.current.play().catch(console.error);
    }
  };

  const addToFavorites = (songPath: string) => {
    setConfig((prev) => ({
      ...prev,
      musicQueue: prev.musicQueue.includes(songPath) ? prev.musicQueue : [...prev.musicQueue, songPath],
    }));
    setNotice("Added to favorites.");
  };

  const removeFromFavorites = (songPath: string) => {
    setConfig((prev) => ({
      ...prev,
      musicQueue: prev.musicQueue.filter((path) => path !== songPath),
    }));
  };

  const startFavoritesPlayback = () => {
    const first = config.musicQueue[0];
    if (first) playSong(first, "queue");
  };

  const toggleFavoritesPlayback = () => {
    const audio = audioRef.current;
    if (playMode === "queue" && currentSong && audio) {
      if (audio.paused) {
        void pauseVideo();
        audio.play().then(() => setMusicPlaying(true)).catch(console.error);
      } else {
        audio.pause();
        setMusicPlaying(false);
      }
      return;
    }
    startFavoritesPlayback();
  };

  const playNextFavorite = () => {
    if (config.musicQueue.length === 0) return;
    const currentIndex = config.musicQueue.indexOf(currentSong);
    const nextPath =
      playMode === "queue" && currentIndex >= 0 && currentIndex + 1 < config.musicQueue.length
        ? config.musicQueue[currentIndex + 1]
        : config.musicQueue[0];
    void pauseVideo();
    playSong(nextPath, "queue");
  };

  const toggleCurrentSong = () => {
    const audio = audioRef.current;
    if (!currentSong || !audio) return;
    if (audio.paused) {
      void pauseVideo();
      audio.play().then(() => setMusicPlaying(true)).catch(console.error);
    } else {
      audio.pause();
      setMusicPlaying(false);
    }
  };

  const playMusicList = (files: string[], random: boolean, folderPath: string | null) => {
    if (files.length === 0) return;
    const list = random ? [...files].sort(() => Math.random() - 0.5) : files;
    setFolderPlayList(list);
    setFolderPlayIndex(0);
    setPlayingMusicFolder(folderPath);
    playSong(list[0], "folder");
  };

  const playMusicFolder = (folder: MusicFolder, random: boolean) => {
    playMusicList(folder.files, random, folder.path);
  };

  const playFavorites = (random: boolean) => {
    playMusicList(config.musicQueue, random, null);
  };

  const openFavoritesList = () => {
    setMusicFolderDialog({ path: FAVORITES_ID, name: "My Favorites", files: config.musicQueue });
    setMusicSearch("");
    setKeyboardCard(null);
  };

  const handleSongEnd = () => {
    if (playMode === "queue") {
      const index = config.musicQueue.indexOf(currentSong);
      const next = index >= 0 ? config.musicQueue[index + 1] : undefined;
      if (next) playSong(next, "queue");
      else {
        setCurrentSong("");
        setMusicPlaying(false);
        setPlayMode("none");
      }
      return;
    }
    if (playMode === "folder") {
      const nextIndex = folderPlayIndex + 1;
      if (nextIndex < folderPlayList.length) {
        setFolderPlayIndex(nextIndex);
        playSong(folderPlayList[nextIndex], "folder");
      } else {
        setCurrentSong("");
        setMusicPlaying(false);
        setPlayMode("none");
        setPlayingMusicFolder(null);
        setFolderPlayList([]);
      }
      return;
    }
    setCurrentSong("");
    setMusicPlaying(false);
  };

  const playVideo = async (videoPath: string) => {
    pauseMusic();
    setEpisodeFolder(null);
    setVideoPaused(false);
    const historyEntry = config.videoHistory.find((item) => item.path === videoPath);
    const seek = historyEntry?.position ? formatSeek(historyEntry.position) : "";
    try {
      if (config.potPlayerPath) {
        await invoke("open_with_player", { path: videoPath, player: config.potPlayerPath, seek });
        setPlayingVideo({ path: videoPath, startedAt: Date.now() });
        await invoke("show_player_control");
      } else {
        await openPath(videoPath);
        setConfig((prev) => ({
          ...prev,
          videoHistory: [
            { path: videoPath, position: 0, lastPlayedAt: Date.now() },
            ...prev.videoHistory.filter((item) => item.path !== videoPath),
          ].slice(0, 3),
        }));
      }
    } catch (error) {
      console.error(error);
      if (String(error).includes("File not found")) {
        const renamed = await findRenamedVideo(videoPath);
        if (renamed && renamed.path !== videoPath) {
          setConfig((prev) => ({
            ...prev,
            videoItems: [...prev.videoItems.filter((item) => item.path !== videoPath), renamed],
            videoHistory: prev.videoHistory.map((item) =>
              item.path === videoPath ? { ...item, path: renamed.path } : item,
            ),
          }));
          await playVideo(renamed.path);
          return;
        }
      }
      setNotice(String(error));
    }
  };

  const toggleVideoPlayback = async () => {
    if (!playingVideo || !config.potPlayerPath) {
      const first = config.videoHistory[0];
      if (first) await playVideo(first.path);
      return;
    }
    pauseMusic();
    try {
      await invoke("send_player_command", {
        player: config.potPlayerPath,
        command: videoPaused ? "/play" : "/pause",
      });
      setVideoPaused(!videoPaused);
    } catch (error) {
      console.error(error);
    }
  };

  const stopVideo = async () => {
    try {
      await invoke("close_player");
      await invoke("hide_player_control");
    } catch (error) {
      console.error(error);
    }
    setPlayingVideo(null);
    setVideoPaused(false);
  };

  const requestPlayVideo = (videoPath: string) => {
    setConfirmDialog({
      title: "Play video",
      text: getFileName(videoPath),
      okText: "Play",
      onConfirm: () => void playVideo(videoPath),
    });
  };

  const requestLaunchGame = (game: GameShortcut) => {
    setConfirmDialog({
      title: "Launch program",
      text: game.name,
      okText: "Launch",
      onConfirm: () => void launchGame(game.path),
    });
  };

  const openVideoFolder = (folder: VideoFolder) => {
    if (folder.files.length <= 1) {
      if (folder.files[0]) requestPlayVideo(folder.files[0].path);
      return;
    }
    setEpisodeFolder(folder);
  };

  const playVideoFolder = (folder: VideoFolder) => {
    if (folder.files[0]) requestPlayVideo(folder.files[0].path);
  };

  const miniMode: "video" | "music" | null = playingVideo ? "video" : currentSong ? "music" : null;
  const miniPath = miniMode === "video" ? playingVideo?.path ?? "" : currentSong;

  const sectionClass = (section: Section) => {
    if (activeSection !== section) return "";
    if (navDir === "down") return "is-active enter-down";
    if (navDir === "up") return "is-active enter-up";
    return "is-active";
  };

  return (
    <div className="app-shell" onContextMenu={handleContextMenu}>
      <IconShineDefs />
      <audio ref={audioRef} onEnded={handleSongEnd} style={{ display: "none" }} />

      <header className="topbar">
        <div className="brand" data-tauri-drag-region>
          <Dice section={activeSection} />
          <span className="brand-name">TITANDESK</span>
        </div>
        <div className="topbar-drag" data-tauri-drag-region />
        <div className="topbar-right">
          <button
            className="topbar-qr"
            title="Scan to connect your phone"
            aria-label="Phone remote QR code"
            onClick={() => setShowQr(true)}
            dangerouslySetInnerHTML={{ __html: qrSvg }}
          />
          <button
            className={`icon-btn settings-trigger ${showSettingsButton ? "visible" : ""}`}
            title="Settings"
            aria-label="Settings"
            onClick={() => setShowSettings(true)}
          >
            <SettingsIcon />
          </button>
        </div>
      </header>

      <main className="stage">
      <section
        className={`game-strip section-row ${sectionClass("game")}`}
        data-section="game"
        onMouseEnter={() => setActiveSection("game")}
        onFocusCapture={() => setActiveSection("game")}
        onClick={() => setActiveSection("game")}
      >
        <div className="strip-heading">
          <SectionLabel label="GAMES" />
        </div>
        <div className="game-cards" ref={gameStripRef}>
          {config.games.map((game) => {
            const active = selectedGame?.path === game.path;
            return (
              <button
                key={game.path}
                data-game-path={game.path}
                className={`game-card ${active ? "selected" : ""}`}
                data-enter-handler="true"
                title={game.path}
                onClick={() => setSelectedGamePath(game.path)}
                onDoubleClick={() => requestLaunchGame(game)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  event.stopPropagation();
                  requestLaunchGame(game);
                }}
              >
                <span className="game-card-art">
                  {gameIcons[game.path] ? (
                    <img src={convertFileSrc(gameIcons[game.path])} alt="" />
                  ) : (
                    <ExeIcon />
                  )}
                </span>
                <MarqueeText className="game-card-name" text={game.name} />
              </button>
            );
          })}
          <button className="game-card add-card" title="Add a program" onClick={() => setShowAddDialog(true)}>
            <span className="add-card-plus"><PlusIcon /></span>
            <span className="game-card-name">Add</span>
          </button>
        </div>
      </section>

      <section
        className={`media-row section-row ${sectionClass("video")}`}
        data-section="video"
        onMouseEnter={() => setActiveSection("video")}
        onFocusCapture={() => setActiveSection("video")}
        onClick={() => setActiveSection("video")}
      >
        <div className="row-header">
          <SectionLabel label="VIDEOS" />
        </div>
        <div className="media-scroller">
          {config.videoHistory.map((entry) => {
            const duration = videoDurations[entry.path];
            const percent = duration && entry.position > 0
              ? Math.min(100, Math.round((entry.position / duration) * 100))
              : null;
            const metaText = entry.lastPlayedAt > 0 ? `Watched · ${formatPlayedAt(entry.lastPlayedAt)}` : entry.position > 0 ? formatPosition(entry.position) : "New";
            return (
              <button className="media-card" key={entry.path} onClick={() => requestPlayVideo(entry.path)}>
                <span className="thumb thumb-history">
                  <span className="thumb-glass"><img src={videoLogo} alt="" /></span>
                  {percent !== null && (
                    <span className="thumb-progress"><i style={{ width: `${percent}%` }} /></span>
                  )}
                </span>
                <MarqueeText className="card-title" text={getFileName(entry.path)} />
                <span className="card-meta">{metaText}</span>
              </button>
            );
          })}
          {videoFolders.map((folder) => (
            <div className="media-card-wrap" key={folder.path}>
              <button className="media-card" onClick={() => openVideoFolder(folder)}>
                <span className="thumb thumb-folder">
                  <span className="thumb-glass"><FolderIcon /></span>
                </span>
                <MarqueeText className="card-title" text={folder.name} />
                <span className="card-meta">{folder.files.length > 1 ? `${folder.files.length} episodes` : "Film"}</span>
              </button>
              <button
                className="card-float"
                title="Play"
                aria-label="Play folder"
                onClick={(event) => {
                  event.stopPropagation();
                  playVideoFolder(folder);
                }}
              >
                <PlayIcon />
              </button>
            </div>
          ))}
          {config.videoHistory.length === 0 && videoFolders.length === 0 && (
            <div className="empty-hint">No videos yet. Use + to add a folder.</div>
          )}
        </div>
      </section>

      <section
        className={`media-row music-row section-row ${sectionClass("music")}`}
        data-section="music"
        onMouseEnter={() => setActiveSection("music")}
        onFocusCapture={() => setActiveSection("music")}
        onClick={() => setActiveSection("music")}
      >
        <div className="row-header">
          <SectionLabel label="MUSIC" />
          <div className="row-actions">
            <button
              className="icon-btn"
              title="Search tracks"
              aria-label="Search tracks"
              onClick={() => setShowMusicSearch((prev) => !prev)}
            >
              <SearchIcon />
            </button>
          </div>
        </div>
        {showMusicSearch && (
          <input
            className="search-input"
            value={musicSearch}
            onChange={(event) => setMusicSearch(event.target.value)}
            placeholder="Search tracks or folders"
            aria-label="Search tracks"
            autoFocus
          />
        )}
        <div className="media-scroller">
          {config.musicQueue.length > 0 && (
            <div
              className={`media-card-wrap ${keyboardCard === FAVORITES_ID ? "keyboard-open" : ""}`}
              onMouseLeave={() => setKeyboardCard(null)}
            >
              <button
                className="media-card"
                data-enter-handler="true"
                onClick={toggleFavoritesPlayback}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  event.stopPropagation();
                  setKeyboardCard(keyboardCard === FAVORITES_ID ? null : FAVORITES_ID);
                }}
              >
                <span className="thumb thumb-music">
                  <span className={`thumb-glass ${musicPlaying && currentSong !== "" && config.musicQueue.includes(currentSong) && playMode !== "folder" ? "playing" : ""}`}><FavoritesIcon /></span>
                </span>
                <span className="card-title">My Favorites</span>
                <span className="card-meta">{config.musicQueue.length} tracks</span>
              </button>
              <button
                className="card-float"
                title="Shuffle"
                aria-label="Shuffle favorites"
                onClick={(event) => {
                  event.stopPropagation();
                  playFavorites(true);
                  setKeyboardCard(null);
                }}
              >
                <ShuffleIcon />
              </button>
              <button
                className="card-float card-float-shuffle"
                title="Open list"
                aria-label="Open favorites list"
                onClick={(event) => {
                  event.stopPropagation();
                  openFavoritesList();
                }}
              >
                <ListIcon />
              </button>
            </div>
          )}
          {musicFolders
            .filter((folder) => {
              const keyword = musicSearch.trim().toLowerCase();
              if (!keyword) return true;
              return folder.name.toLowerCase().includes(keyword)
                || folder.files.some((file) => getFileName(file).toLowerCase().includes(keyword));
            })
            .map((folder) => {
              const keyboardOpen = keyboardCard === folder.path;
              return (
                <div
                  className={`media-card-wrap ${keyboardOpen ? "keyboard-open" : ""}`}
                  key={folder.path}
                  onMouseLeave={() => setKeyboardCard(null)}
                >
                  <button
                    className="media-card"
                    data-enter-handler="true"
                    onClick={() => {
                      setMusicFolderDialog(folder);
                      setMusicSearch("");
                      setKeyboardCard(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      event.stopPropagation();
                      setKeyboardCard(keyboardOpen ? null : folder.path);
                    }}
                  >
                    <span className="thumb thumb-music">
                      <span className={`thumb-glass ${playingMusicFolder === folder.path && playMode === "folder" && musicPlaying ? "playing" : ""}`}><MusicListIcon /></span>
                    </span>
                    <MarqueeText className="card-title" text={folder.name} />
                    <span className="card-meta">
                      {folder.files.length} tracks
                      {playingMusicFolder === folder.path && playMode === "folder" && musicPlaying ? " · playing" : ""}
                    </span>
                  </button>
                  <button
                    className="card-float"
                    title="Shuffle"
                    aria-label="Shuffle folder"
                    onClick={(event) => {
                      event.stopPropagation();
                      playMusicFolder(folder, true);
                      setKeyboardCard(null);
                    }}
                  >
                    <ShuffleIcon />
                  </button>
                  <button
                    className="card-float card-float-shuffle"
                    title="Open list"
                    aria-label="Open music list"
                    onClick={(event) => {
                      event.stopPropagation();
                      setMusicFolderDialog(folder);
                      setMusicSearch("");
                      setKeyboardCard(null);
                    }}
                  >
                    <ListIcon />
                  </button>
                </div>
              );
            })}
          {musicFolders.length === 0 && config.musicQueue.length === 0 && (
            <div className="empty-hint">No music yet. Use + to add a folder.</div>
          )}
        </div>
      </section>

      {activeSection !== "game" && (
        <button
          className="page-hint page-hint-up"
          title="Previous section"
          aria-label="Previous section"
          onClick={() => {
            setNavDir("up");
            setActiveSection((prev) => (prev === "music" ? "video" : "game"));
          }}
        >
          <span className="page-hint-chevron">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 15l6-6 6 6" />
            </svg>
          </span>
        </button>
      )}
      {activeSection !== "music" && (
        <button
          className="page-hint page-hint-down"
          title="Next section"
          aria-label="Next section"
          onClick={() => {
            setNavDir("down");
            setActiveSection((prev) => (prev === "game" ? "video" : "music"));
          }}
        >
          <span className="page-hint-chevron">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </span>
        </button>
      )}
      </main>

      {miniMode && miniPath && (
        <div className="mini-player">
          <span className={`mini-eq ${miniMode === "video" || musicPlaying ? "playing" : ""}`}><NoteIcon /></span>
          <span className="mini-title">{getFileName(miniPath)}</span>
          <button
            className="icon-btn"
            title={miniMode === "video" ? (videoPaused ? "Play" : "Pause") : musicPlaying ? "Pause" : "Play"}
            aria-label={miniMode === "video" ? (videoPaused ? "Play" : "Pause") : musicPlaying ? "Pause" : "Play"}
            onClick={miniMode === "video" ? () => void toggleVideoPlayback() : toggleCurrentSong}
          >
            {miniMode === "video" ? (videoPaused ? <PlayIcon /> : <PauseIcon />) : musicPlaying ? <PauseIcon /> : <PlayIcon />}
          </button>
          {miniMode === "music" && (
            <button className="icon-btn" title="Next" aria-label="Next" onClick={playNextFavorite}><NextIcon /></button>
          )}
          <button
            className="icon-btn"
            title="Stop"
            aria-label="Stop"
            onClick={miniMode === "video" ? () => void stopVideo() : () => { pauseMusic(); setCurrentSong(""); setPlayMode("none"); }}
          >
            <CloseIcon />
          </button>
        </div>
      )}

      {notice && <div className="toast">{notice}</div>}

      {confirmDialog && (
        <div className="modal-overlay" onClick={() => setConfirmDialog(null)}>
          <div className="modal confirm-dialog" onClick={(event) => event.stopPropagation()}>
            <h3>{confirmDialog.title}</h3>
            <p>{confirmDialog.text}</p>
            <div className="dialog-actions">
              <button className="btn-ghost" onClick={() => setConfirmDialog(null)}>Cancel</button>
              <button
                className="btn-primary"
                autoFocus
                onClick={() => {
                  const action = confirmDialog.onConfirm;
                  setConfirmDialog(null);
                  action();
                }}
              >
                {confirmDialog.okText}
              </button>
            </div>
          </div>
        </div>
      )}

      {showAddDialog && (
        <div className="modal-overlay" onClick={() => setShowAddDialog(false)}>
          <div className="modal add-dialog" onClick={(event) => event.stopPropagation()}>
            <span className="add-dialog-icon"><PlusIcon /></span>
            <h2>Add games and apps to your library</h2>
            <p>Choose a local program to add it to your collection.</p>
            <input
              className="dialog-input"
              value={newGameName}
              onChange={(event) => setNewGameName(event.target.value)}
              placeholder="Custom name (optional)"
              aria-label="Custom name"
            />
            <button className="btn-primary add-primary" onClick={() => void selectGameFile()}>
              <PlusIcon /> Add
            </button>
            <div className="add-dialog-links">
              <button className="link-btn" onClick={() => { setShowAddDialog(false); void addVideoDir(); }}>Add video folder</button>
              <button className="link-btn" onClick={() => { setShowAddDialog(false); void addMusicDir(); }}>Add music folder</button>
            </div>
          </div>
        </div>
      )}

      {episodeFolder && (
        <div className="modal-overlay" onClick={() => setEpisodeFolder(null)}>
          <div className="modal episode-dialog" onClick={(event) => event.stopPropagation()}>
            <div className="dialog-header">
              <h3>{episodeFolder.name}</h3>
              <button className="icon-btn" title="Close" aria-label="Close" onClick={() => setEpisodeFolder(null)}>
                <CloseIcon />
              </button>
            </div>
            <p className="dialog-subtitle">{episodeFolder.files.length} episodes</p>
            <div className="episode-grid">
              {episodeFolder.files.map((video, index) => (
                <button key={video.path} title={video.name} onClick={() => void playVideo(video.path)}>
                  <span className="episode-number">{padNumber(index + 1)}</span>
                  <span className="episode-name">{getFileName(video.path)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {musicFolderDialog && (
        <div className="modal-overlay" onClick={() => setMusicFolderDialog(null)}>
          <div className="modal music-dialog" onClick={(event) => event.stopPropagation()}>
            <div className="dialog-header">
              <h3>{musicFolderDialog.name}</h3>
              <button className="icon-btn" title="Close" aria-label="Close" onClick={() => setMusicFolderDialog(null)}>
                <CloseIcon />
              </button>
            </div>
            <div className="dialog-tools">
              <input
                className="dialog-input"
                value={musicSearch}
                onChange={(event) => setMusicSearch(event.target.value)}
                placeholder="Search tracks"
                aria-label="Search tracks"
              />
              <button className="btn-ghost" onClick={() => playMusicFolder(musicFolderDialog, true)}>
                <ShuffleIcon /> Shuffle
              </button>
            </div>
            <ul className="track-list">
              {filteredFolderTracks.map((path) => {
                const isCurrent = playMode === "folder" && currentSong === path && musicPlaying;
                return (
                  <li key={path}>
                    <span className="track-name">
                      {isCurrent ? <NoteIcon /> : <PlaylistIcon />}
                      {getFileName(path)}
                    </span>
                    <div className="track-actions">
                      <button
                        className="icon-btn"
                        title="Play"
                        aria-label="Play track"
                        onClick={() => {
                          if (musicFolderDialog.path === FAVORITES_ID) {
                            playSong(path, "queue");
                          } else {
                            setFolderPlayList(musicFolderDialog.files);
                            setFolderPlayIndex(musicFolderDialog.files.indexOf(path));
                            setPlayingMusicFolder(musicFolderDialog.path);
                            playSong(path, "folder");
                          }
                        }}
                      >
                        <PlayIcon />
                      </button>
                      {config.musicQueue.includes(path) ? (
                        <button className="icon-btn starred" title="Remove from favorites" aria-label="Remove from favorites" onClick={() => removeFromFavorites(path)}>
                          <StarIcon filled />
                        </button>
                      ) : (
                        <button className="icon-btn" title="Add to favorites" aria-label="Add to favorites" onClick={() => addToFavorites(path)}>
                          <StarIcon filled={false} />
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
              {filteredFolderTracks.length === 0 && <li className="track-empty">No matching tracks.</li>}
            </ul>
          </div>
        </div>
      )}

      {showQr && (
        <div className="modal-overlay" onClick={() => setShowQr(false)}>
          <div className="modal qr-dialog" onClick={(event) => event.stopPropagation()}>
            <div className="dialog-header">
              <h3>Phone remote</h3>
              <button className="icon-btn" title="Close" aria-label="Close QR" onClick={() => setShowQr(false)}>
                <CloseIcon />
              </button>
            </div>
            <div className="qr-code" dangerouslySetInnerHTML={{ __html: qrSvg }} />
            <p className="qr-url">http://{remoteIp || "YOUR-PC-IP"}:{REMOTE_PORT}</p>
            <p className="settings-tip">Scan with your phone on the same Wi-Fi to open the controller.</p>
          </div>
        </div>
      )}

      {showSettings && (
        <div className="settings-overlay" onClick={() => setShowSettings(false)}>
          <div className="settings-panel" onClick={(event) => event.stopPropagation()}>
            <div className="dialog-header">
              <h2>Settings</h2>
              <button className="icon-btn" title="Close" aria-label="Close settings" onClick={() => setShowSettings(false)}>
                <CloseIcon />
              </button>
            </div>
            <div className="settings-body">
              <section className="settings-section">
                <div className="settings-section-title">
                  <h3>Remote control</h3>
                </div>
                <p className="settings-tip">Open this address on your phone while connected to the same Wi-Fi.</p>
                <div className="remote-url">http://{remoteIp || "YOUR-PC-IP"}:{REMOTE_PORT}</div>
              </section>

              <section className="settings-section">
                <div className="settings-section-title">
                  <h3>External player</h3>
                  <button className="btn-ghost" onClick={() => void refreshMedia()}>Refresh library</button>
                </div>
                <p className="settings-tip">Videos open in PotPlayer or your system default player.</p>
                <div className="settings-form">
                  <input
                    value={config.potPlayerPath}
                    onChange={(event) => setConfig((prev) => ({ ...prev, potPlayerPath: event.target.value }))}
                    placeholder="PotPlayer path (empty = system default)"
                    aria-label="PotPlayer path"
                  />
                  <button className="btn-ghost" onClick={() => void selectPotPlayer()}>Select</button>
                  {config.potPlayerPath && (
                    <button className="btn-ghost" onClick={() => setConfig((prev) => ({ ...prev, potPlayerPath: "" }))}>Clear</button>
                  )}
                </div>
              </section>

              <section className="settings-section">
                <div className="settings-section-title">
                  <h3>Video folders</h3>
                  <button className="btn-primary small" onClick={() => void addVideoDir()}><PlusIcon /> Add</button>
                </div>
                {config.videoDirs.length === 0 ? (
                  <div className="settings-empty">No video folders added.</div>
                ) : (
                  <ul className="settings-list">
                    {config.videoDirs.map((dir) => (
                      <li key={dir}>
                        <span className="ellipsis">{dir}</span>
                        <button className="link-btn" onClick={() => removeVideoDir(dir)}>Remove</button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="settings-section">
                <div className="settings-section-title">
                  <h3>Music folders</h3>
                  <button className="btn-primary small" onClick={() => void addMusicDir()}><PlusIcon /> Add</button>
                </div>
                {config.musicDirs.length === 0 ? (
                  <div className="settings-empty">No music folders added.</div>
                ) : (
                  <ul className="settings-list">
                    {config.musicDirs.map((dir) => (
                      <li key={dir}>
                        <span className="ellipsis">{dir}</span>
                        <button className="link-btn" onClick={() => removeMusicDir(dir)}>Remove</button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="settings-section">
                <div className="settings-section-title">
                  <h3>Programs</h3>
                  <button className="btn-primary small" onClick={() => setShowAddDialog(true)}><PlusIcon /> Add</button>
                </div>
                {config.games.length === 0 ? (
                  <div className="settings-empty">No programs added.</div>
                ) : (
                  <ul className="settings-list">
                    {config.games.map((game) => (
                      <li key={game.path}>
                        <span className="ellipsis"><strong>{game.name}</strong><span className="settings-path"> · {game.path}</span></span>
                        <button className="link-btn" onClick={() => removeGame(game.path)}>Remove</button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PlayerControlWindow() {
  useEffect(() => {
    document.body.classList.add("control-window");
    return () => document.body.classList.remove("control-window");
  }, []);

  const closePlayer = async () => {
    try {
      await invoke("close_player");
      await getCurrentWindow().hide();
    } catch (error) {
      console.error(error);
    }
  };

  return (
    <button className="player-close-btn" onClick={() => void closePlayer()} title="Close video" aria-label="Close video">
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" opacity="0.5" />
        <path d="M9 9l6 6M15 9l-6 6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    </button>
  );
}

function App() {
  return getCurrentWindow().label === "player-control" ? <PlayerControlWindow /> : <MainApp />;
}

export default App;