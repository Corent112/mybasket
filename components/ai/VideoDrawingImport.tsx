"use client";

import { useState } from "react";
import type { AiExerciseImport } from "@/lib/import/types";

const route = "/api/ai/import/video";

function mediaEvent(video: HTMLVideoElement, name: "loadeddata" | "seeked", change: () => void) {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener(name, done);
      video.removeEventListener("error", fail);
    };
    const done = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error("Le navigateur ne peut pas lire cet extrait vidéo.")); };
    const timer = window.setTimeout(fail, 8000);
    video.addEventListener(name, done, { once: true });
    video.addEventListener("error", fail, { once: true });
    try { change(); } catch { fail(); }
  });
}

async function sampleVideo(file: Blob, start: number) {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  try {
    await mediaEvent(video, "loadeddata", () => { video.src = url; video.load(); });
    if (!Number.isFinite(video.duration) || start >= video.duration - 0.1) {
      throw new Error("Choisis un début situé à l’intérieur de la vidéo.");
    }
    const span = Math.min(60, video.duration - start);
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Capture vidéo indisponible dans ce navigateur.");
    const frames: string[] = [];
    for (let i = 0; i < 12; i++) {
      const time = Math.min(video.duration - 0.05, start + span * i / 12);
      if (Math.abs(video.currentTime - time) > 0.001) {
        await mediaEvent(video, "seeked", () => { video.currentTime = time; });
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      let quality = 0.8;
      let frame = canvas.toDataURL("image/jpeg", quality);
      while (frame.length > 280000 && quality > 0.3) {
        quality -= 0.15;
        frame = canvas.toDataURL("image/jpeg", quality);
      }
      if (frame.length > 280000) throw new Error("Les images de l’extrait sont trop lourdes.");
      frames.push(frame);
    }
    return frames;
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

async function post(body: { link: string } | { frames: string[] }) {
  const response = await fetch(route, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || "Le traitement vidéo a échoué.");
  }
  return response;
}

export default function VideoDrawingImport({ onImported }: { onImported: (drawing: AiExerciseImport) => Promise<void> }) {
  const [link, setLink] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [start, setStart] = useState(0);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [drawing, setDrawing] = useState<AiExerciseImport | null>(null);

  async function analyze() {
    setError("");
    setDrawing(null);
    setStatus("Ouverture de la vidéo…");
    try {
      if (file && file.size > 40 * 1024 * 1024) throw new Error("Choisis un extrait MP4 de 40 Mo maximum.");
      const source = file ?? await (await post({ link: link.trim() })).blob();
      setStatus("Lecture des images…");
      const frames = await sampleVideo(source, start);
      setStatus("Reconstruction des phases avec MyBasket IA…");
      const response = await post({ frames });
      const result = await response.json() as { drawing: AiExerciseImport };
      setDrawing(result.drawing);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Analyse impossible.");
    } finally { setStatus(""); }
  }

  return <div style={{ display: "grid", gap: 12 }}>
    <form onSubmit={event => { event.preventDefault(); void analyze(); }} style={{ display: "grid", gap: 12 }}>
      <label>Lien du Reel Facebook public
        <input type="url" disabled={Boolean(status)} value={link} placeholder="https://www.facebook.com/reel/…"
          onChange={event => { setLink(event.target.value); setFile(null); setDrawing(null); }} />
      </label>
      <label>Ou un extrait MP4
        <input type="file" accept="video/mp4,.mp4" disabled={Boolean(status)}
          onChange={event => { setFile(event.target.files?.[0] ?? null); setDrawing(null); }} />
      </label>
      {file && <small>Fichier choisi : {file.name}</small>}
      <label>Début du passage (secondes)
        <input type="number" min={0} step={0.1} required value={start}
          onChange={event => { setStart(Number(event.target.value)); setDrawing(null); }} disabled={Boolean(status)} />
      </label>
      <small>L’assistant analyse jusqu’à une minute à partir du repère choisi.</small>
      <button type="submit" className="btn" disabled={Boolean(status) || (!file && !link.trim())}>Analyser la vidéo</button>
    </form>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    {drawing && <section>
      <h3>{drawing.title || "Système vidéo"}</h3>
      <ol>{drawing.diagrams?.map((phase, index) => <li key={index}>
        {phase.players.length} joueurs · {phase.actions.length} tracés {phase.notes && <p>{phase.notes}</p>}
      </li>)}</ol>
      {drawing.warnings.length > 0 && <ul>{drawing.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>}
      <button type="button" className="btn" disabled={Boolean(status)} onClick={async () => {
        setError("");
        setStatus("Insertion dans Dessin…");
        try { await onImported(drawing); }
        catch (issue) { setError(issue instanceof Error ? issue.message : "Insertion impossible."); }
        finally { setStatus(""); }
      }}>Ouvrir les phases modifiables dans Dessin</button>
    </section>}
  </div>;
}
