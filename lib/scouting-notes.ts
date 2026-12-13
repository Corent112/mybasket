import type { Fields } from "./scouting-player";

export type ScoutingNote = { text: string; date: string };
export type NoteExtract = { prenom: string; nom: string; note: string };

export function noteKey(text: string) {
  return text.normalize("NFC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("fr");
}

export function readScoutingNotes(fields: Fields): ScoutingNote[] {
  try {
    const data: unknown = JSON.parse(fields.scoutingNotes || "[]");
    return Array.isArray(data) ? data.filter(row => row && typeof row.text === "string" && typeof row.date === "string") : [];
  } catch {
    return [];
  }
}
