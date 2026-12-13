"use client";

import { AlignLeft, ChevronDown, FileText, MessageSquare, PenLine } from "lucide-react";
import { readScoutingNotes } from "@/lib/scouting-notes";
import type { Fields } from "@/lib/scouting-player";
import ScoutingCommentEditor, { FormattedScoutingComment } from "./ScoutingCommentEditor";
import styles from "./PlayerScouting.module.css";

const importDateFormat = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Paris",
});

export default function ScoutingPlayerComments({ fields, readOnly, onEdit, onChange }: {
  fields: Fields;
  readOnly: boolean;
  onEdit?: () => void;
  onChange: (key: "synthese" | "scoutingNotesEditedSummary", value: string) => void;
}) {
  const notes = readScoutingNotes(fields);
  const edited = fields.scoutingNotesEditedSummary !== undefined;
  const recap = !edited && fields.scoutingNotesSummaryMode === "recap";
  const automatic = fields.scoutingNotesSummary || "";
  const summary = edited ? fields.scoutingNotesEditedSummary
    : recap ? automatic.replace(/^\d+ observations? enregistrées?\.\s*/u, "") : automatic;
  const manual = fields.synthese ?? "";
  const overviewTitle = recap ? "Récapitulatif des observations" : "Bilan des observations";

  return <section className={styles.playerComments}>
    <header className={styles.commentsHeader}>
      <span className={styles.commentsIcon}><MessageSquare size={19} aria-hidden="true"/></span>
      <h3>Commentaires du joueur</h3>
      <span className={styles.commentsCount}>{notes.length} observation{notes.length === 1 ? "" : "s"}</span>
      {readOnly && onEdit && <button type="button" onClick={onEdit}>Modifier les commentaires</button>}
    </header>
    <div className={styles.commentsGrid}>
      <div className={styles.commentsOverview}>
        <h4><AlignLeft size={17} aria-hidden="true"/>{overviewTitle}</h4>
        {readOnly ? <FormattedScoutingComment value={summary} empty={notes.length ? "Aucun bilan pour le moment." : "Aucune observation importée."}/>
          : <ScoutingCommentEditor label={overviewTitle} value={summary}
            onChange={value => onChange("scoutingNotesEditedSummary", value)}/>}
        {edited && automatic.trim() && <details className={styles.commentPreview}>
          <summary>Voir le bilan automatique</summary>
          <FormattedScoutingComment value={automatic} empty=""/>
        </details>}
      </div>
      <div className={styles.commentsManual}>
        <h4><PenLine size={17} aria-hidden="true"/>Synthèse du coach</h4>
        {readOnly ? <FormattedScoutingComment value={manual} empty="Aucune synthèse renseignée."/>
          : <ScoutingCommentEditor label="Synthèse du coach" value={manual} onChange={value => onChange("synthese", value)}/>}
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
