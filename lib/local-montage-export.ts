import { ALL_FORMATS, AudioBufferSource, BlobSource, BufferTarget, CanvasSource, Input, Mp4OutputFormat, Output, VideoSampleSink, canEncodeAudio, canEncodeVideo, type VideoSample } from "mediabunny";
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

/** Render at explicit timeline timestamps so decoding stalls do not change clip lengths. */
export const exportTimelineLocally = async (
  sources: LocalExportSource[],
  overlays: LocalExportOverlay[],
  fileName = "montage-mybasket",
  onProgress?: (value: number) => void,
  audioTracks: LocalExportAudio[] = [],
): Promise<LocalExportResult> => {
  if (!sources.length) throw new Error("Aucun clip à exporter.");
  const fps = 30;
  const canvas = document.createElement("canvas");
  canvas.width = 1920;
  canvas.height = 1080;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas indisponible.");
  const previous = document.createElement("canvas");
  previous.width = canvas.width;
  previous.height = canvas.height;
  const previousContext = previous.getContext("2d");
  const encodeOptions = { width:canvas.width, height:canvas.height, bitrate:8_000_000 };
  const videoCodec = await canEncodeVideo("avc",encodeOptions) ? "avc"
    : await canEncodeVideo("vp9",encodeOptions) ? "vp9" : null;
  if (!videoCodec) throw new Error("Ce navigateur ne dispose pas d’un encodeur MP4 utilisable.");
  const audioCodec = await canEncodeAudio("aac",{numberOfChannels:2,sampleRate:48000}) ? "aac"
    : await canEncodeAudio("opus",{numberOfChannels:2,sampleRate:48000}) ? "opus" : null;
  if (!audioCodec) throw new Error("Ce navigateur ne dispose pas d’un encodeur audio compatible.");

  const clips = sources.flatMap(source => {
    const rate = clamp(source.playbackRate ?? 1,.25,4);
    const start = source.type === "freeze" ? source.freezeTime ?? source.start : source.start;
    const duration = Math.max(.1,source.type === "freeze" || source.type === "card"
      ? source.duration ?? (source.type === "card" ? 4 : 2) : (source.end-start)/rate);
    const repeats = source.type === "clip" || !source.type ? Math.max(1,Math.round(source.repeatCount ?? 1)) : 1;
    return Array.from({length:repeats},() => ({source, rate, start, duration}));
  });
  const total = clips.reduce((sum,clip) => sum+clip.duration,0);
  const target = new BufferTarget();
  const output = new Output({format:new Mp4OutputFormat({fastStart:"in-memory"}),target});
  const encoder = new CanvasSource(canvas,{codec:videoCodec,bitrate:encodeOptions.bitrate});
  const sound = new AudioBufferSource({codec:audioCodec,bitrate:160_000});
  output.addVideoTrack(encoder,{frameRate:fps});
  output.addAudioTrack(sound);
  const mixer = new OfflineAudioContext(2,Math.ceil(total*48000),48000);
  const inputs = new Map<string,{blob:Blob; input:Input}>();
  const decoded = new Map<string,AudioBuffer>();
  const imageCache = new Map<string,HTMLImageElement>();
  const inputFor = async (url: string) => {
    const cached = inputs.get(url);
    if (cached) return cached;
    const response = await fetch(url);
    if (!response.ok) throw new Error("Un média du montage est inaccessible.");
    const blob = await response.blob();
    const media = {blob,input:new Input({source:new BlobSource(blob),formats:ALL_FORMATS})};
    inputs.set(url,media);
    return media;
  };
  const audioFor = async (url:string) => {
    const cached = decoded.get(url);
    if (cached) return cached;
    const {blob,input} = await inputFor(url);
    if (!await input.getPrimaryAudioTrack()) return null;
    const buffer = await mixer.decodeAudioData(await blob.arrayBuffer());
    decoded.set(url,buffer);
    return buffer;
  };
  const mix = (buffer:AudioBuffer, time:number, offset:number, duration:number, rate:number, volume:number) => {
    if (offset >= buffer.duration || duration <= 0) return null;
    const player = mixer.createBufferSource();
    const gain = mixer.createGain();
    player.buffer = buffer;
    player.playbackRate.value = rate;
    gain.gain.value = volume;
    player.connect(gain).connect(mixer.destination);
    player.start(time,offset,Math.min(buffer.duration-offset,duration*rate));
    return gain.gain;
  };

  let timeline = 0;
  let frame = 0;
  let hasPrevious = false;
  const drawFrame = async (source:LocalExportSource, elapsed:number, duration:number, time:number, sample:VideoSample|null, sourceTime:number) => {
    const progress = transitionProgress(elapsed,duration,source.transitionDuration);
    ctx.fillStyle = source.transition === "white" ? "#fff" : "#000";
    ctx.fillRect(0,0,canvas.width,canvas.height);
    if (sample) {
      if (hasPrevious && ["dissolve","wipe","slide"].includes(source.transition ?? "")) ctx.drawImage(previous,0,0);
      const scale = Math.min(canvas.width/sample.displayWidth,canvas.height/sample.displayHeight);
      const width = sample.displayWidth*scale, height = sample.displayHeight*scale;
      ctx.save();
      if (source.transition === "fade" || source.transition === "white") ctx.globalAlpha = Math.min(progress,transitionProgress(duration-elapsed,duration,source.transitionDuration));
      else if (source.transition === "dissolve" && hasPrevious) ctx.globalAlpha = progress;
      if (source.transition === "wipe") {
        ctx.beginPath();ctx.rect(0,0,canvas.width*progress,canvas.height);ctx.clip();
      }
      const slide = source.transition === "slide" ? canvas.width*(1-progress) : 0;
      sample.draw(ctx,(canvas.width-width)/2+slide,(canvas.height-height)/2,width,height);
      ctx.restore();
      for (const annotation of source.annotations ?? []) drawAnnotation(ctx,annotation,sourceTime);
    }
    if (source.card) await drawOverlay(ctx,{...source.card,timelineStart:time-elapsed,duration},time,imageCache);
    for (const overlay of overlays) await drawOverlay(ctx,overlay,time,imageCache);
    await encoder.add(time,Math.min(1/fps,total-time));
    onProgress?.(clamp(time/total*100,0,99));
  };

  try {
    await output.start();
    for (const track of audioTracks) {
      const buffer = await audioFor(track.url);
      if (!buffer) continue;
      const duration = Math.min(track.duration,total-track.start);
      const gain = mix(buffer,track.start,0,duration,1,track.volume);
      if (!gain) continue;
      const fadeIn = Math.min(duration/2,track.fadeIn ?? 0);
      const fadeOut = Math.min(duration/2,track.fadeOut ?? 0);
      gain.setValueAtTime(fadeIn ? 0 : track.volume,track.start);
      if (fadeIn) gain.linearRampToValueAtTime(track.volume,track.start+fadeIn);
      gain.setValueAtTime(track.volume,track.start+duration-fadeOut);
      if (fadeOut) gain.linearRampToValueAtTime(0,track.start+duration);
    }

    for (const {source,rate,start,duration} of clips) {
      const end = timeline+duration;
      const times: number[] = [];
      while (frame/fps < end-1e-8 && frame/fps < total) times.push(frame++/fps);
      if (source.type === "card") {
        for (const time of times) await drawFrame(source,time-timeline,duration,time,null,0);
      } else {
        const {input} = await inputFor(source.url);
        const track = await input.getPrimaryVideoTrack();
        if (!track) throw new Error("Une source vidéo du montage est illisible.");
        const sink = new VideoSampleSink(track);
        if (source.type === "freeze") {
          const sample = await sink.getSample(start);
          if (!sample) throw new Error("Image introuvable au repère de l’arrêt sur image.");
          try { for (const time of times) await drawFrame(source,time-timeline,duration,time,sample,start); }
          finally { sample.close(); }
        } else {
          const buffer = await audioFor(source.url);
          const volume = source.volume ?? 1;
          const gain = buffer ? mix(buffer,timeline,start,duration,rate,volume) : null;
          if (gain) {
            const voices = audioTracks.filter(audio => audio.voice && audio.start < end && audio.start+audio.duration > timeline);
            const boundaries = [timeline,...voices.flatMap(voice => [Math.max(timeline,voice.start),Math.min(end,voice.start+voice.duration)])].sort((a,b) => a-b);
            for (const time of boundaries) gain.setValueAtTime(volume*(voices.some(voice => time >= voice.start && time < voice.start+voice.duration) ? .25 : 1),time);
          }
          const sourceTimes = times.map(time => start+Math.max(0,time-timeline)*rate);
          let index = 0;
          for await (const sample of sink.samplesAtTimestamps(sourceTimes)) {
            if (!sample) throw new Error("Image source indisponible à la coupe.");
            try { await drawFrame(source,times[index]-timeline,duration,times[index],sample,sourceTimes[index]); }
            finally { sample.close(); }
            index++;
          }
        }
      }
      if (times.length && previousContext) { previousContext.drawImage(canvas,0,0); hasPrevious = true; }
      timeline = end;
    }
    encoder.close();
    await sound.add(await mixer.startRendering());
    sound.close();
    await output.finalize();
    if (!target.buffer?.byteLength) throw new Error("Le fichier vidéo est vide.");
    onProgress?.(100);
    const mimeType = "video/mp4";
    const file = new File([target.buffer],`${fileName}.mp4`,{type:mimeType});
    return {blob:file,file,mimeType,extension:"mp4"};
  } finally {
    if (output.state !== "finalized" && output.state !== "canceled") await output.cancel();
    for (const {input} of inputs.values()) input.dispose();
  }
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
