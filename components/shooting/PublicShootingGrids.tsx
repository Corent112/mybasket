"use client";

import { useEffect, useState } from "react";
import SchemaPreview from "@/components/library/SchemaPreview";
import { shootingGridImages } from "@/lib/shooting-grid-media";
import { createClient } from "@/lib/supabase/client";

export const specialties = { interieur: "Intérieur", exterieur: "Extérieur" } as const;
export type Specialty = keyof typeof specialties;
export function ShootingThemePills({ value, onChange, filter = false }: {
  value: string;
  onChange: (value: Specialty | "") => void;
  filter?: boolean;
}) {
  const options = [["", filter ? "Tous" : "Sans thème"], ...Object.entries(specialties)] as [Specialty | "", string][];
  return <div role="group" aria-label={filter ? "Filtrer par thème" : "Thème spécifique"} style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
    {options.map(([key, title]) => <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
      style={{ borderRadius: 999, border: "1px solid #6b1a2c", padding: "7px 12px", fontWeight: 800, cursor: "pointer", background: value === key ? "#6b1a2c" : "#fff", color: value === key ? "#fff" : "#6b1a2c" }}>{title}</button>)}
  </div>;
}

type Team = { id: string; name: string };
type Grid = {
  id: string; name: string; description: string | null; specialty: Specialty | null;
  input_mode: "fixed_attempts" | "fixed_makes"; fixed_value: number;
  court_schema_url: string | null; court_schema_data: unknown; movement_video_url: string | null;
};
type Copy = Grid & { team_id: string; public_source_id: string };
const columns = "id,name,description,specialty,input_mode,fixed_value,court_schema_url,court_schema_data,movement_video_url";

export default function PublicShootingGrids({ ownerId, favorites = false }: { ownerId: string; favorites?: boolean }) {
  const [data, setData] = useState<{ teams: Team[]; grids: Grid[]; copies: Copy[] } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [added, setAdded] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!ownerId) return;
    let active = true;
    const db = createClient();
    async function load() {
      const result = await db.from("teams").select("id,name").eq("user_id", ownerId).or("team_type.is.null,team_type.neq.scout").order("name");
      if (result.error) throw result.error;
      const teams: Team[] = result.data ?? [];
      const [catalog, copies] = await Promise.all([
        favorites ? Promise.resolve({ data: [], error: null }) : db.from("personal_shooting_grids").select(columns).eq("is_published", true).order("updated_at", { ascending: false }),
        teams.length ? db.from("shooting_grids").select(`${columns},team_id,public_source_id`).in("team_id", teams.map(team => team.id)).not("public_source_id", "is", null) : Promise.resolve({ data: [], error: null }),
      ]);
      if (catalog.error || copies.error) throw catalog.error ?? copies.error;
      if (active) setData({ teams, grids: (catalog.data ?? []) as unknown as Grid[], copies: (copies.data ?? []) as unknown as Copy[] });
    }
    void load().catch(() => { if (active) setError("Impossible de charger les grilles publiques."); });
    return () => { active = false; };
  }, [ownerId, favorites]);

  async function assign(gridId: string, teamId: string) {
    setBusy(gridId);
    setError("");
    try {
      const { data: id, error: issue } = await createClient().rpc("add_public_shooting_grid", { p_grid_id: gridId, p_team_id: teamId });
      if (issue) throw issue;
      setAdded(previous => ({ ...previous, [`${gridId}:${teamId}`]: String(id) }));
    } catch (issue) {
      setError(issue && typeof issue === "object" && "message" in issue ? String(issue.message) : "Impossible d’ajouter cette grille.");
    } finally { setBusy(""); }
  }

  if (!data) return error ? <p role="alert">{error}</p> : favorites ? null : <p role="status">Chargement des grilles…</p>;
  const items = favorites ? data.copies : data.grids.filter(grid => !filter || grid.specialty === filter);
  if (favorites && !items.length) return null;
  return <section className="public-grids">
    {favorites ? <h3>Grilles publiques ajoutées à mes équipes</h3> : <ShootingThemePills value={filter} onChange={setFilter} filter />}
    {error && <p role="alert">{error}</p>}
    {!items.length && <p>Aucune grille publique pour ce filtre.</p>}
    <div className="grid-list">
      {items.map(grid => {
        const teamId = "team_id" in grid ? (grid as Copy).team_id : selected[grid.id] ?? (data.teams.length === 1 ? data.teams[0].id : "");
        const copyId = favorites ? grid.id : added[`${grid.id}:${teamId}`] ?? data.copies.find(copy => copy.public_source_id === grid.id && copy.team_id === teamId)?.id;
        const url = `/equipes/${encodeURIComponent(teamId)}?tab=shooting&shootingGrid=${encodeURIComponent(copyId ?? "")}#shooting-grid-tool`;
        return <article key={grid.id}>
          <div className="preview"><SchemaPreview images={shootingGridImages(grid)} video={grid.movement_video_url ?? undefined} alt={grid.name} /></div>
          <div className="info">
            {grid.specialty && <small className="theme-tag">{specialties[grid.specialty]}</small>}
            <h4>{grid.name}</h4>
            {grid.description && <p>{grid.description}</p>}
            <p>{grid.fixed_value} {grid.input_mode === "fixed_makes" ? "paniers à marquer" : "tirs à tenter"} par position</p>
            {favorites ? <span>{data.teams.find(team => team.id === teamId)?.name}</span> : <label>Équipe <select value={teamId} onChange={event => setSelected(previous => ({ ...previous, [grid.id]: event.target.value }))}>
              <option value="">{data.teams.length ? "Choisir une équipe" : "Aucune équipe disponible"}</option>
              {data.teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
            </select></label>}
            {copyId ? <a href={url}>{favorites ? "Ouvrir dans l’équipe" : "Ajoutée · ouvrir dans l’équipe"}</a> : <button type="button" disabled={!teamId || Boolean(busy)} onClick={() => void assign(grid.id, teamId)}>{busy === grid.id ? "Ajout en cours…" : "Ajouter à l’équipe"}</button>}
          </div>
        </article>;
      })}
    </div>
    <style jsx>{`
      .public-grids, .info { display: grid; gap: 10px; }
      .grid-list { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,250px),1fr)); gap: 14px; }
      article { border: 1px solid #eadfe2; border-radius: 14px; overflow: hidden; background: white; }
      .preview { height: 150px; background: #fbf7f3; }
      .info { padding: 14px; }
      h3, h4, p { margin: 0; }
      h3, h4, small, a { color: #6b1a2c; }
      .theme-tag { justify-self: start; border-radius: 999px; padding: 3px 9px; background: #f7eee2; font-weight: 800; }
      select { max-width: 100%; padding: 5px 8px; }
      button { justify-self: start; border: 0; border-radius: 8px; padding: 8px 12px; color: white; background: #6b1a2c; }
      button:disabled { opacity: .55; }
    `}</style>
  </section>;
}
