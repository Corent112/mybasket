import type { ClubPlayer } from "@/lib/club-core";

export type ImportedLicensee = Pick<ClubPlayer, "firstName" | "lastName" | "birthdate"> &
  Partial<Pick<ClubPlayer, "licenseNumber" | "email" | "phone" | "parentName" | "parentEmail" | "parentPhone">>;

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

export async function readLicenseeWorkbook(file: File) {
  if (file.size > 5 * 1024 * 1024) throw new Error("Le fichier Excel doit faire moins de 5 Mo.");
  const xlsx = await import("xlsx");
  const book = xlsx.read(await file.arrayBuffer(), { type: "array", sheetRows: 1002 });
  const sheet = book.Sheets[book.SheetNames[0]];
  if (!sheet) throw new Error("Aucune feuille Excel trouvée.");
  const [header, ...rows] = xlsx.utils.sheet_to_json<string[]>(sheet, {
    header: 1, raw: false, defval: "", dateNF: "yyyy-mm-dd",
  });
  if (!header || !rows.length || rows.length > 1000) throw new Error("Le fichier doit contenir entre 1 et 1 000 licenciés.");
  const columns = header.map(normalizeLicensee);
  const fields = {
    firstName: ["prenom", "prenomjoueur", "prenomlicencie"],
    lastName: ["nom", "nomjoueur", "nomlicencie"],
    birthdate: ["datenaissance", "datedenaissance", "naissance"],
    licenseNumber: ["numerolicence", "numerodelicence", "nlicence", "licence"],
    email: ["emailjoueur", "mailjoueur", "email"],
    phone: ["telephonejoueur", "telephone"],
    parentName: ["nomparent", "responsablelegal", "nomresponsable"],
    parentEmail: ["emailparent", "mailparent", "emailresponsable", "emailresponsablelegal"],
    parentPhone: ["telephoneparent", "portableparent", "telephoneresponsable", "telephoneresponsablelegal"],
  };
  const names = Object.keys(fields) as (keyof ImportedLicensee)[];
  const indexes = names.map(name => columns.findIndex(column => fields[name].includes(column)));
  if (indexes.slice(0, 3).includes(-1)) throw new Error("Colonnes requises : Prénom, Nom et Date de naissance.");

  return rows.flatMap((cells, index) => {
    if (!cells.some(cell => String(cell).trim())) return [];
    const row = Object.fromEntries(names.flatMap((name, i) => {
      const value = String(cells[indexes[i]] ?? "").trim();
      return value ? [[name, value]] : [];
    })) as ImportedLicensee;
    const value = row.birthdate ?? "";
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    const french = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/.exec(value);
    const date = iso ? value : french ? `${french[3]}-${french[2].padStart(2, "0")}-${french[1].padStart(2, "0")}` : "";
    const parsed = new Date(date);
    if (!row.firstName || !row.lastName || !date || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      throw new Error(`Ligne ${index + 2} : nom, prénom ou date de naissance invalide.`);
    }
    return [{ ...row, birthdate: date }];
  });
}
