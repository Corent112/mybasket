import { groups, identity, morphology, type Fields, type Player } from "./scouting-player";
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

export function mergeScoutingNotes(history: ScoutingNote[], observations: string[], date: string) {
  const keys = new Set<string>();
  const notes: ScoutingNote[] = [];
  function add(note: ScoutingNote) {
    const key = noteKey(note.text.replace(/[’‘]/g, "'").trim().replace(/(?<!\.)\.$/u, ""));
    if (!key || keys.has(key)) return false;
    keys.add(key);
    notes.push(note);
    return true;
  }
  history.forEach(add);
  const removed = history.length - notes.length;
  let added = 0;
  for (const text of observations) if (add({ text: text.trim(), date })) added++;
  return { notes, added, removed };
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

export const SCOUTING_NOTES_TEXT_LIMIT = 100_000;

export function findScoutingNotePlayers(players: Player[], label: string, surname = "") {
  const key = normalizeScoutingText(label);
  if (!key) return [];
  if (surname) {
    const full = normalizeScoutingText(label + surname);
    const reverse = normalizeScoutingText(surname + label);
    return players.filter(player => {
      const known = normalizeScoutingText((player.fields.prenom || "") + (player.fields.nom || ""));
      return known === full || known === reverse;
    });
  }
  const firstNames = players.filter(player => normalizeScoutingText(player.fields.prenom || "") === key);
  if (firstNames.length) return firstNames;
  return players.filter(player => normalizeScoutingText(player.fields.nom || "") === key);
}

export function suggestScoutingNotePlayers(players: Player[], label: string) {
  const key = normalizeScoutingText(label);
  if (key.length < 3) return [];
  return players.filter(player => {
    const first = normalizeScoutingText(player.fields.prenom || "");
    if (first.startsWith(key)) return true;
    if (Math.abs(first.length - key.length) > 1 || first[0] !== key[0]) return false;
    const [long, short] = first.length > key.length ? [first, key] : [key, first];
    if (long.length === short.length) return [...long].filter((letter, i) => letter !== short[i]).length === 1;
    return [...long].some((_, i) => long.slice(0, i) + long.slice(i + 1) === short);
  });
}

export function parseLabeledScoutingNotes(source: string, players: Player[] = []): NoteExtract[] {
  const rows: NoteExtract[] = [];
  let current: NoteExtract | undefined;
  let recognized = false;
  const header = /^([\p{L}\p{M}][\p{L}\p{M}'’.-]*(?:\s+[\p{L}\p{M}][\p{L}\p{M}'’.-]*){0,3})\s*:\s*(.*)$/u;
  const firstWord = /^([\p{L}\p{M}][\p{L}\p{M}'’-]*)(?:[ \t]+(.*))?$/u;
  const uppercaseSurname = /^([\p{Lu}][\p{L}\p{M}'’-]+)\s+([\p{Lu}][\p{Lu}\p{M}'’-]+(?:[ \t]+[\p{Lu}][\p{Lu}\p{M}'’-]+)*)\s+(.+)$/u;
  const clubHeader = /^([\p{Lu}][\p{L}\p{M}'’-]+)\s+[–—-]\s+([^–—-]+?)\s+[–—-]\s+(.+)$/u;
  const boldHeading = /^\*\*([^*]+)\*\*\s*(?::\s*)?(.*)$/u;
  const ageContext = /^(?:(?:début|fin)\s+d[’']année\s+)?(?:(?:cis|ciz|tis|tiz)\s*)?u\s*\d{1,2}\b/iu;
  const identityPattern = /^[\p{Lu}][\p{L}\p{M}'’.-]*(?:\s+[\p{Lu}][\p{L}\p{M}'’.-]*){0,3}$/u;

  function parseHeading(raw: string) {
    const cleaned = raw.trim().replace(/:\s*$/u, "").trim();
    if (ageContext.test(cleaned) || /^(?:joueurs?|équipe)\b/iu.test(cleaned)) return null;
    const number = /^(#\s*)?(\d{1,2})(?:[.)])?(?:\s+|$)/u.exec(cleaned);
    let name = number ? cleaned.slice(number[0].length).trim() : cleaned;
    const fields: Fields = {};
    if (number?.[1]) fields.maillot = number[2];
    let year = "";
    const context = /^(.*?)\s*(?:\(([^()]+)\)|\s[–—-]\s(.+))$/u.exec(name);
    if (context) {
      name = context[1].trim();
      const value = (context[2] || context[3]).trim();
      if (/^(?:19|20)\d{2}$/u.test(value)) year = value;
      else fields.club = value;
    }
    if (!name ? !number : !identityPattern.test(name)) return null;
    return { name, fields, year, numbered: Boolean(number) };
  }

  const lines = source.trim().split(/\r?\n/);
  const usesBoldHeadings = lines.some(raw => {
    const bold = boldHeading.exec(raw.trim().replace(/^[-*•]\s+/u, ""));
    return bold && parseHeading(bold[1]) !== null;
  });
  function start(label: string, note: string, fields: Fields = {}) {
    const [prenom, ...surname] = label.trim().split(/\s+/);
    current = { prenom, nom: surname.join(" "), note, fields, poste: "", secondary: [] };
    rows.push(current);
  }
  function append(line: string) {
    if (!current) start("", line);
    else current.note += (current.note ? "\n" : "") + line;
  }
  for (const raw of lines) {
    const line = raw.trim().replace(/^[-*•]\s+/u, "").replace(/<\/?u>/gi, "").trim();
    if (!line) continue;
    if (/^(?:joueurs?|équipe)\s+[^:]+:\s*$/iu.test(line)) {
      current = undefined;
      continue;
    }
    const bold = boldHeading.exec(line);
    if (bold) {
      const parsed = parseHeading(bold[1]);
      if (parsed) {
        recognized = true;
        const note = [parsed.year ? `Génération indiquée : ${parsed.year}` : "", bold[2]].filter(Boolean).join("\n");
        start(parsed.name, note, parsed.fields);
      } else append(line);
      continue;
    }
    if (ageContext.test(line)) {
      append(line);
      continue;
    }
    const labeled = /^(.+?)\s*:\s*(.*)$/u.exec(line);
    const structured = labeled && parseHeading(labeled[1]);
    if (structured && (structured.year || structured.numbered)) {
      recognized = true;
      const note = [structured.year ? `Génération indiquée : ${structured.year}` : "", labeled[2]].filter(Boolean).join("\n");
      start(structured.name, note, structured.fields);
      continue;
    }
    if (usesBoldHeadings && !/^#\s*\d/u.test(line)) {
      append(line);
      continue;
    }
    const numbered = /^#\s*(\d{1,2})\b\s*(.*)$/u.exec(line);
    if (numbered) {
      const [, maillot, remainder] = numbered;
      const named = header.exec(remainder);
      const caps = uppercaseSurname.exec(remainder);
      const fields = { maillot };
      recognized = true;
      if (named) start(named[1], named[2], fields);
      else if (caps) start(caps[1] + " " + caps[2], caps[3], fields);
      else start("", remainder.replace(/^:\s*/, ""), fields);
      continue;
    }
    const match = header.exec(line);
    if (match) {
      recognized = true;
      start(match[1], match[2]);
      continue;
    }
    const caps = uppercaseSurname.exec(line);
    if (caps) {
      recognized = true;
      start(caps[1] + " " + caps[2], caps[3]);
      continue;
    }
    const withClub = clubHeader.exec(line);
    if (withClub) {
      recognized = true;
      start(withClub[1], withClub[3], { club: withClub[2].trim() });
      continue;
    }
    const leading = firstWord.exec(line);
    if (leading && (findScoutingNotePlayers(players, leading[1]).length ||
      (!leading[2] && suggestScoutingNotePlayers(players, leading[1]).length))) {
      recognized = true;
      start(leading[1], leading[2] ?? "");
      continue;
    }
    append(line);
  }
  return recognized ? rows.map(row => ({ ...row, note: row.note.trim() })).filter(row => row.note || Object.keys(row.fields).length) : [];
}

export function unassignedScoutingNotes(text: string): NoteExtract[] {
  return (text.trim().match(/[\s\S]{1,6000}/g) ?? []).map(note => ({
    prenom: "", nom: "", note: note.trim(), fields: {}, poste: "", secondary: [],
  })).filter(row => row.note);
}

export function recapScoutingNotes(notes: string[]) {
  const recent = notes.slice(-3).map(note => {
    const compact = note.replace(/\s+/g, " ").trim();
    return "• " + (compact.length > 420 ? compact.slice(0, 417) + "…" : compact);
  });
  const title = notes.length === 1 ? "1 observation enregistrée." : `${notes.length} observations enregistrées.`;
  return [title, ...recent].join("\n");
}
