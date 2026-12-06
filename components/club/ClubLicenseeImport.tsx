"use client";

import { useRef, useState } from "react";
import { FileSpreadsheet, Upload } from "lucide-react";
import styles from "./ClubLicenseeImport.module.css";
import { createClubPlayer, listClubPlayers, updateClubPlayer, type ClubTeam } from "@/lib/club-core";
import { matchImportedLicensee, normalizeLicensee, readLicenseeWorkbook, type ImportedLicensee } from "@/lib/club-licensee-import";

export default function ClubLicenseeImport({ clubId, teams, onImported }: {
  clubId: string;
  teams: ClubTeam[];
  onImported: () => Promise<void>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<Awaited<ReturnType<typeof readLicenseeWorkbook>>>([]);
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const groupOf = (row: ImportedLicensee) => row.category || row.birthdate?.slice(0, 4) || "";
  const groups = [...new Set(rows.map(groupOf))].sort();

  function defaultTeam(group: string) {
    const matching = teams.filter(team => normalizeLicensee(team.category) === normalizeLicensee(group));
    return matching.length === 1 ? matching[0].id : "";
  }

  async function read(file: File) {
    setFileName(file.name);
    setRows([]);
    setAssignments({});
    setStatus("");
    setBusy(true);
    try {
      setRows(await readLicenseeWorkbook(file));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Lecture du fichier impossible.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    let completed = 0;
    try {
      const players = await listClubPlayers(clubId);
      for (const row of rows) {
        const group = groupOf(row);
        const team = teams.find(item => item.id === (assignments[group] ?? defaultTeam(group)));
        const existing = matchImportedLicensee(row, players);
        const patch = {
          ...row,
          ...(team ? { teamId: team.id, category: team.category } : {}),
        };
        const player = existing ? await updateClubPlayer(existing.id, patch) : await createClubPlayer(clubId, patch);
        if (existing) players[players.indexOf(existing)] = player;
        else players.push(player);
        completed++;
      }
      setRows([]);
      setFileName("");
      setStatus(`${completed} ligne(s) importée(s).`);
    } catch (error) {
      setStatus(`${completed} ligne(s) enregistrée(s). ${error instanceof Error ? error.message : "Import interrompu."}`);
    } finally {
      await onImported();
      setBusy(false);
    }
  }

  return <section aria-labelledby="licensee-import-title" className={styles.panel}>
    <header className={styles.header}>
      <span className={styles.icon}><FileSpreadsheet size={22} aria-hidden="true" /></span>
      <div>
        <h3 id="licensee-import-title">Importer des licenciés</h3>
        <p title={fileName || undefined}>{fileName || "Excel (.xlsx, .xls) ou CSV"}</p>
      </div>
      <input ref={inputRef} type="file" accept=".xlsx,.xls,.csv" hidden onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) void read(file);
      }} />
      <button type="button" className={styles.secondary} disabled={busy} onClick={() => inputRef.current?.click()}>
        <Upload size={15} aria-hidden="true" />
        {fileName ? "Changer de fichier" : "Choisir un fichier"}
      </button>
    </header>
    {!!rows.length && <>
      <div className={styles.preview}>
        <h4>Affecter les groupes</h4>
        <p>{rows.length} licencié{rows.length > 1 ? "s" : ""} détecté{rows.length > 1 ? "s" : ""}</p>
      </div>
      <div className={styles.groups}>
        {groups.map(group => {
          const count = rows.filter(row => groupOf(row) === group).length;
          return <div key={group} className={styles.group}>
            <div className={styles.groupHeader}>
              <span className={styles.badge}>{group}</span>
              <span>{count} joueur{count > 1 ? "s" : ""}</span>
            </div>
            <select aria-label={`Équipe pour le groupe ${group}`} value={assignments[group] ?? defaultTeam(group)} disabled={busy}
              onChange={event => setAssignments(current => ({...current, [group]:event.target.value}))}>
              <option value="">Affecter plus tard</option>
              {teams.map(team => <option key={team.id} value={team.id}>{team.name} {team.season}</option>)}
            </select>
          </div>;
        })}
      </div>
      <div className={styles.footer}>
        <button type="button" className={styles.primary} disabled={busy} onClick={() => void save()}>
          {busy ? "Import en cours…" : "Valider l’import"}
        </button>
      </div>
    </>}
    {status && <p className={styles.status} role="status">{status}</p>}
  </section>;
}
