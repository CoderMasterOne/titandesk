import { exists, readDir } from "@tauri-apps/plugin-fs";
import type { VideoHistoryItem, VideoItem } from "../types";

const VIDEO_EXTS = [".mp4", ".mkv", ".avi", ".mov", ".wmv", ".flv", ".webm", ".m4v", ".ts", ".rmvb", ".rm", ".3gp", ".mpeg", ".mpg"];
const MUSIC_EXTS = [".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg", ".wma", ".ape", ".aiff"];
const MAX_SCAN_DEPTH = 8;

export const getFileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
export const getDirName = (path: string) => path.replace(/[\\/][^\\/]*$/, "");
export const getExt = (path: string) => path.match(/\.([^.\\/]+)$/)?.[1].toUpperCase() ?? "";

const normalizePath = (path: string) => path.replace(/\\/g, "/");

const isUnderDir = (path: string, dir: string) => {
  const target = normalizePath(path);
  const root = normalizePath(dir).replace(/\/+$/, "");
  return target === root || target.startsWith(`${root}/`);
};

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

export const scanVideoDir = async (dir: string): Promise<VideoItem[] | null> => {
  const files = await collectFiles(dir, VIDEO_EXTS);
  if (files === null) return null;
  return files.map((path) => ({ name: getFileName(path), path }));
};

export const scanMusicDir = async (dir: string): Promise<string[] | null> => collectFiles(dir, MUSIC_EXTS);

export const findRenamedVideo = async (oldPath: string): Promise<VideoItem | null> => {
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
  if (tail.length < 2) return null;
  return files.find((file) => file.name.replace(/\.[^.]+$/, "").includes(tail)) ?? null;
};

const syncVideoHistory = async (
  history: VideoHistoryItem[],
  scannedVideos: VideoItem[],
): Promise<VideoHistoryItem[]> => {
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

type DirStatus = "present" | "missing" | "unknown";

const getParentDir = (path: string) => {
  const parent = getDirName(path);
  if (!parent || parent === path) return parent;
  return /^[A-Za-z]:$/.test(parent) ? `${parent}\\` : parent;
};

const probeDir = async (dir: string): Promise<DirStatus> => {
  try {
    if (await exists(dir)) return "present";
  } catch {
    // fall back to the parent listing below
  }
  const parent = getParentDir(dir);
  if (!parent || parent === dir) return "missing";
  try {
    const entries = await readDir(parent);
    const name = getFileName(dir);
    return entries.some((entry) => entry.name === name) ? "present" : "missing";
  } catch {
    return "unknown";
  }
};

const findRenamedDir = async (dir: string, taken: Set<string>): Promise<string | null> => {
  const parent = getParentDir(dir);
  if (!parent || parent === dir) return null;
  const oldName = getFileName(dir);
  const tokens = Array.from(oldName.matchAll(/[\p{Script=Han}]{2,}|[A-Za-z]{3,}|\d{4}/gu)).map((match) => match[0]);
  if (tokens.length === 0) return null;
  try {
    const entries = await readDir(parent);
    const base = parent.replace(/[\\/]+$/, "");
    let best: { path: string; score: number } | null = null;
    for (const entry of entries) {
      if (!entry.isDirectory) continue;
      const candidate = `${base}/${entry.name}`;
      if (candidate === dir || taken.has(candidate)) continue;
      const score = tokens.filter((token) => entry.name.includes(token)).length;
      if (score > 0 && (best === null || score > best.score)) best = { path: candidate, score };
    }
    return best?.path ?? null;
  } catch {
    return null;
  }
};

type ResolvedDir = {
  source: string;
  path: string | null;
};

const resolveDirs = async (dirs: string[]): Promise<ResolvedDir[]> => {
  const taken = new Set(dirs);
  const resolved: ResolvedDir[] = [];
  for (const dir of dirs) {
    const status = await probeDir(dir);
    if (status === "present" || status === "unknown") {
      resolved.push({ source: dir, path: dir });
      continue;
    }
    const renamed = await findRenamedDir(dir, taken);
    if (renamed) taken.add(renamed);
    resolved.push({ source: dir, path: renamed });
  }
  return resolved;
};

const scanVideoDirs = async (resolved: ResolvedDir[], previous: VideoItem[]) => {
  const results = await Promise.all(
    resolved.map(async (item) => ({
      item,
      files: item.path ? await scanVideoDir(item.path) : null,
    })),
  );
  const dirs: string[] = [];
  const videos: VideoItem[] = [];
  for (const { item, files } of results) {
    if (!item.path) continue;
    dirs.push(item.path);
    if (files) {
      videos.push(...files);
    } else {
      videos.push(
        ...previous.filter(
          (video) => isUnderDir(video.path, item.source) || isUnderDir(video.path, item.path as string),
        ),
      );
    }
  }
  return { dirs, videos };
};

const scanMusicDirs = async (resolved: ResolvedDir[], previous: string[]) => {
  const results = await Promise.all(
    resolved.map(async (item) => ({
      item,
      files: item.path ? await scanMusicDir(item.path) : null,
    })),
  );
  const dirs: string[] = [];
  const tracks: string[] = [];
  for (const { item, files } of results) {
    if (!item.path) continue;
    dirs.push(item.path);
    if (files) {
      tracks.push(...files);
    } else {
      tracks.push(...previous.filter((path) => isUnderDir(path, item.source) || isUnderDir(path, item.path as string)));
    }
  }
  return { dirs, tracks };
};

type MediaLibraryInput = {
  videoDirs: string[];
  musicDirs: string[];
  history: VideoHistoryItem[];
  videoItems?: VideoItem[];
  musicFiles?: string[];
};

export const loadMediaLibrary = async ({
  videoDirs,
  musicDirs,
  history,
  videoItems = [],
  musicFiles = [],
}: MediaLibraryInput) => {
  const resolvedVideos = await resolveDirs(videoDirs);
  const resolvedMusic = await resolveDirs(musicDirs);
  const { dirs: repairedDirs, videos } = await scanVideoDirs(resolvedVideos, videoItems);
  const { dirs: repairedMusicDirs, tracks: music } = await scanMusicDirs(resolvedMusic, musicFiles);
  const videoHistory = await syncVideoHistory(history, videos);
  return { repairedDirs, repairedMusicDirs, videos, music, videoHistory };
};