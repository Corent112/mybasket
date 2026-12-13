"use client";

import { useRef } from "react";
import { Bold, Heading, List, ListOrdered } from "lucide-react";
import { commentBlocks } from "@/lib/scouting-comment-format";
import styles from "./PlayerScouting.module.css";

function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/u).map((part, index) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4
      ? <strong key={index}>{part.slice(2, -2)}</strong>
      : part);
}

export function FormattedScoutingComment({ value, empty }: { value: string; empty: string }) {
  const blocks = commentBlocks(value);
  if (!blocks.length) return <p className={styles.commentsEmpty}>{empty}</p>;
  return <div className={styles.commentFormatted}>{blocks.map(({ kind, lines }, index) => {
    if (kind === "heading") return <h5 key={index}>{inline(lines[0])}</h5>;
    if (kind === "text") return <p key={index} className={styles.notesText}>{inline(lines.join("\n"))}</p>;
    const ListTag = kind === "bullets" ? "ul" : "ol";
    return <ListTag key={index}>{lines.map((line, lineIndex) => <li key={lineIndex}>{inline(line)}</li>)}</ListTag>;
  })}</div>;
}

export default function ScoutingCommentEditor({ label, value, onChange }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  function format(kind: "bold" | "heading" | "bullets" | "numbers") {
    const area = input.current;
    if (!area || area.matches(":disabled")) return;
    let { selectionStart: from, selectionEnd: to } = area;
    let replacement: string;
    if (kind === "bold") {
      const selection = value.slice(from, to) || "texte";
      replacement = `**${selection}**`;
    } else {
      from = from === 0 ? 0 : value.lastIndexOf("\n", from - 1) + 1;
      const endOfLine = value.indexOf("\n", to > from && value[to - 1] === "\n" ? to - 1 : to);
      to = endOfLine < 0 ? value.length : endOfLine;
      replacement = value.slice(from, to).split("\n").map((line, index) => {
        const content = line.replace(/^(?:#{1,4}|[-*•]|\d+[.)])\s+/u, "");
        const prefix = kind === "heading" ? "## " : kind === "bullets" ? "- " : `${index + 1}. `;
        return prefix + content;
      }).join("\n");
    }
    const updated = value.slice(0, from) + replacement + value.slice(to);
    if (updated.length > Math.max(3000, value.length)) return;
    onChange(updated);
    window.requestAnimationFrame(() => {
      area.focus();
      const caret = from + replacement.length;
      area.setSelectionRange(kind === "bold" ? from + 2 : caret, kind === "bold" ? caret - 2 : caret);
    });
  }

  return <>
    <div className={styles.commentBar} role="group" aria-label={`Mise en forme · ${label}`}>
      <button type="button" onClick={() => format("bold")}><Bold size={14} aria-hidden="true"/>Gras</button>
      <button type="button" onClick={() => format("heading")}><Heading size={14} aria-hidden="true"/>Titre</button>
      <button type="button" onClick={() => format("bullets")}><List size={14} aria-hidden="true"/>Puces</button>
      <button type="button" onClick={() => format("numbers")}><ListOrdered size={14} aria-hidden="true"/>Liste numérotée</button>
    </div>
    <textarea ref={input} aria-label={label} rows={6} maxLength={Math.max(3000, value.length)}
      value={value} onChange={event => onChange(event.target.value)} />
    {value.trim() && <details className={styles.commentPreview}>
      <summary>Aperçu de la mise en forme</summary>
      <FormattedScoutingComment value={value} empty=""/>
    </details>}
  </>;
}
