import type { ClubPlayer } from "@/lib/club-core";

export type ImportedLicensee = Pick<ClubPlayer, "firstName" | "lastName" | "birthdate"> &
  Partial<Pick<ClubPlayer, "category" | "gender" | "licenseNumber" | "email" | "phone" | "parentName" | "parentEmail" | "parentPhone">>;

export function normalizeLicensee(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function matchImportedLicensee(row: ImportedLicensee, players: ClubPlayer[]) {
  const license = normalizeLicensee(row.licenseNumber || "");
  const matches = players.filter(player => {
    const existing = normalizeLicensee(player.licenseNumber || "");
    if (license && existing) return license === existing;
    return player.birthdate === row.birthdate &&
      normalizeLicensee(player.firstName) === normalizeLicensee(row.firstName) &&
      normalizeLicensee(player.lastName) === normalizeLicensee(row.lastName);
  });
  if (matches.length > 1) throw new Error("Plusieurs fiches correspondent à ce licencié.");
  return matches[0];
}

export async function readLicenseeWorkbook(file: File, seasonStart: number) {
  if (file.size > 5 * 1024 * 1024) throw new Error("Le fichier Excel doit faire moins de 5 Mo.");
  const xlsx = await import("xlsx");
  const book = xlsx.read(await file.arrayBuffer(), { type: "array", cellDates: true, sheetRows: 1002 });
  const fields = {
    firstName: ["prenom", "prenomjoueur", "prenomlicencie"],
    lastName: ["nom", "nomjoueur", "nomlicencie"],
    birthdate: ["datenaissance", "datedenaissance", "naissance"],
    category: ["categorie", "categorieffbb"],
    gender: ["sexe", "genre"],
    licenseNumber: ["numerolicence", "numerodelicence", "nlicence", "licence"],
    email: ["emailjoueur", "mailjoueur", "email"],
    phone: ["telephonejoueur", "telephone"],
    parentName: ["nomparent", "responsablelegal", "nomresponsable"],
    parentEmail: ["emailparent", "mailparent", "emailresponsable", "emailresponsablelegal"],
    parentPhone: ["telephoneparent", "portableparent", "telephoneresponsable", "telephoneresponsablelegal"],
  };
  const names = Object.keys(fields) as (keyof ImportedLicensee)[];
  const tables = book.SheetNames.map(sheetName => {
    const [header, ...rows] = xlsx.utils.sheet_to_json<unknown[]>(book.Sheets[sheetName], {
      header: 1, raw: true, defval: "", blankrows: true,
    });
    const indexes = names.map(name => (header ?? []).findIndex(column => fields[name].includes(normalizeLicensee(String(column)))));
    return { rows, indexes, sheetName };
  });
  const table = tables.find(({rows,indexes}) => rows.length && !indexes.slice(0, 3).includes(-1));
  if (!table) throw new Error("Aucune feuille avec Prénom, Nom et Date de naissance.");
  const { rows, indexes, sheetName } = table;
  if (rows.length > 1000) throw new Error("La feuille doit contenir au maximum 1 000 lignes.");

  return rows.flatMap((cells, index) => {
    if (!String(cells[indexes[0]] ?? "").trim() && !String(cells[indexes[1]] ?? "").trim()) return [];
    const row = Object.fromEntries(names.flatMap((name, i) => {
      const cell = cells[indexes[i]];
      const value = cell instanceof Date && Number.isFinite(cell.getTime())
        ? cell.toISOString().slice(0, 10)
        : String(cell ?? "").trim();
      return value ? [[name, value]] : [];
    })) as ImportedLicensee;
    const value = row.birthdate ?? "";
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    const french = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/.exec(value);
    const date = iso ? value : french ? `${french[3]}-${french[2].padStart(2, "0")}-${french[1].padStart(2, "0")}` : "";
    const parsed = new Date(date);
    if (!row.firstName || !row.lastName || !date || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      throw new Error(`${sheetName}, ligne ${index + 2} : nom, prénom ou date de naissance invalide.`);
    }
    const year = Number(date.slice(0, 4));
    const age = seasonStart - year;
    const category = age <= 6 ? "U7" : age <= 8 ? "U9" : age <= 10 ? "U11" : row.category?.replace(/\s+/g, "").toUpperCase();
    return [{ ...row, birthdate: date, ...(category ? { category: category === "U5" ? "U7" : category } : {}) }];
  });
}
