"use client";

import { useRef, useState } from "react";
import { FileSpreadsheet, Upload } from "lucide-react";
import { currentClubSeason } from "@/lib/club-licensee-admin";
import styles from "./ClubLicenseeImport.module.css";
import { createClubPlayer, listClubPlayers, updateClubPlayer, type ClubTeam } from "@/lib/club-core";
import { matchImportedLicensee, normalizeLicensee, readLicenseeWorkbook, type ImportedLicensee } from "@/lib/club-licensee-import";

export default function ClubLicenseeImport({ clubId, teams, onImported }: {
  clubId: string;
  teams: ClubTeam[];
  onImported: () => Promise<void>;
}) {
  const [currentSeasonStart] = useState(() => Number(currentClubSeason().split("-")[0]));
  const [seasonStart, setSeasonStart] = useState(currentSeasonStart);
  const [excluded, setExcluded] = useState<Record<number, boolean>>({});
  const season = `${seasonStart}-${seasonStart + 1}`;
  const seasonTeams = teams.filter(team => team.season.replace(/[\s/–—]/g, "-").replace(/-+/g, "-") === season);
  const [promotions, setPromotions] = useState<Record<number, string>>({});
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<Awaited<ReturnType<typeof readLicenseeWorkbook>>>([]);
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const [playerAssignments, setPlayerAssignments] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const groupOf = (row: ImportedLicensee) => row.category || row.birthdate?.slice(0, 4) || "";
  const groups = [...new Set(rows.map(groupOf))].sort((a, b) => a.localeCompare(b, "fr", { numeric: true }));

  function defaultTeam(group: string) {
    const matching = seasonTeams.filter(team => normalizeLicensee(team.category) === normalizeLicensee(group));
    return matching.length === 1 ? matching[0].id : "";
  }

  async function read(file: File) {
    setFileName(file.name);
    setRows([]);
    setAssignments({});
    setPlayerAssignments({});
    setPromotions({});
    setExcluded({});
    setStatus("");
    setBusy(true);
    try {
      const [imported, existing] = await Promise.all([readLicenseeWorkbook(file, seasonStart), listClubPlayers(clubId)]);
      const changes: Record<number, string> = {};
      imported.forEach((row, index) => {
        const previous = matchImportedLicensee(row, existing);
        if (previous?.category && row.category &&
          normalizeLicensee(previous.category) !== normalizeLicensee(row.category)) {
          changes[index] = `${previous.category} → ${row.category}`;
        }
      });
      setPromotions(changes);
      setRows(imported);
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
      for (const [index, row] of rows.entries()) {
        if (excluded[index]) continue;
        const group = groupOf(row);
        const team = seasonTeams.find(item => item.id === (playerAssignments[index] ?? assignments[group] ?? defaultTeam(group)));
        const existing = matchImportedLicensee(row, players);
        const patch = {
          ...row,
          ...(team ? { teamId: team.id, category: row.category || team.category } : {}),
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
    <label> Saison d’inscription <select value={seasonStart} disabled={busy} onChange={event => {
      setSeasonStart(Number(event.target.value));
      setRows([]);
      setFileName("");
      setStatus("");
    }}>
      <option value={currentSeasonStart}>{currentSeasonStart}–{currentSeasonStart + 1}</option>
      <option value={currentSeasonStart + 1}>{currentSeasonStart + 1}–{currentSeasonStart + 2}</option>
    </select></label>
    {!!rows.length && <>
      <div className={styles.preview}>
        <h4>Affecter les groupes · Saison {season}</h4>
        <p>{rows.length} licencié{rows.length > 1 ? "s" : ""} détecté{rows.length > 1 ? "s" : ""}</p>
        {!!Object.keys(promotions).length && <p>{Object.keys(promotions).length} changement(s) de catégorie prévu(s) sur les fiches existantes.</p>}
        {!seasonTeams.length && <p>Aucune équipe créée pour {season}. Tu peux enregistrer les catégories et affecter les équipes plus tard.</p>}
      </div>
      <div className={styles.groups}>
        {groups.map(group => {
          const members = rows.map((row, index) => ({row, index})).filter(({row}) => groupOf(row) === group);
          const count = members.length;
          return <div key={group} className={styles.group}>
            <div className={styles.groupHeader}>
              <span className={styles.badge}>{group}</span>
              <span>{count} joueur{count > 1 ? "s" : ""}</span>
            </div>
            <select aria-label={`Équipe pour le groupe ${group}`} value={assignments[group] ?? defaultTeam(group)} disabled={busy}
              onChange={event => setAssignments(current => ({...current, [group]:event.target.value}))}>
              <option value="">Affecter plus tard</option>
              {seasonTeams.map(team => <option key={team.id} value={team.id}>{team.name} {team.season}</option>)}
            </select>
            <details className={styles.members}>
              <summary >Voir les joueurs et les affecter</summary>
              <ul >
                {members.map(({row, index}) => <li key={index}>
                  <label >
                    <span><input type="checkbox" aria-label={`Importer ${row.firstName} ${row.lastName}`} checked={!excluded[index]} disabled={busy} onChange={event => { const checked = event.target.checked; setExcluded(current => ({...current, [index]: !checked})); }} /> {row.firstName} {row.lastName}{promotions[index] && <small style={{display:"block",color:"#68172d"}}>{promotions[index]} · Fiche existante</small>}</span>
                    <select value={playerAssignments[index] ?? ""} disabled={busy || excluded[index]} onChange={event => {
                      const teamId = event.target.value;
                      setPlayerAssignments(current => {
                        const next = {...current};
                        if (teamId) next[index] = teamId;
                        else delete next[index];
                        return next;
                      });
                    }}>
                      <option value="">Suivre l’affectation du groupe</option>
                      {seasonTeams.map(team => <option key={team.id} value={team.id}>{team.name} {team.season}</option>)}
                    </select>
                  </label>
                </li>)}
              </ul>
            </details>
          </div>;
        })}
      </div>
      <div className={styles.footer}>
        <button type="button" className={styles.primary} disabled={busy || rows.every((_, index) => excluded[index])} onClick={() => void save()}>
          {busy ? "Import en cours…" : "Valider l’import"}
        </button>
      </div>
    </>}
    {status && <p className={styles.status} role="status">{status}</p>}
  </section>;
}
