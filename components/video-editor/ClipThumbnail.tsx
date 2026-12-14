"use client";
import { memo, useEffect, useRef, useState } from "react";

const cache = new Map<string, string>();
let tasks = Promise.resolve();
function snapshot(src: string, time: number, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.muted = true; video.preload = "metadata"; video.crossOrigin = "anonymous";
    let done = false;
    const finish = (url?: string) => {
      if (done) return; done = true; clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      video.onloadedmetadata = video.onloadeddata = video.onseeked = video.onerror = null;
      video.removeAttribute("src"); video.load();
      if (url) resolve(url); else reject(new Error("Miniature indisponible"));
    };
    const cancel = () => finish();
    const timer = window.setTimeout(cancel, 8000);
    signal.addEventListener("abort", cancel, { once: true });
    const draw = () => {
      if (video.readyState < 2) return;
      try {
        const canvas = document.createElement("canvas"); canvas.width = 240; canvas.height = 135;
        canvas.getContext("2d")!.drawImage(video, 0, 0, 240, 135);
        finish(canvas.toDataURL("image/jpeg", .65));
      } catch { finish(); }
    };
    video.onloadedmetadata = () => { video.currentTime = Math.min(Math.max(0, time), Math.max(0, video.duration - .05)); };
    video.onseeked = draw;
    video.onloadeddata = () => { if (time === 0) draw(); };
    video.onerror = () => finish(); video.src = src;
  });
}

/** Lazy, serialized frame extraction avoids decoding hundreds of sources together. */
const ClipThumbnail = memo(function ClipThumbnail({ src, time, paused = false }: { src?: string | null; time: number; paused?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [frame, setFrame] = useState<{ key: string; url: string }>();
  const key = src ? `${src}:${time.toFixed(1)}` : "";
  const url = frame?.key === key ? frame?.url : undefined;
  useEffect(() => {
    if (!src || !ref.current || paused) return;
    const controller = new AbortController();
    const cached = cache.get(key);
    if (cached) { setFrame({ key, url: cached }); return; }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      tasks = tasks.then(async () => {
        if (controller.signal.aborted) return;
        try {
          const frame = cache.get(key) || await snapshot(src, time, controller.signal);
          if (cache.size > 300) cache.delete(cache.keys().next().value!);
          cache.set(key, frame);
          if (!controller.signal.aborted) setFrame({ key, url: frame });
        } catch { /* The unavailable-video placeholder stays visible. */ }
      });
    });
    observer.observe(ref.current);
    return () => { controller.abort(); observer.disconnect(); };
  }, [src, time, key, paused]);
  return <span ref={ref} style={{ width: "100%", height: "100%", display: "grid", placeItems: "center" }}>
    {url ? <img src={url} alt="Miniature du clip source" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <span style={{ fontSize: 11 }}>{src ? "▶" : "Vidéo indisponible"}</span>}
  </span>;
});

export default ClipThumbnail;
