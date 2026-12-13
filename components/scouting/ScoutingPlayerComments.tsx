"use client";

import { AlignLeft, ChevronDown, FileText, MessageSquare, PenLine } from "lucide-react";
import { readScoutingNotes } from "@/lib/scouting-notes";
import type { Fields } from "@/lib/scouting-player";
import styles from "./PlayerScouting.module.css";

const importDateFormat = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Paris",
});

export default function ScoutingPlayerComments({ fields, readOnly, onChange }: {
  fields: Fields;
  readOnly: boolean;
  onChange: (value: string) => void;
}) {
  const notes = readScoutingNotes(fields);
  const recap = fields.scoutingNotesSummaryMode === "recap";
  const summary = fields.scoutingNotesSummary?.trim();
  const manual = fields.synthese ?? "";
  const bullets = recap && summary ? summary.split("\n")
    .filter(line => /^•\s/u.test(line)).map(line => line.replace(/^•\s*/u, "")) : [];

  return <section className={styles.playerComments}>
    <header className={styles.commentsHeader}>
      <span className={styles.commentsIcon}><MessageSquare size={19} aria-hidden="true"/></span>
      <h3>Commentaires du joueur</h3>
      <span className={styles.commentsCount}>{notes.length} observation{notes.length === 1 ? "" : "s"}</span>
    </header>
    <div className={styles.commentsGrid}>
      <div className={styles.commentsOverview}>
        <h4><AlignLeft size={17} aria-hidden="true"/>{recap ? "Récapitulatif des observations" : "Bilan des observations"}</h4>
        {bullets.length > 0 ? <ul className={styles.commentsBullets}>
          {bullets.map((line, index) => <li key={index}>{line}</li>)}
        </ul> : summary ? <p className={styles.notesText}>{summary}</p>
          : <p className={styles.commentsEmpty}>{notes.length ? "Aucun bilan pour le moment." : "Aucune observation importée."}</p>}
      </div>
      <div className={styles.commentsManual}>
        {readOnly ? <>
          <h4><PenLine size={17} aria-hidden="true"/>Synthèse du coach</h4>
          <p className={manual.trim() ? styles.notesText : styles.commentsEmpty}>{manual.trim() || "Aucune synthèse renseignée."}</p>
        </> : <label>
          <span className={styles.commentsManualLabel}><PenLine size={17} aria-hidden="true"/>Synthèse du coach</span>
          <textarea rows={5} maxLength={3000} placeholder="Tes observations et ta conclusion…" value={manual}
            onChange={event => onChange(event.target.value)}/>
        </label>}
      </div>
    </div>
    {notes.length > 0 && <details className={styles.commentsHistory}>
      <summary>
        <FileText size={17} aria-hidden="true"/>
        <span>Notes source</span>
        <span className={styles.commentsCount}>{notes.length}</span>
        <ChevronDown size={16} className={styles.commentsChevron} aria-hidden="true"/>
      </summary>
      <ol>
        {[...notes].reverse().map((note, index) => {
          const time = new Date(note.date);
          const validDate = !Number.isNaN(time.valueOf());
          return <li key={index}>
            {validDate && <time dateTime={time.toISOString()}>Importée le {importDateFormat.format(time)}</time>}
            <p className={styles.notesText}>{note.text}</p>
          </li>;
        })}
      </ol>
    </details>}
  </section>;
}
