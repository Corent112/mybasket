"use client";

import { useState } from "react";
import { positionLabel, playerName, type Player } from "@/lib/scouting-player";
import { normalizeScoutingText } from "@/lib/scouting-roster-import";
import { noteFieldLabels, parseLabeledScoutingNotes, type NoteExtract } from "@/lib/scouting-notes";
import styles from "./PlayerScouting.module.css";

export type NoteAssignment = NoteExtract & { target: string };
const CREATE = "new";
const SKIP = "skip";
const normalize = (value: string) => normalizeScoutingText(value).trim();

function matchesFor(players: Player[], prenom: string) {
  return prenom ? players.filter(player => normalize(player.fields.prenom || "") === normalize(prenom)) : [];
}

export default function ScoutingNotesImport({ players, busy, onClose, onImport }: {
  players: Player[];
  busy: boolean;
  onClose: () => void;
  onImport: (notes: NoteAssignment[]) => Promise<boolean>;
}) {
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [notes, setNotes] = useState<NoteAssignment[]>([]);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [directRead, setDirectRead] = useState(false);
  const disabled = busy || working;

  async function extract() {
    setWorking(true);
    setError("");
    try {
      const body = new FormData();
      let source = text;
      if (file && /\.(txt|md|csv)$/i.test(file.name)) {
        if (file.size > 140000) throw new Error("Le fichier texte est trop long.");
        source += "\n" + await file.text();
      } else if (file) body.set("file", file);
      body.set("text", source);
      const direct = body.has("file") ? [] : parseLabeledScoutingNotes(source);
      let extracted: NoteExtract[];
      setDirectRead(false);
      try {
        const response = await fetch("/api/scouting/notes", {
          method: "POST", body,
          signal: AbortSignal.timeout(direct.length ? 12000 : 115000),
        });
        const data = await response.json();
        if (!response.ok || !Array.isArray(data.notes) || !data.notes.length) throw new Error(data.error || "Aucune note détectée.");
        extracted = data.notes;
      } catch (reason) {
        if (!direct.length) throw reason;
        extracted = direct;
        setDirectRead(true);
      }
      setNotes(extracted.map(row => {
        const matches = matchesFor(players, row.prenom);
        return { ...row, target: matches.length === 1 ? matches[0].id : "" };
      }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Import impossible.");
    } finally { setWorking(false); }
  }

  function update(index: number, patch: Partial<NoteAssignment>) {
    setNotes(current => current.map((row, i) => i === index ? {...row, ...patch} : row));
  }

  const valid = notes.some(row => row.target !== SKIP) && notes.every(row => row.target === SKIP ||
    ((row.note.trim() || row.poste || row.secondary.length || Object.keys(row.fields).length) && (row.target === CREATE ? row.prenom.trim() && row.nom.trim() : players.some(p => p.id === row.target))));

  return <section>
    <div className={styles.heading}><h3>Importer des notes</h3>
      <button type="button" disabled={disabled} onClick={onClose}>Fermer</button></div>
    {!notes.length ? <>
      <label>Notes à coller<textarea rows={6} maxLength={35000} value={text}
        placeholder={"Prénom : observations sur le joueur"} onChange={event => setText(event.target.value)}/></label>
      <label>Ou joindre un fichier<input type="file" accept=".txt,.md,.csv,.pdf,.jpg,.jpeg,.png,.webp"
        onChange={event => setFile(event.target.files?.[0] ?? null)}/></label>
      <button type="button" className={styles.primary} disabled={disabled || (!text.trim() && !file)}
        onClick={() => void extract()}>{working ? "Lecture des notes…" : "Analyser et associer"}</button>
    </> : <>
      <p>Vérifie les associations avant d’ajouter les notes aux fiches.</p>
      {directRead && <p role="status">Notes lues ligne par ligne. Tu peux les vérifier et les importer.</p>}
      <div className={styles.form}>{notes.map((row, index) => {
        const matches = matchesFor(players, row.prenom);
        const candidates = matches.length > 1 ? matches : players;
        return <section key={index}>
          <div className={styles.heading}><strong>{[row.prenom, row.nom].filter(Boolean).join(" ") || "Joueur à identifier"}</strong></div>
          {(row.poste || row.secondary.length > 0 || Object.keys(row.fields).length > 0) && <details open>
            <summary>Données proposées pour les champs vides</summary>
            <ul>
              {Object.entries(row.fields).map(([key,value]) => <li key={key}>{noteFieldLabels[key]} · {value}</li>)}
              {row.poste && <li>Poste principal · {positionLabel(row.poste)}</li>}
              {row.secondary.length > 0 && <li>Postes secondaires · {row.secondary.map(positionLabel).join(", ")}</li>}
            </ul>
          </details>}
          <label>Observation<textarea rows={3} value={row.note} maxLength={6000} disabled={disabled}
            onChange={event => update(index, {note:event.target.value})}/></label>
          <label>{matches.length > 1 ? "Plusieurs joueurs ont ce prénom" : "Fiche associée"}
            <select value={row.target} disabled={disabled} onChange={event => update(index, {target:event.target.value})}>
              <option value="">Choisir une fiche</option>
              {candidates.map(player => <option key={player.id} value={player.id}>
                {[playerName(player), player.fields.naissance?.slice(0,4), player.fields.club].filter(Boolean).join(" · ")}
              </option>)}
              <option value={CREATE}>Créer une nouvelle fiche</option>
              <option value={SKIP}>Ignorer cette note</option>
            </select>
          </label>
          {row.target === CREATE && <div className={styles.grid}>
            <label>Prénom<input value={row.prenom} maxLength={150} disabled={disabled}
              onChange={event => update(index, {prenom:event.target.value})}/></label>
            <label>Nom<input value={row.nom} maxLength={150} disabled={disabled}
              onChange={event => update(index, {nom:event.target.value})}/></label>
          </div>}
        </section>;
      })}</div>
      <div className={styles.actions}>
        <button type="button" disabled={disabled} onClick={() => setNotes([])}>Revenir au document</button>
        <button type="button" className={styles.primary} disabled={disabled || !valid} onClick={async () => {
          setWorking(true);
          try { await onImport(notes.filter(row => row.target !== SKIP)); }
          finally { setWorking(false); }
        }}>{working ? "Bilan et enregistrement…" : "Ajouter aux fiches et faire le bilan"}</button>
      </div>
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
