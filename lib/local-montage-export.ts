import { tacticalDrawingPath } from "./montage/drawing-path";
import { transitionProgress, type MontageTransition } from "./montage/transition";

export type ExportAnnotation = {
  id?: string;
  kind: "arrow" | "line" | "circle" | "zone" | "freehand" | "text" | "tracker" | "curve" | "pass" | "dribble" | "halo" | "player" | "defender" | "ball" | "cone" | "screen";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
  text?: string;
  start?: number;
  end?: number;
  fillOpacity?: number;
  points?: Array<{ x: number; y: number }>;
};

export type LocalExportSource = {
  id?: string;
  type?: "clip" | "freeze" | "card";
  card?: LocalExportOverlay;
  url: string;
  start: number;
  end: number;
  timelineStart?: number;
  duration?: number;
  playbackRate?: number;
  repeatCount?: number;
  freezeTime?: number | null;
  annotations?: ExportAnnotation[];
  transition?: MontageTransition;
  transitionDuration?: number;
  volume?: number;
};

export type LocalExportOverlay = {
  id?: string;
  type: "title" | "text" | "image";
  timelineStart: number;
  duration: number;
  text?: string;
  imageUrl?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  opacity?: number;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: number;
  textAlign?: "left" | "center" | "right";
  background?: string;
  hidden?: boolean;
  color?: string;
};

export type LocalExportAudio = {
  url: string; start: number; duration: number; volume: number;
  fadeIn?: number; fadeOut?: number; voice?: boolean;
};

export type LocalExportResult = {
  blob: Blob;
  file: File;
  mimeType: string;
  extension: "mp4" | "webm";
};

const bestMimeType = () => {
  const candidates = [
    "video/mp4;codecs=h264,aac",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || "video/webm";
};

const waitFor = (target: EventTarget, event: string) =>
  new Promise<void>((resolve, reject) => {
    const ok = () => { cleanup(); resolve(); };
    const bad = () => { cleanup(); reject(new Error(`Erreur média pendant ${event}.`)); };
    const timeout = setTimeout(bad, 10000);
    const cleanup = () => {
      clearTimeout(timeout);
      target.removeEventListener(event, ok);
      target.removeEventListener("error", bad);
    };
    target.addEventListener(event, ok, { once: true });
    target.addEventListener("error", bad, { once: true });
  });

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const loadImage = (url: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error("Image impossible à charger pendant l'export."));
  image.src = url;
});

const drawArrowHead = (ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, size: number) => {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - size * Math.cos(angle - 0.48), y2 - size * Math.sin(angle - 0.48));
  ctx.lineTo(x2 - size * Math.cos(angle + 0.48), y2 - size * Math.sin(angle + 0.48));
  ctx.closePath();
  ctx.fill();
};

