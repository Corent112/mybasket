"use client";

import { useState } from "react";
import { positionLabel, playerName, type Player } from "@/lib/scouting-player";
import { findScoutingNotePlayers, noteFieldLabels, parseLabeledScoutingNotes, SCOUTING_NOTES_TEXT_LIMIT, suggestScoutingNotePlayers, unassignedScoutingNotes, type NoteExtract } from "@/lib/scouting-notes";
import styles from "./PlayerScouting.module.css";

export type NoteAssignment = NoteExtract & { target: string };
const CREATE = "new";
const SKIP = "skip";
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
  const [onlyPending, setOnlyPending] = useState(false);
  const [directRead, setDirectRead] = useState(false);
  const disabled = busy || working;

  async function extract(enrich = false) {
    setWorking(true);
    setError("");
    try {
      const body = new FormData();
      let source = text;
      if (file && /\.(txt|md|markdown|csv|tsv)$/i.test(file.name)) {
        if (file.size > 400000) throw new Error("Le fichier texte est trop long.");
        source += "\n" + await file.text();
      } else if (file) body.set("file", file);
      body.set("text", source);
      const direct = body.has("file") ? [] : parseLabeledScoutingNotes(source, players);
      if (source.length > SCOUTING_NOTES_TEXT_LIMIT) throw new Error("Le texte dépasse 100 000 caractères.");
      let extracted: NoteExtract[];
      setDirectRead(false);
      if (direct.length && !enrich) {
        extracted = direct;
        setDirectRead(true);
      } else try {
        const response = await fetch("/api/scouting/notes", {
          method: "POST", body,
          signal: AbortSignal.timeout(direct.length ? 12000 : 115000),
        });
        const data = await response.json();
        if (response.ok && typeof data.fallbackText === "string" && data.fallbackText.trim()) {
          const combined = [source.trim(), data.fallbackText.trim()].filter(Boolean).join("\n\n");
          const labeled = parseLabeledScoutingNotes(combined, players);
          extracted = labeled.length ? labeled : unassignedScoutingNotes(combined);
          setDirectRead(true);
        } else {
          if (!response.ok || !Array.isArray(data.notes) || !data.notes.length) throw new Error(data.error || "Aucune note détectée.");
          extracted = data.notes;
        }
      } catch (reason) {
        if (!direct.length && (body.has("file") || !source.trim())) throw reason;
        extracted = direct.length ? direct : unassignedScoutingNotes(source);
        setDirectRead(true);
      }
      setNotes(extracted.map(row => {
        const matches = findScoutingNotePlayers(players, row.prenom);
        return { ...row, target: matches.length === 1 ? matches[0].id : "" };
      }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Import impossible.");
    } finally { setWorking(false); }
  }

  function update(index: number, patch: Partial<NoteAssignment>) {
    setNotes(current => current.map((row, i) => i === index ? {...row, ...patch} : row));
  }

  function canImport(row: NoteAssignment) {
    if (!(row.note.trim() || row.poste || row.secondary.length || Object.keys(row.fields).length)) return false;
    return row.target === CREATE ? Boolean(row.prenom.trim() && row.nom.trim())
      : players.some(player => player.id === row.target);
  }

  const readyNotes = notes.filter(canImport);
  const pendingNotes = notes.filter(row => row.target !== SKIP && !canImport(row));

  async function importLinked() {
    if (!readyNotes.length || disabled) return;
    setWorking(true);
    setError("");
    try {
      if (!await onImport(readyNotes)) {
        setError("L’enregistrement n’a pas abouti. Consulte le message au-dessus des fiches. Tes associations sont conservées.");
        return;
      }
      if (!pendingNotes.length) onClose();
      else {
        setNotes(pendingNotes);
        setOnlyPending(false);
      }
    } finally { setWorking(false); }
  }

  return <section>
    <div className={styles.heading}><h3>Importer des notes</h3>
      <button type="button" disabled={disabled} onClick={onClose}>Fermer</button></div>
    {!notes.length ? <>
      <label>Notes à coller<textarea rows={6} maxLength={SCOUTING_NOTES_TEXT_LIMIT} value={text}
        placeholder={"Prénom : observations sur le joueur"} onChange={event => setText(event.target.value)}/></label>
      <label>Ou joindre un fichier<input type="file" accept=".txt,.md,.markdown,.csv,.tsv,.pdf,.jpg,.jpeg,.png,.webp"
        onChange={event => setFile(event.target.files?.[0] ?? null)}/></label>
      <button type="button" className={styles.primary} disabled={disabled || (!text.trim() && !file)}
        onClick={() => void extract()}>{working ? "Lecture des notes…" : "Analyser et associer"}</button>
    </> : <>
      <p>Vérifie les associations avant d’ajouter les notes aux fiches.</p>
      {directRead && <div className={styles.actions}>
        <p role="status">Notes lues directement depuis le texte.</p>
        <button type="button" disabled={disabled} onClick={() => void extract(true)}>Extraire aussi les champs avec l’IA</button>
      </div>}
      <div className={styles.noteImportBar}>
        <p role="status">{readyNotes.length} prête{readyNotes.length === 1 ? "" : "s"} · {pendingNotes.length} à lier</p>
        <div className={styles.actions}>
          <button type="button" aria-pressed={onlyPending} disabled={disabled || (!pendingNotes.length && !onlyPending)}
            onClick={() => setOnlyPending(current => !current)}>{onlyPending ? "Afficher toutes les notes" : "Afficher les notes à lier"}</button>
          <button type="button" className={styles.primary} disabled={disabled || !readyNotes.length}
            onClick={() => void importLinked()}>{working ? "Enregistrement…" : readyNotes.length ? `Importer ${readyNotes.length} note${readyNotes.length === 1 ? "" : "s"}` : "Importer les notes"}</button>
        </div>
      </div>
      {pendingNotes.length > 0 && <p>Les notes à lier restent dans l’aperçu après l’import des notes prêtes.</p>}
      <div className={styles.form}>{notes.map((row, index) => {
        if (onlyPending && !pendingNotes.includes(row)) return null;
        const matches = findScoutingNotePlayers(players, row.prenom);
        const suggested = matches.length ? matches : suggestScoutingNotePlayers(players, row.prenom);
        const suggestedIds = new Set(suggested.map(player => player.id));
        const candidates = players.filter(player => !suggestedIds.has(player.id));
        const option = (player: Player) => <option key={player.id} value={player.id}>
          {[playerName(player), player.fields.naissance?.slice(0,4), player.fields.club].filter(Boolean).join(" · ")}
        </option>;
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
              {suggested.length > 0 && <optgroup label={matches.length ? "Correspondances" : "Prénoms proches à confirmer"}>{suggested.map(option)}</optgroup>}
              {candidates.length > 0 && <optgroup label={suggested.length ? "Autres fiches" : "Fiches joueurs"}>{candidates.map(option)}</optgroup>}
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
        <button type="button" disabled={disabled} onClick={() => {setNotes([]);setOnlyPending(false);}}>Revenir au document</button>

      </div>
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
