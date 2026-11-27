import { useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { readDir } from "@tauri-apps/plugin-fs";
import { openPath } from "@tauri-apps/plugin-opener";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import xboxIcon from "./assets/xbox.png";
import youtubeIcon from "./assets/youtube.png";
import musicIcon from "./assets/music.png";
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

const STORAGE_KEY = "titandesk-config";
const VIDEO_EXTS = [".mp4", ".mkv", ".avi", ".mov", ".wmv", ".flv", ".webm", ".m4v", ".ts", ".rmvb", ".rm", ".3gp", ".mpeg", ".mpg"];
const MUSIC_EXTS = [".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg", ".wma", ".ape", ".aiff"];
const MAX_SCAN_DEPTH = 8;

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
    ? new Date(timestamp).toLocaleString("zh-CN", {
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
    const tokens = Array.from(oldName.matchAll(/[\u4e00-\u9fa5]{2,}|[A-Za-z]{3,}|\d{4}/g)).map((match) => match[0]);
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

const NextIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 5l10 7-10 7V5z" />
    <path d="M19 5v14" />
  </svg>
);

const ExeIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path d="M6 2h8l6 6v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" fill="#2f8fc0" />
    <path d="M14 2v6h6" fill="#8fd3f4" />
    <text x="12" y="17" textAnchor="middle" fontSize="7" fontWeight="bold" fill="#fff" fontFamily="sans-serif">EXE</text>
  </svg>
);

const GamepadIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6.5 8h11a4.5 4.5 0 0 1 4.5 4.5v3a3 3 0 0 1-5.2 2l-1.4-1.5H8.6L7.2 17.5A3 3 0 0 1 2 15.5v-3A4.5 4.5 0 0 1 6.5 8z" />
    <path d="M7.5 11.5v3M6 13h3" />
    <path d="M16 12h.01M18.5 14h.01" />
  </svg>
);

const RefreshIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M20 11a8 8 0 1 0-2.34 5.66" />
    <path d="M20 4v7h-7" />
  </svg>
);

