import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { openPath } from "@tauri-apps/plugin-opener";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import xboxIcon from "./assets/xbox.png";
import youtubeIcon from "./assets/youtube.png";
import {
  CloseIcon,
  FavoritesIcon,
  FilmIcon,
  FolderOutlineIcon,
  IconShineDefs,
  ListIcon,
  MusicAppIcon,
  MusicListIcon,
  NextIcon,
  NoteIcon,
  PauseIcon,
  PlayCircleIcon,
  PlayIcon,
  PlaylistIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  ShuffleIcon,
  StarIcon,
} from "./components/Icons";
import { MarqueeText } from "./components/MarqueeText";
import { useKeyboardNavigation } from "./hooks/useKeyboardNavigation";
import { FAVORITES_ID, REMOTE_PORT, STORAGE_KEY, loadConfig } from "./lib/config";
import { RECENT_THRESHOLD_MS, formatPlayedAt, getCardTheme, getLetterAvatar, padNumber } from "./lib/format";
import { findRenamedVideo, getDirName, getExt, getFileName, loadMediaLibrary, scanMusicDir, scanVideoDir } from "./lib/media";
import { captureVideoPoster } from "./lib/poster";
import { SECTION_ANGLE } from "./types";
import type { AppConfig, ConfirmDialog, GameShortcut, MusicFolder, Section, VideoFolder, VideoItem } from "./types";
import "./App.css";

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
  const [videoPosters, setVideoPosters] = useState<Record<string, string>>({});
  const posterAttemptedRef = useRef<Set<string>>(new Set());
  const [notice, setNotice] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [newGameName, setNewGameName] = useState("");
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialog | null>(null);
  const [episodeFolder, setEpisodeFolder] = useState<VideoFolder | null>(null);
  const [musicFolderDialog, setMusicFolderDialog] = useState<MusicFolder | null>(null);
  const [musicSearch, setMusicSearch] = useState("");
  const [showMusicSearch, setShowMusicSearch] = useState(false);
  const [playingVideo, setPlayingVideo] = useState<{ path: string } | null>(null);
  const [pressingPath, setPressingPath] = useState<string | null>(null);
  const [launchingPath, setLaunchingPath] = useState<string | null>(null);
  const pressTimerRef = useRef<number | null>(null);
  const launchTimerRef = useRef<number | null>(null);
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

  const triggerPress = useCallback((path: string) => {
    if (pressTimerRef.current !== null) window.clearTimeout(pressTimerRef.current);
    setPressingPath(path);
    pressTimerRef.current = window.setTimeout(() => setPressingPath(null), 180);
  }, []);

  const scheduleLaunchClear = useCallback(() => {
    if (launchTimerRef.current !== null) window.clearTimeout(launchTimerRef.current);
    launchTimerRef.current = window.setTimeout(() => setLaunchingPath(null), 520);
  }, []);

  const markGameOpened = useCallback((path: string) => {
    setConfig((prev) => ({
      ...prev,
      gameLastOpened: { ...prev.gameLastOpened, [path]: Date.now() },
    }));
  }, []);

  const markMusicFolderOpened = useCallback((path: string) => {
    if (!path || path === FAVORITES_ID) return;
    setConfig((prev) => ({
      ...prev,
      musicLastOpened: { ...prev.musicLastOpened, [path]: Date.now() },
    }));
  }, []);

  const orderedGames = useMemo(
    () =>
      config.games
        .map((game, index) => ({ game, index }))
        .sort((a, b) => {
          const openedDiff = (config.gameLastOpened[b.game.path] ?? 0) - (config.gameLastOpened[a.game.path] ?? 0);
          return openedDiff !== 0 ? openedDiff : a.index - b.index;
        })
        .map(({ game }) => game),
    [config.games, config.gameLastOpened],
  );

  const selectedGame = useMemo(
    () => orderedGames.find((game) => game.path === selectedGamePath) ?? orderedGames[0] ?? null,
    [orderedGames, selectedGamePath],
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
      (config.musicLastOpened[b.path] ?? 0) - (config.musicLastOpened[a.path] ?? 0)
      || a.name.localeCompare(b.name, "en"),
    ) as MusicFolder[];
  }, [config.musicFiles, config.musicLastOpened]);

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

  useEffect(() => () => {
    if (pressTimerRef.current !== null) window.clearTimeout(pressTimerRef.current);
    if (launchTimerRef.current !== null) window.clearTimeout(launchTimerRef.current);
  }, []);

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
    const paths = config.games.map((game) => game.path);
    void invoke<Record<string, string>>("get_game_icons", { paths })
      .then((icons) => {
        if (!cancelled) setGameIcons(icons);
      })
      .catch(console.error);
    return () => {
      cancelled = true;
    };
  }, [config.games]);

  useEffect(() => {
    const targets = new Set<string>();
    config.videoHistory.forEach((entry) => targets.add(entry.path));
    videoFolders.forEach((folder) => {
      if (folder.files[0]) targets.add(folder.files[0].path);
    });
    const pending = Array.from(targets).filter((path) => !posterAttemptedRef.current.has(path));
    if (pending.length === 0) return;
    pending.forEach((path) => posterAttemptedRef.current.add(path));
    let cancelled = false;
    (async () => {
      for (const path of pending) {
        const poster = await captureVideoPoster(path);
        if (cancelled) return;
        if (poster) setVideoPosters((prev) => ({ ...prev, [path]: poster }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [config.videoHistory, videoFolders]);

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
      const { repairedDirs, repairedMusicDirs, videos, music, videoHistory } = await loadMediaLibrary({
        videoDirs: config.videoDirs,
        musicDirs: config.musicDirs,
        history: config.videoHistory,
        videoItems: config.videoItems,
        musicFiles: config.musicFiles,
      });
      if (cancelled) return;

      setConfig((prev) => ({
        ...prev,
        videoDirs: repairedDirs,
        musicDirs: repairedMusicDirs,
        videoItems: videos,
        videoHistory,
        musicFiles: music,
      }));
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    activeSectionRef.current = activeSection;
  }, [activeSection]);

  useKeyboardNavigation({
    activeSectionRef,
    setActiveSection,
    setNavDir,
    setShowSettingsButton,
    triggerPress,
  });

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
      musicLastOpened: Object.fromEntries(
        Object.entries(prev.musicLastOpened).filter(
          ([path]) => path !== dir && !path.startsWith(`${dir}/`),
        ),
      ),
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
    const { repairedDirs, repairedMusicDirs, videos, music, videoHistory } = await loadMediaLibrary({
      videoDirs: config.videoDirs,
      musicDirs: config.musicDirs,
      history: config.videoHistory,
      videoItems: config.videoItems,
      musicFiles: config.musicFiles,
    });
    setConfig((prev) => ({
      ...prev,
      videoDirs: repairedDirs,
      musicDirs: repairedMusicDirs,
      videoItems: videos,
      videoHistory,
      musicFiles: music,
    }));
    setNotice(`Library refreshed: ${videos.length} videos, ${music.length} tracks.`);
  };

  const removeGame = (path: string) => {
    setConfig((prev) => {
      const gameLastOpened = { ...prev.gameLastOpened };
      delete gameLastOpened[path];
      return {
        ...prev,
        games: prev.games.filter((game) => game.path !== path),
        gameLastOpened,
      };
    });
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
    setLaunchingPath(path);
    try {
      await invoke("launch_game", { path });
      markGameOpened(path);
      setNotice("Launching…");
    } catch (error) {
      console.error(error);
      setNotice(`Failed to launch: ${String(error)}`);
    } finally {
      scheduleLaunchClear();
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
    markMusicFolderOpened(getDirName(songPath));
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
    markMusicFolderOpened(folder.path);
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

  const recordVideoHistory = (path: string) => {
    setConfig((prev) => ({
      ...prev,
      videoHistory: [
        { path, lastPlayedAt: Date.now() },
        ...prev.videoHistory.filter((item) => item.path !== path),
      ].slice(0, 3),
    }));
  };

  const playVideo = async (videoPath: string) => {
    pauseMusic();
    setEpisodeFolder(null);
    setVideoPaused(false);
    setLaunchingPath(videoPath);
    try {
      if (config.potPlayerPath) {
        await invoke("open_with_player", { path: videoPath, player: config.potPlayerPath });
        recordVideoHistory(videoPath);
        setPlayingVideo({ path: videoPath });
        await invoke("show_player_control");
      } else {
        await openPath(videoPath);
        recordVideoHistory(videoPath);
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
    } finally {
      scheduleLaunchClear();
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

  const cardStateClass = (path: string) => {
    if (launchingPath === path) return "is-launching";
    if (pressingPath === path) return "is-pressing";
    return "";
  };

  const musicKeyword = musicSearch.trim().toLowerCase();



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
          {orderedGames.map((game) => {
            const avatar = getLetterAvatar(game.name);
            const icon = gameIcons[game.path];
            return (
              <button
                key={game.path}
                data-game-path={game.path}
                data-press-path={game.path}
                className={`game-card ${cardStateClass(game.path)}`}
                data-enter-handler="true"
                title={game.path}
                onClick={() => {
                  setSelectedGamePath(game.path);
                  requestLaunchGame(game);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  event.stopPropagation();
                  requestLaunchGame(game);
                }}
              >
                <span className={`card-cover cover-theme-${getCardTheme(game.path)}`}>
                  {icon ? (
                    <img className="cover-icon" src={convertFileSrc(icon)} alt="" />
                  ) : (
                    <span className="cover-letter">{avatar}</span>
                  )}
                </span>
                <span className="card-body">
                  <span className="card-title">{game.name}</span>
                </span>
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
            const fileName = getFileName(entry.path);
            const isPlaying = playingVideo?.path === entry.path;
            const isRecent = entry.lastPlayedAt > 0 && Date.now() - entry.lastPlayedAt < RECENT_THRESHOLD_MS;
            return (
              <button
                className={`media-card ${cardStateClass(entry.path)}`}
                data-press-path={entry.path}
                key={entry.path}
                onClick={() => requestPlayVideo(entry.path)}
              >
                <span className={`card-cover ${videoPosters[entry.path] ? "cover-poster" : `cover-theme-${getCardTheme(entry.path)}`}`}>
                  {videoPosters[entry.path] ? (
                    <img className="cover-poster-img" src={videoPosters[entry.path]} alt="" />
                  ) : (
                    <span className="cover-letter">{getLetterAvatar(fileName)}</span>
                  )}
                  <span className="video-icon-slot"><PlayCircleIcon /></span>
                </span>
                <span className="card-body">
                  <MarqueeText className="card-title" text={fileName} />
                  <span className="card-tags">
                    {isPlaying ? (
                      <span className="card-tag is-live">运行中</span>
                    ) : entry.lastPlayedAt > 0 ? (
                      <>
                        {isRecent && <span className="card-tag">最近</span>}
                        <span className="card-tag">{formatPlayedAt(entry.lastPlayedAt)}</span>
                      </>
                    ) : (
                      <span className="card-tag">新片</span>
                    )}
                  </span>
                </span>
              </button>
            );
          })}
          {videoFolders.map((folder) => {
            const isSeries = folder.files.length > 1;
            return (
              <div className="media-card-wrap" key={folder.path}>
                <button
                  className={`media-card ${cardStateClass(folder.path)}`}
                  data-press-path={folder.path}
                  onClick={() => openVideoFolder(folder)}
                >
                  <span className={`card-cover ${videoPosters[folder.files[0]?.path ?? ""] ? "cover-poster" : `cover-theme-${getCardTheme(folder.path)}`}`}>
                    {videoPosters[folder.files[0]?.path ?? ""] ? (
                      <img className="cover-poster-img" src={videoPosters[folder.files[0]?.path ?? ""]} alt="" />
                    ) : (
                      <span className="cover-letter">{getLetterAvatar(folder.name)}</span>
                    )}
                    <span className="video-icon-slot">{isSeries ? <FolderOutlineIcon /> : <FilmIcon />}</span>
                  </span>
                  <span className="card-body">
                    <MarqueeText className="card-title" text={folder.name} />
                    <span className="card-tags">
                      <span className="card-tag">
                        {isSeries ? `${folder.files.length} 集` : getExt(folder.files[0]?.path ?? "") || "电影"}
                      </span>
                    </span>
                  </span>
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
            );
          })}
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
          <div className="music-search-row">
            <button
              className="icon-btn"
              title="Search tracks"
              aria-label="Search tracks"
              onClick={() => setShowMusicSearch((prev) => !prev)}
            >
              <SearchIcon />
            </button>
          </div>
          {config.musicQueue.length > 0 && (
            <div
              className={`media-card-wrap ${keyboardCard === FAVORITES_ID ? "keyboard-open" : ""}`}
              onMouseLeave={() => setKeyboardCard(null)}
            >
              <button
                className={`media-card ${cardStateClass(FAVORITES_ID)}`}
                data-press-path={FAVORITES_ID}
                data-enter-handler="true"
                onClick={toggleFavoritesPlayback}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  event.stopPropagation();
                  setKeyboardCard(keyboardCard === FAVORITES_ID ? null : FAVORITES_ID);
                }}
              >
                <span className="card-cover cover-favorites">
                  <span className="cover-icon"><FavoritesIcon /></span>
                </span>
                <span className="card-body">
                  <span className="card-title">My Favorites</span>
                  <span className="card-tags">
                    <span className="card-tag">{config.musicQueue.length} 首</span>
                    {musicPlaying && currentSong !== "" && config.musicQueue.includes(currentSong) && playMode !== "folder" && (
                      <span className="card-tag is-live">播放中</span>
                    )}
                  </span>
                </span>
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
              if (!musicKeyword) return true;
              return folder.name.toLowerCase().includes(musicKeyword)
                || folder.files.some((file) => getFileName(file).toLowerCase().includes(musicKeyword));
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
                    className={`media-card ${cardStateClass(folder.path)}`}
                    data-press-path={folder.path}
                    data-enter-handler="true"
                    onClick={() => {
                      markMusicFolderOpened(folder.path);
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
                    <span className="card-cover cover-music">
                      <span className="cover-icon"><MusicListIcon /></span>
                    </span>
                    <span className="card-body">
                      <MarqueeText className="card-title" text={folder.name} />
                      <span className="card-tags">
                        <span className="card-tag">{folder.files.length} 首</span>
                        {playingMusicFolder === folder.path && playMode === "folder" && musicPlaying && (
                          <span className="card-tag is-live">播放中</span>
                        )}
                      </span>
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
                      markMusicFolderOpened(folder.path);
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