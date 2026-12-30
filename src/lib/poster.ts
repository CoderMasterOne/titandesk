import { convertFileSrc } from "@tauri-apps/api/core";

export const captureVideoPoster = (path: string) =>
  new Promise<string | null>((resolve) => {
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    video.crossOrigin = "anonymous";
    video.src = convertFileSrc(path);
    let settled = false;
    const finish = (result: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      resolve(result);
    };
    const timer = window.setTimeout(() => finish(null), 8000);
    const capture = () => {
      try {
        if (!video.videoWidth || !video.videoHeight) return finish(null);
        const width = 480;
        const height = Math.round((video.videoHeight / video.videoWidth) * width);
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return finish(null);
        ctx.drawImage(video, 0, 0, width, height);
        finish(canvas.toDataURL("image/jpeg", 0.72));
      } catch {
        finish(null);
      }
    };
    video.addEventListener(
      "loadeddata",
      () => {
        const target = Number.isFinite(video.duration) && video.duration > 0
          ? Math.min(video.duration * 0.15, 5)
          : 0;
        if (target > 0) video.currentTime = target;
        else capture();
      },
      { once: true },
    );
    video.addEventListener("seeked", capture, { once: true });
    video.addEventListener("error", () => finish(null), { once: true });
  });