function MainApp() {
  const [config, setConfig] = useState<AppConfig>(loadConfig);
  const [activeTab, setActiveTab] = useState("game");
  const [showSettings, setShowSettings] = useState(false);
  const [showSettingsButton, setShowSettingsButton] = useState(false);
  const [settingsNotice, setSettingsNotice] = useState("");
  const [newGameName, setNewGameName] = useState("");
  const [gameIcons, setGameIcons] = useState<Record<string, string>>({});

  // --- 音乐状态 ---
  const [currentSong, setCurrentSong] = useState("");
  const [musicPlaying, setMusicPlaying] = useState(false);
  const [playMode, setPlayMode] = useState<"none" | "queue" | "folder">("none");
  const [folderPlayList, setFolderPlayList] = useState<string[]>([]);
  const [folderPlayIndex, setFolderPlayIndex] = useState(0);
  const [playingMusicFolder, setPlayingMusicFolder] = useState<string | null>(null);
  const [expandedMusicFolders, setExpandedMusicFolders] = useState<string[]>([]);
  const audioRef = useRef<HTMLAudioElement>(null);

  const musicFolders = useMemo(() => {
    const groups = new Map<string, string[]>();
    config.musicFiles.forEach((songPath) => {
      const dir = getDirName(songPath);
      const group = groups.get(dir);
      if (group) group.push(songPath);
      else groups.set(dir, [songPath]);
    });
    return Array.from(groups, ([path, files]) => ({ path, name: getFileName(path), files })).sort((a, b) =>
      a.name.localeCompare(b.name),
    ) as MusicFolder[];
  }, [config.musicFiles]);

  // --- 视频状态 ---
  const [episodeFolder, setEpisodeFolder] = useState<VideoFolder | null>(null);
  const [playingVideo, setPlayingVideo] = useState<{ path: string; startedAt: number } | null>(null);
  const [videoPaused, setVideoPaused] = useState(false);
  const [playbackError, setPlaybackError] = useState("");

  const videoFolders = useMemo(() => {
    const groups = new Map<string, VideoItem[]>();
    config.videoItems.forEach((video) => {
      const dir = getDirName(video.path);
      const group = groups.get(dir);
      if (group) group.push(video);
      else groups.set(dir, [video]);
    });
    return Array.from(groups, ([path, files]) => ({ path, name: getFileName(path), files })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }, [config.videoItems]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  }, [config]);

  // 外部播放器关闭后写入播放进度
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
    if (!playbackError) return;
    const timer = window.setTimeout(() => setPlaybackError(""), 5000);
    return () => window.clearTimeout(timer);
  }, [playbackError]);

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

  // 鼠标移到右下角时才显示设置按钮
  useEffect(() => {
    const handleMouseMove = (event: MouseEvent) => {
      const cornerSize = 120;
      setShowSettingsButton(
        event.clientX > window.innerWidth - cornerSize && event.clientY > window.innerHeight - cornerSize,
      );
    };
    window.addEventListener("mousemove", handleMouseMove);
    return () => window.removeEventListener("mousemove", handleMouseMove);
  }, []);

  // 启动时根据已保存的目录重新扫描媒体文件
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const repairedDirs = await repairVideoDirs(config.videoDirs);
      const videoResults = await Promise.all(repairedDirs.map(scanVideoDir));
      const musicResults = await Promise.all(config.musicDirs.map(scanMusicDir));
      if (cancelled) return;

      const scannedVideos = videoResults.every((result) => result !== null)
        ? videoResults.flatMap((result) => result ?? [])
        : null;
      const scannedMusic = musicResults.every((result) => result !== null)
        ? musicResults.flatMap((result) => result ?? [])
        : null;
      const videoHistory = await syncVideoHistory(config.videoHistory, scannedVideos);

      setConfig((prev) => ({
        ...prev,
        videoDirs: repairedDirs,
        videoItems: scannedVideos ?? prev.videoItems,
        videoHistory,
        musicFiles: scannedMusic ?? prev.musicFiles,
      }));
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // ================= 设置逻辑 =================
  const openSettings = () => {
    setSettingsNotice("");
    setShowSettings(true);
  };

  const addVideoDir = async () => {
    try {
      const selected = await open({ directory: true, multiple: false, title: "请选择视频目录" });
      if (typeof selected !== "string") return;
      if (config.videoDirs.includes(selected)) {
        setSettingsNotice("该视频目录已经添加过了。");
        return;
      }
      const items = await scanVideoDir(selected);
      if (items === null) {
        setSettingsNotice("读取目录失败，请检查目录权限。");
        return;
      }
      setConfig((prev) => ({
        ...prev,
        videoDirs: [...prev.videoDirs, selected],
        videoItems: [...prev.videoItems, ...items],
      }));
      setSettingsNotice(
        items.length > 0
          ? `已添加视频目录，找到 ${items.length} 个视频。`
          : "已添加视频目录，但未找到支持的视频文件（含子目录）。",
      );
    } catch (error) {
      console.error(error);
      setSettingsNotice("添加视频目录失败，请查看控制台日志。");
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
      const selected = await open({ directory: true, multiple: false, title: "请选择音乐文件夹" });
      if (typeof selected !== "string") return;
      if (config.musicDirs.includes(selected)) {
        setSettingsNotice("该音乐文件夹已经添加过了。");
        return;
      }
      const files = await scanMusicDir(selected);
      if (files === null) {
        setSettingsNotice("读取目录失败，请检查目录权限。");
        return;
      }
      setConfig((prev) => ({
        ...prev,
        musicDirs: [...prev.musicDirs, selected],
        musicFiles: [...prev.musicFiles, ...files],
      }));
      setSettingsNotice(
        files.length > 0
          ? `已添加音乐文件夹，找到 ${files.length} 首音乐。`
          : "已添加音乐文件夹，但未找到支持的音乐文件（含子目录）。",
      );
    } catch (error) {
      console.error(error);
      setSettingsNotice("添加音乐文件夹失败，请查看控制台日志。");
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
        title: "请选择游戏启动程序",
        filters: [{ name: "可执行程序", extensions: ["exe", "bat", "cmd", "lnk"] }],
      });
      if (typeof selected !== "string") return;
      if (config.games.some((game) => game.path === selected)) {
        setSettingsNotice("该游戏快捷方式已经添加过了。");
        return;
      }
      const name = newGameName.trim() || getFileName(selected).replace(/\.[^.]+$/, "");
      setConfig((prev) => ({
        ...prev,
        games: [...prev.games, { name, path: selected }],
      }));
      setNewGameName("");
      setSettingsNotice(`已添加游戏快捷方式：${name}`);
    } catch (error) {
      console.error(error);
      setSettingsNotice("添加游戏快捷方式失败，请查看控制台日志。");
    }
  };

  const selectPotPlayer = async () => {
    try {
      const selected = await open({
        multiple: false,
        title: "请选择 PotPlayer 程序",
        filters: [{ name: "可执行程序", extensions: ["exe"] }],
      });
      if (typeof selected !== "string") return;
      setConfig((prev) => ({ ...prev, potPlayerPath: selected }));
      setSettingsNotice(`外部播放器已设置为：${getFileName(selected)}`);
    } catch (error) {
      console.error(error);
      setSettingsNotice("选择播放器失败，请查看控制台日志。");
    }
  };

  const refreshMedia = async () => {
    const repairedDirs = await repairVideoDirs(config.videoDirs);
    const [videoResults, musicResults] = await Promise.all([
      Promise.all(repairedDirs.map(scanVideoDir)),
      Promise.all(config.musicDirs.map(scanMusicDir)),
    ]);
    const scannedVideos = videoResults.every((result) => result !== null)
      ? videoResults.flatMap((result) => result ?? [])
      : null;
    const scannedMusic = musicResults.every((result) => result !== null)
      ? musicResults.flatMap((result) => result ?? [])
      : null;
    const videoHistory = await syncVideoHistory(config.videoHistory, scannedVideos);
    setConfig((prev) => ({
      ...prev,
      videoDirs: repairedDirs,
      videoItems: scannedVideos ?? prev.videoItems,
      videoHistory: scannedVideos ? videoHistory : prev.videoHistory,
      musicFiles: scannedMusic ?? prev.musicFiles,
    }));
    setSettingsNotice(
      `已重新扫描：视频 ${scannedVideos?.length ?? 0} 个，音乐 ${scannedMusic?.length ?? 0} 首。`,
    );
  };

  const removeGame = (path: string) => {
    setConfig((prev) => ({
      ...prev,
      games: prev.games.filter((game) => game.path !== path),
    }));
  };

  const launchGame = async (path: string) => {
    try {
      await invoke("launch_game", { path });
    } catch (error) {
      console.error(error);
      setPlaybackError(`启动游戏失败：${String(error)}`);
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

  // ================= 音乐逻辑 =================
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

  const playNext = (songPath: string) => {
    setConfig((prev) => ({
      ...prev,
      musicQueue: prev.musicQueue.includes(songPath) ? prev.musicQueue : [...prev.musicQueue, songPath],
    }));
  };

  const removeFromQueue = (songPath: string) => {
    setConfig((prev) => ({
      ...prev,
      musicQueue: prev.musicQueue.filter((path) => path !== songPath),
    }));
  };

  const playQueue = () => {
    const first = config.musicQueue[0];
    if (first) playSong(first, "queue");
  };

  const toggleQueue = () => {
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
    playQueue();
  };

  const playMusicFolder = (folder: MusicFolder, random: boolean) => {
    if (folder.files.length === 0) return;
    const list = random ? [...folder.files].sort(() => Math.random() - 0.5) : folder.files;
    setFolderPlayList(list);
    setFolderPlayIndex(0);
    setPlayingMusicFolder(folder.path);
    playSong(list[0], "folder");
  };

  const toggleMusicFolder = (path: string) => {
    setExpandedMusicFolders((prev) =>
      prev.includes(path) ? prev.filter((item) => item !== path) : [...prev, path],
    );
  };

  const handleSongEnd = () => {
    if (playMode === "queue") {
      const remaining = config.musicQueue.filter((path) => path !== currentSong);
      setConfig((prev) => ({ ...prev, musicQueue: remaining }));
      if (remaining.length > 0) playSong(remaining[0], "queue");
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

  // ================= 视频逻辑 =================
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
      if (String(error).includes("文件不存在")) {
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
      setPlaybackError(String(error));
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

  const openVideoFolder = (folder: VideoFolder) => {
    if (folder.files.length <= 1) {
      if (folder.files[0]) playVideo(folder.files[0].path);
      return;
    }
    setEpisodeFolder(folder);
  };

  const playVideoFolder = (folder: VideoFolder) => {
    if (folder.files[0]) playVideo(folder.files[0].path);
  };

  return (
    <div className="main-container">
      <audio ref={audioRef} onEnded={handleSongEnd} style={{ display: "none" }} />

      {playbackError && <div className="playback-error">{playbackError}</div>}

      {/* 左侧：游戏 */}
      <div className={`column ${activeTab === "game" ? "active" : ""}`} onClick={() => setActiveTab("game")}>
        <h2 className="column-title">
          <img className="column-logo" src={xboxIcon} alt="" />
          游戏
        </h2>
        <div className="sub-title">游戏列表</div>
        <ul className="list game-list">
          {config.games.length === 0 ? (
            <li style={{ color: "#666" }}>暂无游戏快捷方式，请在设置中添加</li>
          ) : (
            config.games.map((game) => (
              <li key={game.path} onClick={() => launchGame(game.path)}>
                <span className="game-name">
                  {gameIcons[game.path] ? (
                    <img className="game-app-icon" src={convertFileSrc(gameIcons[game.path])} alt="" />
                  ) : (
                    <ExeIcon />
                  )}
                  <span className="ellipsis">{game.name}</span>
                </span>
                <button
                  className="launch-btn"
                  title="启动游戏"
                  aria-label="启动游戏"
                  onClick={(event) => {
                    event.stopPropagation();
                    launchGame(game.path);
                  }}
                >
                  <GamepadIcon />
                </button>
              </li>
            ))
          )}
        </ul>
      </div>

      {/* 中间：视频 */}
      <div
        className={`column video-column ${activeTab === "video" ? "active" : ""}`}
        onClick={() => setActiveTab("video")}
      >
        <h2 className="column-title">
          <img className="column-logo" src={youtubeIcon} alt="" />
          视频
        </h2>
        <div className="video-panels">
          <section className="video-panel history-panel">
            <div className="music-panel-header">
              <div className="sub-title">播放历史</div>
              <button
                className="section-play-btn"
                title={playingVideo && !videoPaused ? "暂停" : "播放最近一条"}
                aria-label={playingVideo && !videoPaused ? "暂停" : "播放最近一条"}
                onClick={toggleVideoPlayback}
              >
                {playingVideo && !videoPaused ? <PauseIcon /> : <PlayIcon />}
              </button>
            </div>
            <ul className="list">
              {config.videoHistory.length === 0 ? (
                <li style={{ color: "#666" }}>暂无播放历史</li>
              ) : (
                config.videoHistory.map((entry) => (
                  <li key={entry.path} onClick={() => playVideo(entry.path)}>
                    <span className="ellipsis">
                      🎞️ {getFileName(entry.path)}
                      {(entry.position > 0 || entry.lastPlayedAt > 0) && (
                        <span className="history-meta">
                          {entry.position > 0 ? ` 进度 ${formatPosition(entry.position)}` : ""}
                          {entry.lastPlayedAt > 0 ? ` · ${formatPlayedAt(entry.lastPlayedAt)}` : ""}
                        </span>
                      )}
                    </span>
                  </li>
                ))
              )}
            </ul>
          </section>

          <section className="video-panel folder-panel">
            <div className="music-panel-header">
              <div className="sub-title">视频文件夹</div>
              <button
                className="section-play-btn"
                title="刷新视频目录"
                aria-label="刷新视频目录"
                onClick={refreshMedia}
              >
                <RefreshIcon />
              </button>
            </div>
            <ul className="list">
              {videoFolders.length === 0 ? (
                <li style={{ color: "#666" }}>暂无视频，请在设置中添加视频目录</li>
              ) : (
                videoFolders.map((folder) => (
                  <li key={folder.path} onClick={() => openVideoFolder(folder)}>
                    <span className="ellipsis">📂 {folder.name}</span>
                    <span className="folder-actions">
                      <span className="folder-count">
                        {folder.files.length > 1 ? `${folder.files.length} 集` : "电影"}
                      </span>
                      <button
                        className="play-folder-btn"
                        title="播放"
                        aria-label="播放"
                        onClick={(event) => {
                          event.stopPropagation();
                          playVideoFolder(folder);
                        }}
                      >
                        <PlayIcon />
                      </button>
                    </span>
                  </li>
                ))
              )}
            </ul>
          </section>
        </div>
      </div>

      {/* 右侧：音乐 */}
      <div
        className={`column music-column ${activeTab === "music" ? "active" : ""}`}
        onClick={() => setActiveTab("music")}
      >
        <h2 className="column-title">
          <img className="column-logo music-logo" src={musicIcon} alt="" />
          音乐
        </h2>
        <div className="music-panels">
          <section className="music-panel favorites-panel">
            <div className="music-panel-header">
              <div className="sub-title">收藏列表</div>
              <button
                className="section-play-btn"
                title={playMode === "queue" && musicPlaying ? "暂停" : "播放收藏列表"}
                aria-label={playMode === "queue" && musicPlaying ? "暂停" : "播放收藏列表"}
                onClick={toggleQueue}
              >
                {playMode === "queue" && musicPlaying ? <PauseIcon /> : <PlayIcon />}
              </button>
            </div>
            {currentSong && <div className="now-playing">正在播放: {getFileName(currentSong)}</div>}
            <ul className="list">
              {config.musicQueue.length === 0 ? (
                <li style={{ color: "#666" }}>暂无收藏，点击下方歌曲的“下一曲”添加</li>
              ) : (
                config.musicQueue.map((path) => (
                  <li key={path}>
                    <span className="ellipsis">🎵 {getFileName(path)}</span>
                    <button className="settings-remove-btn" onClick={() => removeFromQueue(path)}>移除</button>
                  </li>
                ))
              )}
            </ul>
          </section>

          <section className="music-panel music-folder-panel">
            <div className="sub-title">音乐文件夹</div>
            <div className="music-folder-scroll">
              {musicFolders.length === 0 ? (
                <div className="settings-empty">暂无音乐，请在设置中添加音乐文件夹</div>
              ) : (
                musicFolders.map((folder) => (
                  <div className="music-folder-group" key={folder.path}>
                    <div className="music-folder-header" onClick={() => toggleMusicFolder(folder.path)}>
                      <span className="music-folder-title">
                        <span className="folder-chevron">
                          {expandedMusicFolders.includes(folder.path) ? "▾" : "▸"}
                        </span>
                        📁 {folder.name}
                      </span>
                      <span className="music-folder-meta">
                        <span className="folder-count">{folder.files.length} 首</span>
                        {playingMusicFolder === folder.path && playMode === "folder" && musicPlaying && (
                          <span className="playing-note" title="正在播放">♪</span>
                        )}
                        <button
                          className="shuffle-btn"
                          title="随机播放"
                          aria-label="随机播放"
                          onClick={(event) => {
                            event.stopPropagation();
                            playMusicFolder(folder, true);
                          }}
                        >
                          <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
                            <path d="M10.59 9.17 5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z" />
                          </svg>
                        </button>
                      </span>
                    </div>
                    {expandedMusicFolders.includes(folder.path) && (
                      <ul className="list">
                        {folder.files.map((path) => (
                          <li key={path}>
                            <span className="ellipsis">{getFileName(path)}</span>
                            <div className="actions">
                              <button title="播放" aria-label="播放" onClick={() => playSong(path)}>
                                <PlayIcon />
                              </button>
                              <button title="下一曲" aria-label="下一曲" onClick={() => playNext(path)}>
                                <NextIcon />
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </div>

      <button
        className={`settings-fab ${showSettingsButton ? "visible" : ""}`}
        onClick={openSettings}
        title="设置"
        aria-label="设置"
      >
        <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">
          <path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.61l-1.92-3.32a.5.5 0 0 0-.59-.22l-2.39.96a7.6 7.6 0 0 0-1.62-.94L14.4 2.81a.5.5 0 0 0-.48-.41h-3.84a.5.5 0 0 0-.47.41L9.25 5.35c-.59.24-1.13.56-1.62.94L5.24 5.33a.5.5 0 0 0-.59.22L2.73 8.87a.5.5 0 0 0 .12.61l2.03 1.58c-.04.3-.06.62-.06.94s.02.64.06.94l-2.03 1.58a.5.5 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .43-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.5.5 0 0 0-.12-.61l-2.03-1.58zM12 15.6a3.6 3.6 0 1 1 0-7.2 3.6 3.6 0 0 1 0 7.2z" />
        </svg>
      </button>

      {episodeFolder && (
        <div className="episode-overlay" onClick={() => setEpisodeFolder(null)}>
          <div className="episode-dialog" onClick={(event) => event.stopPropagation()}>
            <div className="episode-header">
              <h3>{episodeFolder.name}</h3>
              <button onClick={() => setEpisodeFolder(null)}>关闭</button>
            </div>
            <div className="episode-grid">
              {episodeFolder.files.map((video, index) => (
                <button key={video.path} title={video.name} onClick={() => playVideo(video.path)}>
                  {index + 1}
                </button>
              ))}
            </div>
            <p className="episode-tip">共 {episodeFolder.files.length} 集</p>
          </div>
        </div>
      )}

      {showSettings && (
        <div className="settings-overlay">
          <div className="settings-header">
            <button className="settings-back" onClick={() => setShowSettings(false)}>← 返回</button>
            <h2>设置</h2>
            <button className="settings-back" onClick={refreshMedia}>刷新媒体</button>
          </div>
          {settingsNotice && <div className="settings-notice">{settingsNotice}</div>}

          <div className="settings-content">
            <section className="settings-section">
              <div className="settings-section-title">
                <h3>▶️ 外部播放器</h3>
              </div>
              <p className="settings-tip">视频会交给 PotPlayer 或系统默认播放器打开，解决 MKV / AVI 等格式白屏的问题。</p>
              <div className="game-form">
                <input
                  value={config.potPlayerPath}
                  onChange={(event) => setConfig((prev) => ({ ...prev, potPlayerPath: event.target.value }))}
                  placeholder="PotPlayer 路径（留空则使用系统默认）"
                  aria-label="PotPlayer 路径"
                />
                <button className="settings-add-btn" onClick={selectPotPlayer}>选择程序</button>
                {config.potPlayerPath && (
                  <button
                    className="settings-remove-btn"
                    onClick={() => setConfig((prev) => ({ ...prev, potPlayerPath: "" }))}
                  >
                    清除
                  </button>
                )}
              </div>
            </section>

            <section className="settings-section">
              <div className="settings-section-title">
                <h3>🎬 视频目录</h3>
                <button className="settings-add-btn" onClick={addVideoDir}>＋ 添加视频目录</button>
              </div>
              <p className="settings-tip">添加后，目录及子目录中的视频文件会自动出现在视频栏。</p>
              {config.videoDirs.length === 0 ? (
                <div className="settings-empty">未添加视频目录</div>
              ) : (
                <ul className="settings-list">
                  {config.videoDirs.map((dir) => (
                    <li key={dir}>
                      <span className="ellipsis">{dir}</span>
                      <button className="settings-remove-btn" onClick={() => removeVideoDir(dir)}>移除</button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="settings-section">
              <div className="settings-section-title">
                <h3>🎵 音乐文件夹目录</h3>
                <button className="settings-add-btn" onClick={addMusicDir}>＋ 添加音乐文件夹</button>
              </div>
              <p className="settings-tip">添加后，目录及子目录中的音频文件会自动出现在音乐栏。</p>
              {config.musicDirs.length === 0 ? (
                <div className="settings-empty">未添加音乐文件夹</div>
              ) : (
                <ul className="settings-list">
                  {config.musicDirs.map((dir) => (
                    <li key={dir}>
                      <span className="ellipsis">{dir}</span>
                      <button className="settings-remove-btn" onClick={() => removeMusicDir(dir)}>移除</button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="settings-section">
              <div className="settings-section-title">
                <h3>🎮 游戏启动快捷方式</h3>
              </div>
              <p className="settings-tip">选择 exe / bat / cmd / lnk 文件，添加一个点击即可启动的游戏快捷方式。</p>
              <div className="game-form">
                <input
                  value={newGameName}
                  onChange={(event) => setNewGameName(event.target.value)}
                  placeholder="快捷方式名称（留空则使用文件名）"
                  aria-label="快捷方式名称"
                />
                <button className="settings-add-btn primary" onClick={selectGameFile}>选择程序并添加</button>
              </div>
              {config.games.length === 0 ? (
                <div className="settings-empty">未添加游戏快捷方式</div>
              ) : (
                <ul className="settings-list">
                  {config.games.map((game) => (
                    <li key={game.path}>
                      <span className="ellipsis">
                        <strong>{game.name}</strong>
                        <span className="settings-path"> · {game.path}</span>
                      </span>
                      <button className="settings-remove-btn" onClick={() => removeGame(game.path)}>移除</button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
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
    <button className="player-close-btn" onClick={closePlayer}>
      关闭视频
    </button>
  );
}

function App() {
  return getCurrentWindow().label === "player-control" ? <PlayerControlWindow /> : <MainApp />;
}

export default App;
