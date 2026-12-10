export type PortraitBox = { left: number; top: number; right: number; bottom: number };
export type ScoutingImportRow = {
  prenom: string; nom: string; naissance: string; club: string; maillot: string;
  taille: string; poste: string; portrait?: PortraitBox;
};

export const scoutingPostes = ["Meneur", "Arrière", "Ailier", "Ailier fort", "Pivot"];
export const normalizeScoutingText = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]/g, "");

export function normalizeScoutingRow(raw: Record<string, unknown>): ScoutingImportRow {
  const clean = (key: string) => typeof raw[key] === "string" || typeof raw[key] === "number"
    ? String(raw[key]).trim().slice(0, 150) : "";
  let date = clean("naissance");
  const french = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/.exec(date);
  if (french) date = `${french[3]}-${french[2].padStart(2, "0")}-${french[1].padStart(2, "0")}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date).toJSON()?.slice(0, 10) !== date) date = "";
  const post = normalizeScoutingText(clean("poste"));
  const postIndex = scoutingPostes.findIndex(label => normalizeScoutingText(label) === post);
  const number = clean("maillot").replace(/^#\s*/, "");
  const height = clean("taille").replace(",", ".").replace(/\s*cm$/i, "").trim();
  const box = raw.portrait as Record<string, unknown> | null;
  let portrait: PortraitBox | undefined;
  if (box && typeof box === "object") {
    const { left, top, right, bottom } = box;
    if ([left, top, right, bottom].every(v => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1) &&
        Number(right) - Number(left) >= .02 && Number(bottom) - Number(top) >= .02) {
      portrait = { left: Number(left), top: Number(top), right: Number(right), bottom: Number(bottom) };
    }
  }
  return {
    prenom: clean("prenom"), nom: clean("nom"), naissance: date, club: clean("club"),
    maillot: /^\d{1,2}$/.test(number) ? number : "",
    taille: /^\d{2,3}(?:\.\d+)?$/.test(height) && Number(height) > 0 ? height : "",
    poste: /^[1-5]$/.test(post) ? post : postIndex >= 0 ? String(postIndex + 1) : "",
    portrait,
  };
}

export function readScoutingTable(rows: unknown[][]): ScoutingImportRow[] {
  const aliases = [
    ["prenom", "firstname"], ["nom", "nomdefamille", "lastname"], ["naissance", "datedenaissance", "nele", "birthdate"],
    ["club", "clubactuel"], ["maillot", "numerodemaillot", "numero", "n"], ["taille", "taillecm", "taillecamp", "taillecampcm"],
    ["poste", "posteprincipal"],
  ];
  const keys = ["prenom", "nom", "naissance", "club", "maillot", "taille", "poste"];
  const header = rows.findIndex(row => {
    const cells = row.map(v => normalizeScoutingText(String(v ?? "")));
    return aliases[0].some(key => cells.includes(key)) && aliases[1].some(key => cells.includes(key));
  });
  if (header < 0) return [];
  const columns = rows[header].map(v => aliases.findIndex(group => group.includes(normalizeScoutingText(String(v ?? "")))));
  return rows.slice(header + 1).map(row => normalizeScoutingRow(Object.fromEntries(
    columns.flatMap((column, index) => column < 0 ? [] : [[keys[column], row[index]]])
  ))).filter(row => row.nom || row.prenom);
}
