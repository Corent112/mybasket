"use client";

import { useState } from "react";
import { normalizeScoutingRow, readScoutingTable, scoutingPostes, type ScoutingImportRow } from "@/lib/scouting-roster-import";
import styles from "./PlayerScouting.module.css";

export type ScoutingImportCandidate = ScoutingImportRow & { photo?: string };
type Candidate = ScoutingImportCandidate & { id: string; selected: boolean };

async function readFile(file: File): Promise<ScoutingImportCandidate[]> {
  if (/\.(xlsx|xls|csv)$/i.test(file.name)) {
    if (file.size > 3_800_000) throw Error("Fichier de plus de 3,8 Mo.");
    const xlsx = await import("xlsx");
    const book = xlsx.read(await file.arrayBuffer(), { type: "array", sheetRows: 151, cellDates: true, dateNF: "yyyy-mm-dd" });
    return book.SheetNames.slice(0, 8).flatMap(name => readScoutingTable(xlsx.utils.sheet_to_json<unknown[]>(
      book.Sheets[name], { header: 1, raw: false, defval: "", dateNF: "yyyy-mm-dd" }
    ))).slice(0, 150);
  }
  const image = file.type.startsWith("image/") ? await createImageBitmap(file) : null;
  try {
    let source = file;
    if (image) {
      const resize = Math.min(1, 2600 / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(image.width * resize);
      canvas.height = Math.round(image.height * resize);
      const context = canvas.getContext("2d");
      if (!context) throw Error("Image illisible.");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", .9));
      if (!jpeg) throw Error("Image illisible.");
      source = new File([jpeg], "effectif.jpg", { type: "image/jpeg" });
    }
    if (source.size > 3_800_000) throw Error("Fichier de plus de 3,8 Mo.");
    const body = new FormData();
    body.set("file", source);
    const response = await fetch("/api/scouting/import", { method: "POST", body });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || "Lecture impossible.");
    return (data.players as ScoutingImportRow[]).map(row => {
      if (!image || !row.portrait) return row;
      const { left, top, right, bottom } = row.portrait;
      const width = (right - left) * image.width, height = (bottom - top) * image.height;
      const ratio = Math.min(1, 240 / Math.max(width, height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      const context = canvas.getContext("2d");
      if (!context) return row;
      context.drawImage(image, left * image.width, top * image.height, width, height, 0, 0, canvas.width, canvas.height);
      return { ...row, photo: canvas.toDataURL("image/jpeg", .76) };
    });
  } finally {
    image?.close();
  }
}

export default function ScoutingRosterImport({ onImport, onClose, busy }: {
  onImport: (rows: ScoutingImportCandidate[]) => Promise<void>;
  onClose: () => void;
  busy: boolean;
}) {
  const [rows, setRows] = useState<Candidate[]>([]);
  const [reading, setReading] = useState(false);
  const [notice, setNotice] = useState("");
  const [errors, setErrors] = useState<string[]>([]);

  async function read(files: File[]) {
    setReading(true);
    setErrors([]);
    const collected: Candidate[] = [];
    const failures: string[] = [];
    for (const [index, file] of files.slice(0, 12).entries()) {
      setNotice(`Lecture de ${index + 1} / ${Math.min(files.length, 12)}…`);
      try {
        if (file.size > 15_000_000) throw Error("Fichier trop volumineux.");
        const candidates = await readFile(file);
        if (!candidates.length) throw Error("Aucun joueur détecté. Pour un tableau, utilise les colonnes Prénom et Nom.");
        collected.push(...candidates.map(row => ({ ...row, id: crypto.randomUUID(), selected: true })));
      } catch (error) {
        failures.push(`${file.name} · ${error instanceof Error ? error.message : "Lecture impossible."}`);
      }
    }
    if (files.length > 12) failures.push("Les fichiers au-delà des douze premiers n’ont pas été lus.");
    setRows(current => [...current, ...collected]);
    setErrors(failures);
    setNotice(collected.length ? `${collected.length} fiches proposées. Vérifie les informations avant d’importer.` : "");
    setReading(false);
  }

  function edit<K extends keyof Candidate>(id: string, key: K, value: Candidate[K]) {
    setRows(current => current.map(row => row.id === id ? { ...row, [key]: value } : row));
  }

  const selected = rows.filter(row => row.selected && row.nom.trim() && row.prenom.trim());
  return <section aria-label="Importer des fiches joueurs">
    <div className={styles.heading}><h3>Importer des fiches joueurs</h3><button type="button" disabled={busy || reading} onClick={onClose}>Fermer</button></div>
    <p className={styles.help}>Photos et PDF analysés par l’IA MyBasket. Les fichiers Excel et CSV sont lus dans ton navigateur.</p>
    <label>Ajouter des fichiers<input type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.csv,.xlsx,.xls" disabled={reading || busy} onChange={event => {
      const files = Array.from(event.currentTarget.files ?? []);
      event.currentTarget.value = "";
      if (files.length) void read(files);
    }}/></label>
    {notice && <p role="status">{notice}</p>}
    {errors.length > 0 && <ul role="alert">{errors.map((error, index) => <li key={index}>{error}</li>)}</ul>}
    <ul className={styles.importList}>{rows.map(row => <li key={row.id}>
      <div className={styles.heading}><label className={styles.importCheck}>
        <input type="checkbox" checked={row.selected} disabled={busy} onChange={event => edit(row.id, "selected", event.target.checked)}/> Inclure cette fiche
      </label>
      {row.photo && <div className={styles.actions}><img src={row.photo} alt="Portrait à vérifier" width={52} height={64} />
        <button type="button" disabled={busy} onClick={() => edit(row.id, "photo", undefined)}>Retirer la photo</button></div>}</div>
      <div className={styles.grid}>
        {([["prenom", "Prénom"], ["nom", "Nom"], ["naissance", "Date de naissance"], ["club", "Club"],
          ["maillot", "Numéro de maillot"], ["taille", "Taille (cm)"]] as const).map(([field, label]) =>
          <label key={field}>{label}<input type={field === "naissance" ? "date" : "text"} maxLength={150}
            value={row[field]} disabled={busy} onChange={event => edit(row.id, field, event.target.value)}/></label>)}
        <label>Poste principal<select value={row.poste} disabled={busy} onChange={event => edit(row.id, "poste", event.target.value)}>
          <option value="">À préciser</option>{scoutingPostes.map((post, index) => <option value={index + 1} key={post}>{post}</option>)}
        </select></label>
      </div>
    </li>)}</ul>
    {rows.length > 0 && <button type="button" className={styles.primary} disabled={busy || reading || !selected.length}
      onClick={() => void onImport(selected.map(row => ({ ...normalizeScoutingRow(row), photo: row.photo })))}>
      Importer {selected.length} fiche{selected.length > 1 ? "s" : ""}
    </button>}
  </section>;
}