const drawAnnotation = (
  ctx: CanvasRenderingContext2D,
  annotation: ExportAnnotation,
  localTime: number,
  sourceWidth = 960,
  sourceHeight = 540,
  targetWidth = 1920,
  targetHeight = 1080,
) => {
  const start = Number(annotation.start ?? 0);
  const end = Number(annotation.end ?? Number.POSITIVE_INFINITY);
  if (localTime < start || localTime > end) return;

  const sx = targetWidth / sourceWidth;
  const sy = targetHeight / sourceHeight;
  const x1 = annotation.x1 * sx;
  const y1 = annotation.y1 * sy;
  const x2 = annotation.x2 * sx;
  const y2 = annotation.y2 * sy;
  const width = Math.max(2, annotation.width * ((sx + sy) / 2));

  ctx.save();
  ctx.strokeStyle = annotation.color || "#f6c344";
  ctx.fillStyle = annotation.color || "#f6c344";
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (annotation.kind === "circle" || annotation.kind === "halo") {
    const radius = Math.hypot(x2 - x1, y2 - y1);
    ctx.beginPath();
    ctx.arc(x1, y1, radius, 0, Math.PI * 2);
    if (annotation.kind === "halo") { ctx.save();ctx.globalAlpha = .25;ctx.fill();ctx.restore(); }
    ctx.stroke();
  } else if (annotation.kind === "zone") {
    ctx.save();
    ctx.globalAlpha = annotation.fillOpacity ?? 0.18;
    ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
    ctx.restore();
    ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
  } else if (annotation.kind === "freehand") {
    const points = annotation.points || [];
    if (points.length > 1) {
      ctx.beginPath();
      ctx.moveTo(points[0].x * sx, points[0].y * sy);
      points.slice(1).forEach((point) => ctx.lineTo(point.x * sx, point.y * sy));
      ctx.stroke();
    }
  } else if (annotation.kind === "text") {
    ctx.font = `900 ${Math.max(30, 30 * sy)}px Arial`;
    ctx.fillText(annotation.text || "Texte", x1, y1);
  } else if (annotation.kind === "tracker") {
    const span = Math.max(0.001, end - start);
    const t = clamp((localTime - start) / span, 0, 1);
    const x = x1 + (x2 - x1) * t;
    const y = y1 + (y2 - y1) * t;
    const radius = 42 * ((sx + sy) / 2);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 5 * ((sx + sy) / 2), 0, Math.PI * 2);
    ctx.fill();
  } else if (["curve","pass","dribble"].includes(annotation.kind)) {
    if (annotation.kind === "pass") ctx.setLineDash([12,8]);
    ctx.stroke(new Path2D(tacticalDrawingPath(annotation.kind,{x1,y1,x2,y2})));
    if (annotation.kind === "curve") drawArrowHead(ctx,(x1+x2)/2-(y2-y1)/3,(y1+y2)/2+(x2-x1)/3,x2,y2,Math.max(18,width*5));
  } else {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    if (annotation.kind === "arrow") drawArrowHead(ctx, x1, y1, x2, y2, Math.max(18, width * 5));
  }
  ctx.restore();
};

const drawOverlay = async (
  ctx: CanvasRenderingContext2D,
  overlay: LocalExportOverlay,
  timelineTime: number,
  cache: Map<string, HTMLImageElement>,
  canvasWidth = 1920,
  canvasHeight = 1080,
) => {
  if (overlay.hidden) return;
  const local = timelineTime - overlay.timelineStart;
  if (local < 0 || local > overlay.duration) return;

  const xPct = Number(overlay.x ?? 50);
  const yPct = Number(overlay.y ?? 50);
  const widthPct = Number(overlay.width ?? (overlay.type === "image" ? 30 : 70));
  const heightPct = Number(overlay.height ?? 20);
  const x = (xPct / 100) * canvasWidth;
  const y = (yPct / 100) * canvasHeight;
  const w = (widthPct / 100) * canvasWidth;
  const h = (heightPct / 100) * canvasHeight;
  const fade = Math.min(1, local / 0.18, Math.max(0, overlay.duration - local) / 0.18);

  ctx.save();
  ctx.globalAlpha = clamp(Number(overlay.opacity ?? 1) * fade, 0, 1);
  ctx.translate(x, y);
  ctx.rotate((Number(overlay.rotation ?? 0) * Math.PI) / 180);

  if (overlay.type === "image" && overlay.imageUrl) {
    let image = cache.get(overlay.imageUrl);
    if (!image) {
      image = await loadImage(overlay.imageUrl);
      cache.set(overlay.imageUrl, image);
    }
    const ratio = image.naturalWidth / Math.max(1, image.naturalHeight);
    let drawW = w;
    let drawH = h || w / ratio;
    if (!overlay.height) drawH = drawW / ratio;
    ctx.drawImage(image, -drawW / 2, -drawH / 2, drawW, drawH);
  } else {
    const fontSize = Number(overlay.fontSize ?? (overlay.type === "title" ? 48 : 30)) * 2;
    ctx.font = `${Number(overlay.fontWeight ?? 800)} ${fontSize}px ${overlay.fontFamily || "Arial"}`;
    ctx.textAlign = overlay.textAlign || "center";
    ctx.textBaseline = "middle";
    if (overlay.background && overlay.background !== "transparent") {
      ctx.fillStyle = overlay.background;
      ctx.fillRect(-w / 2, -h / 2, w, h);
    }
    ctx.fillStyle = overlay.color || "#ffffff";
    let size=fontSize;
    const text=overlay.text || '';
    const wrap=() => text.split('\n').flatMap(paragraph=>{
      const lines:string[]=[];let line='';
      for(const char of paragraph) {if(line && ctx.measureText(line+char).width>w){lines.push(line);line=char;}else line+=char;}
      lines.push(line);return lines;
    });
    let lines=wrap();
    const maxHeight=canvasHeight*.9;
    while(size>12 && lines.length*size*1.15>maxHeight){size-=2;ctx.font=`${Number(overlay.fontWeight ?? 800)} ${size}px ${overlay.fontFamily || 'Arial'}`;lines=wrap();}
    const x=ctx.textAlign==='left'?-w/2:ctx.textAlign==='right'?w/2:0;
    lines.forEach((line,index)=>ctx.fillText(line,x,(index-(lines.length-1)/2)*size*1.15,w));
  }
  ctx.restore();
};

