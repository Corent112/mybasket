"use client";

import { useState } from "react";
import { createClubPlayer, listClubPlayers, updateClubPlayer, type ClubTeam } from "@/lib/club-core";
import { matchImportedLicensee, normalizeLicensee, readLicenseeWorkbook, type ImportedLicensee } from "@/lib/club-licensee-import";

export default function ClubLicenseeImport({ clubId, teams, onImported }: {
  clubId: string;
  teams: ClubTeam[];
  onImported: () => Promise<void>;
}) {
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
      setStatus(`${completed} ligne(s) importée(s).`);
    } catch (error) {
      setStatus(`${completed} ligne(s) enregistrée(s). ${error instanceof Error ? error.message : "Import interrompu."}`);
    } finally {
      await onImported();
      setBusy(false);
    }
  }

  return <section aria-label="Importer les licenciés" style={{display:"grid",gap:10,padding:16,border:"1px solid #eaded8",borderRadius:14,background:"#fff"}}>
    <h3 style={{margin:0,color:"#6b1a2c"}}>Importer des licenciés</h3>
    <label>Choisir un fichier Excel ou CSV <input type="file" accept=".xlsx,.xls,.csv" disabled={busy} onChange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      if (file) void read(file);
    }} /></label>
    {!!rows.length && <>
      <p>{rows.length} lignes reconnues. Affecte un groupe à une équipe ou garde ses licenciés dans la catégorie pour les répartir ensuite.</p>
      {groups.map(year => <label key={year} style={{display:"flex",gap:8}}>
        {year}
        <select value={assignments[year] ?? defaultTeam(year)} disabled={busy} onChange={event => setAssignments(current => ({...current, [year]:event.target.value}))}>
          <option value="">Garder dans la catégorie</option>
          {teams.map(team => <option key={team.id} value={team.id}>{team.name} {team.season}</option>)}
        </select>
      </label>)}
      <button type="button" disabled={busy} onClick={() => void save()}>
        {busy ? "Import en cours…" : "Importer les licenciés"}
      </button>
    </>}
    {status && <p role="status">{status}</p>}
  </section>;
}
