import { groups, identity, morphology, type Fields } from "./scouting-player";
import { normalizeScoutingRow, normalizeScoutingText } from "./scouting-roster-import";

export type ScoutingNote = { text: string; date: string };
export type NoteExtract = { prenom: string; nom: string; note: string; fields: Fields; poste: string; secondary: string[] };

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

export const noteRatingLabels = Object.fromEntries([
  ...groups.flatMap(([key, title, labels]) => labels.map((label, index) => [key + index, title + " · " + label])),
  ["niveau", "Niveau immédiat"], ["potentiel", "Potentiel à 2–3 ans"],
]);
export const noteFieldLabels = Object.fromEntries([
  ...identity.slice(2), ...morphology.map(([key,label]) => [key,label]),
  ["main", "Main forte"], ["verdict", "Verdict"], ...Object.entries(noteRatingLabels),
]);

export function normalizeNoteExtract(raw: Record<string, unknown>): NoteExtract {
  const values = raw.fields && typeof raw.fields === "object" ? raw.fields as Record<string,unknown> : {};
  const roster = normalizeScoutingRow({ ...values, prenom: raw.prenom, nom: raw.nom, poste: raw.poste });
  const fields: Fields = {};
  for (const key of ["naissance","club","maillot","taille"] as const) {
    if (roster[key]) fields[key] = roster[key];
  }
  for (const [key, unit] of [["poids","kg"], ["envergure","cm"]]) {
    const number = String(values[key] ?? "").trim().replace(",", ".").replace(new RegExp(`\\s*${unit}$`, "i"), "");
    if (/^\d{1,3}(?:\.\d{1,2})?$/.test(number) && Number(number) > 0) fields[key] = number;
  }
  const choices = [
    ...morphology.map(([key, , options]) => [key, options] as const),
    ["main", ["Droitier", "Gaucher", "Ambidextre"]],
    ["verdict", ["À revoir", "À recruter", "Ne correspond pas"]],
  ] as const;
  for (const [key, options] of choices) {
    const value = typeof values[key] === "string" ? normalizeScoutingText(values[key]) : "";
    const match = options.find(option => normalizeScoutingText(option) === value);
    if (match) fields[key] = match;
  }
  for (const key of Object.keys(noteRatingLabels)) {
    const score = String(values[key] ?? "").trim();
    if (/^[1-5](?:\s*\/\s*5)?$/.test(score)) fields[key] = score[0];
  }
  const secondary = Array.isArray(raw.secondary) ? [...new Set(raw.secondary.slice(0,5)
    .map(poste => normalizeScoutingRow({ poste }).poste).filter(post => post && post !== roster.poste))] : [];
  return { prenom: roster.prenom, nom: roster.nom, note: typeof raw.note === "string" ? raw.note.trim().slice(0,6000) : "",
    fields, poste: roster.poste, secondary };
}

export function parseLabeledScoutingNotes(source: string): NoteExtract[] {
  const rows: NoteExtract[] = [];
  let current: NoteExtract | undefined;
  const header = /^\s*(?:[-*•]\s+)?([\p{L}\p{M}][\p{L}\p{M}'’.-]*(?:\s+[\p{L}\p{M}][\p{L}\p{M}'’.-]*){0,3})\s*:\s*(.*)$/u;
  for (const line of source.trim().split(/\r?\n/)) {
    const match = header.exec(line);
    if (match) {
      const [prenom, ...surname] = match[1].trim().split(/\s+/);
      current = { prenom, nom: surname.join(" "), note: match[2], fields: {}, poste: "", secondary: [] };
      rows.push(current);
    } else if (current) {
      current.note += "\n" + line;
    } else if (line.trim()) return [];
  }
  return rows.map(row => ({ ...row, note: row.note.trim() })).filter(row => row.note);
}

export function recapScoutingNotes(notes: string[]) {
  const recent = notes.slice(-3).map(note => {
    const compact = note.replace(/\s+/g, " ").trim();
    return "• " + (compact.length > 420 ? compact.slice(0, 417) + "…" : compact);
  });
  const title = notes.length === 1 ? "1 observation enregistrée." : `${notes.length} observations enregistrées.`;
  return [title, ...recent].join("\n");
}