/**
 * Export navigateur non destructif du montage. Rend les clips, ralentis,
 * répétitions, freezes, annotations et overlays dans un Canvas puis capture
 * le résultat via MediaRecorder. MP4 est utilisé quand Safari/Chrome le
 * supporte, sinon WebM reste le fallback sûr.
 */
export const exportTimelineLocally = async (
  sources: LocalExportSource[],
  overlays: LocalExportOverlay[],
  fileName = "montage-mybasket",
  onProgress?: (value: number) => void,
  audioTracks: LocalExportAudio[] = [],
): Promise<LocalExportResult> => {
  if (!sources.length) throw new Error("Aucun clip à exporter.");

  const canvas = document.createElement("canvas");
  canvas.width = 1920;
  canvas.height = 1080;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas indisponible.");

  const video = document.createElement("video");
  video.playsInline = true;
  video.muted = false;
  video.crossOrigin = "anonymous";

  const stream = canvas.captureStream(30);
  const audioContext = new AudioContext();
  const destination = audioContext.createMediaStreamDestination();
  const matchGain = audioContext.createGain();
  audioContext.createMediaElementSource(video).connect(matchGain).connect(destination);
  const soundTracks = audioTracks.map(track => {
    const element = document.createElement("audio");
    element.crossOrigin = "anonymous";
    element.preload = "auto";
    element.src = track.url;
    const gain = audioContext.createGain();
    audioContext.createMediaElementSource(element).connect(gain).connect(destination);
    return { ...track, element, gain };
  });
  for (const track of destination.stream.getAudioTracks()) stream.addTrack(track);
  const syncAudio = (time: number, matchVolume: number) => {
    let duck = false;
    for (const sound of soundTracks) {
      const elapsed = time - sound.start;
      if (elapsed < 0 || elapsed >= sound.duration) { sound.element.pause(); continue; }
      duck ||= Boolean(sound.voice);
      sound.gain.gain.value = sound.volume * clamp(Math.min(
        sound.fadeIn ? elapsed/sound.fadeIn : 1,
        sound.fadeOut ? (sound.duration-elapsed)/sound.fadeOut : 1,
      ),0,1);
      if (sound.element.readyState >= 1 && !sound.element.seeking && Math.abs(sound.element.currentTime-elapsed) > .25) sound.element.currentTime = elapsed;
      if (sound.element.paused && !sound.element.ended) void sound.element.play().catch(() => {});
    }
    matchGain.gain.value = matchVolume * (duck ? .25 : 1);
  };

  const mimeType = bestMimeType();
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 10_000_000 });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  const stopped = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });
  await audioContext.resume();
  const startRecording = () => {
    if (recorder.state === "inactive") recorder.start(500);
    else if (recorder.state === "paused") recorder.resume();
  };
  const pauseRecording = () => {
    if (recorder.state === "recording") recorder.pause();
    for (const { element } of soundTracks) element.pause();
  };

  const imageCache = new Map<string, HTMLImageElement>();
  const total = sources.reduce((sum, source) => {
    const base = source.type === "freeze" || source.type === "card"
      ? Math.max(0.1, Number(source.duration ?? (source.type === "card" ? 4 : 2)))
      : Math.max(0.1, Number(source.end) - Number(source.start)) / clamp(Number(source.playbackRate ?? 1), 0.25, 4);
    return sum + base * Math.max(1, Math.round(Number(source.repeatCount ?? 1)));
  }, 0);
  let renderedTimeline = 0;

  const previous = document.createElement("canvas");
  previous.width = canvas.width;
  previous.height = canvas.height;
  const previousContext = previous.getContext("2d");
  let hasPrevious = false;
  const drawVideoFrame = (source: LocalExportSource, elapsed: number, duration: number) => {
    const progress = transitionProgress(elapsed,duration,source.transitionDuration);
    ctx.fillStyle = source.transition === "white" ? "#fff" : "#000";
    ctx.fillRect(0,0,canvas.width,canvas.height);
    if (hasPrevious && ["dissolve","wipe","slide"].includes(source.transition ?? "")) ctx.drawImage(previous,0,0);
    const vw = video.videoWidth || 1920;
    const vh = video.videoHeight || 1080;
    const scale = Math.min(canvas.width/vw,canvas.height/vh);
    const width = vw*scale, height = vh*scale;
    ctx.save();
    if (source.transition === "fade" || source.transition === "white") {
      ctx.globalAlpha = Math.min(progress,transitionProgress(duration-elapsed,duration,source.transitionDuration));
    } else if (source.transition === "dissolve" && hasPrevious) ctx.globalAlpha = progress;
    if (source.transition === "wipe") {
      ctx.beginPath();ctx.rect(0,0,canvas.width*progress,canvas.height);ctx.clip();
    }
    const slide = source.transition === "slide" ? canvas.width*(1-progress) : 0;
    ctx.drawImage(video,(canvas.width-width)/2+slide,(canvas.height-height)/2,width,height);
    ctx.restore();
  };
  const capturePrevious = () => { previousContext?.drawImage(canvas,0,0); hasPrevious = true; };

  try {
    for (const source of sources) {
      if (source.type === "card") {
        video.pause();
        const duration=Math.max(.1,Number(source.duration ?? 4));
        startRecording();
        const started=performance.now();
        while((performance.now()-started)/1000<duration) {
          const elapsed=(performance.now()-started)/1000;
          ctx.fillStyle='#000';ctx.fillRect(0,0,canvas.width,canvas.height);
          if(source.card) await drawOverlay(ctx,{...source.card,timelineStart:renderedTimeline,duration},renderedTimeline+elapsed,imageCache);
          for(const overlay of overlays) await drawOverlay(ctx,overlay,renderedTimeline+elapsed,imageCache);
          syncAudio(renderedTimeline + elapsed, 0);
          onProgress?.(clamp((renderedTimeline+elapsed)/total*100,0,100));
          await sleep(1000/30);
        }
        pauseRecording();
        capturePrevious();
        renderedTimeline+=duration;
        continue;
      }
      if (video.getAttribute("src") !== source.url) {
        const ready = waitFor(video, "loadedmetadata");
        video.src = source.url;
        video.load();
        await ready;
      }

      const sourceStart = Number(source.type === "freeze" ? source.freezeTime ?? source.start : source.start);
      const sourceEnd = Math.max(sourceStart, Number(source.end));
      const rate = clamp(Number(source.playbackRate ?? 1), 0.25, 4);
      const repeats = Math.max(1, Math.round(Number(source.repeatCount ?? 1)));
      const segmentDuration = source.type === "freeze"
        ? Math.max(0.1, Number(source.duration ?? 2))
        : Math.max(0.1, sourceEnd - sourceStart) / rate;

      for (let repeat = 0; repeat < repeats; repeat += 1) {
        if (Math.abs(video.currentTime-sourceStart) > .001 || video.seeking || video.readyState < 2) {
          const seeked = waitFor(video, "seeked");
          video.currentTime = sourceStart;
          await seeked;
        }
        video.playbackRate = rate;

        if (source.type === "freeze") {
          video.pause();
          startRecording();
          const started = performance.now();
          while ((performance.now() - started) / 1000 < segmentDuration) {
            const elapsed = (performance.now() - started) / 1000;
            drawVideoFrame(source,elapsed,segmentDuration);
            for (const annotation of source.annotations || []) drawAnnotation(ctx, annotation, sourceStart);
            syncAudio(renderedTimeline + elapsed, 0);
            for (const overlay of overlays) await drawOverlay(ctx, overlay, renderedTimeline + elapsed, imageCache);
            onProgress?.(clamp(((renderedTimeline + elapsed) / total) * 100, 0, 100));
            await sleep(1000 / 30);
          }
        } else {
          await video.play();
          startRecording();
          await new Promise<void>((resolve, reject) => {
            const tick = async () => {
              const localSource = Math.max(0, video.currentTime - sourceStart);
              const elapsed = localSource / rate;
              drawVideoFrame(source,elapsed,segmentDuration);
              for (const annotation of source.annotations || []) drawAnnotation(ctx, annotation, video.currentTime);
              syncAudio(renderedTimeline + elapsed, source.volume ?? 1);
              for (const overlay of overlays) await drawOverlay(ctx, overlay, renderedTimeline + elapsed, imageCache);
              onProgress?.(clamp(((renderedTimeline + elapsed) / total) * 100, 0, 100));

              if (video.currentTime >= sourceEnd - 0.02 || video.ended) {
                video.pause();
                resolve();
                return;
              }
              requestAnimationFrame(() => { void tick().catch(reject); });
            };
            void tick().catch(reject);
          });
        }
        pauseRecording();
        capturePrevious();
        renderedTimeline += segmentDuration;
      }
    }
  } finally {
    if (recorder.state !== "inactive") { recorder.stop(); await stopped; }
    stream.getTracks().forEach((track) => track.stop());
    soundTracks.forEach(({ element }) => { element.pause(); element.removeAttribute("src"); element.load(); });
    await audioContext.close();
    video.pause();
    video.removeAttribute("src");
    video.load();
  }

  onProgress?.(100);
  const bytes = new Blob(chunks);
  const header = new Uint8Array(await bytes.slice(0,12).arrayBuffer());
  const extension = String.fromCharCode(...header.slice(4,8)) === "ftyp" ? "mp4" : "webm";
  const actualMimeType = extension === "mp4" ? "video/mp4" : "video/webm";
  const blob = new Blob([bytes], { type:actualMimeType });
  const file = new File([blob], `${fileName}.${extension}`, { type:actualMimeType });
  return { blob, file, mimeType:actualMimeType, extension };
};

// Compatibilité avec les anciens appels du Lot 1/2.
export const exportSequentialClipsLocally = async (
  sources: LocalExportSource[],
  fileName = "montage-mybasket",
  onProgress?: (value: number) => void,
) => exportTimelineLocally(sources, [], fileName, onProgress);

export const downloadLocalExport = (result: LocalExportResult) => {
  const url = URL.createObjectURL(result.blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = result.file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};

export const shareLocalExport = async (result: LocalExportResult) => {
  const nav = navigator as Navigator & {
    canShare?: (data: ShareData) => boolean;
    share?: (data: ShareData) => Promise<void>;
  };
  const data: ShareData = { title: "Montage MyBasket", text: "Montage vidéo MyBasket", files: [result.file] };
  if (nav.share && (!nav.canShare || nav.canShare(data))) {
    await nav.share(data);
    return true;
  }
  return false;
};
