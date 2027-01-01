"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, Check, ChevronLeft, Star } from "lucide-react";
import ShootingGridMedia from "./ShootingGridMedia";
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
  id: string; owner_id: string; catalog_only?: boolean; name: string; description: string | null; specialty: Specialty | null;
  input_mode: "fixed_attempts" | "fixed_makes"; fixed_value: number;
  court_schema_url: string | null; court_schema_data: unknown; movement_video_url: string | null;
};
type Copy = Grid & { team_id: string; public_source_id: string };
const columns = "id,owner_id,name,description,specialty,input_mode,fixed_value,court_schema_url,court_schema_data,movement_video_url";

export default function PublicShootingGrids({ ownerId, favorites = false, personalTheme = "", onOpenMine, targetTeamId, onOpenTeam }: { ownerId: string; favorites?: boolean; personalTheme?: Specialty | ""; onOpenMine?: (id: string) => Promise<void>; targetTeamId?: string; onOpenTeam?: (id: string) => Promise<void> }) {
  const [data, setData] = useState<{ teams: Team[]; grids: Grid[]; copies: Copy[] } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [starred, setStarred] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const spotRequest = useRef(0);
  const [opened, setOpened] = useState<Grid | null>(null);
  const [spots, setSpots] = useState<{ name: string; sort_order: number; target_attempts: number | null }[] | null>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [added, setAdded] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!ownerId) return;
    let active = true;
    const db = createClient();
    async function load() {
      let teamsQuery = db.from("teams").select("id,name").eq("user_id", ownerId).or("team_type.is.null,team_type.neq.scout").order("name");
      if (targetTeamId) teamsQuery = teamsQuery.eq("id", targetTeamId);
      const result = await teamsQuery;
      if (result.error) throw result.error;
      const teams: Team[] = result.data ?? [];
      const [stars, copies] = await Promise.all([
        db.from("shooting_grid_favorites").select("grid_id").eq("user_id", ownerId),
        teams.length ? db.from("shooting_grids").select(`${columns},team_id,public_source_id`).in("team_id", teams.map(team => team.id)).not("public_source_id", "is", null).eq("assignment_active",true) : Promise.resolve({ data: [], error: null }),
      ]);
      if (stars.error || copies.error) throw stars.error ?? copies.error;
      const ids = new Set<string>((stars.data ?? []).map((row: { grid_id: string }) => row.grid_id));
      let query = db.from("personal_shooting_grids").select(`${columns},catalog_only`).eq("is_published", true).order("updated_at", { ascending: false });
      if (favorites && ids.size) query = query.in("id", [...ids]);
      const catalog = favorites && !ids.size ? { data: [], error: null } : await query;
      if (catalog.error) throw catalog.error;
      if (active) {
        setStarred(ids);
        setData({ teams, grids: (catalog.data ?? []) as unknown as Grid[], copies: (copies.data ?? []) as unknown as Copy[] });
      }
    }
    void load().catch(() => { if (active) setError("Impossible de charger les grilles publiques."); });
    return () => { active = false; };
  }, [ownerId, favorites, targetTeamId]);

  async function openGrid(grid: Grid) {
    const request = ++spotRequest.current;
    setOpened(grid);
    setSpots(null);
    setChecked([]);
    setError("");
    const { data: rows, error: issue } = await createClient().from("personal_shooting_grid_rows")
      .select("name,sort_order,target_attempts").eq("grid_id", grid.id).order("sort_order");
    if (request !== spotRequest.current) return;
    if (issue) { setError("Impossible de charger les positions."); return; }
    setSpots(rows ?? []);
  }

  async function assign(gridId: string) {
    setBusy("assign");
    setError("");
    const targets = targetTeamId ? data?.teams.map(team => team.id) ?? [] : checked;
    const db = createClient();
    try {
      const results = await Promise.all(targets.map(async teamId => {
        const { data: id, error: issue } = await db.rpc("add_public_shooting_grid", { p_grid_id: gridId, p_team_id: teamId });
        return { teamId, id, issue };
      }));
      const successes = results.filter(result => !result.issue && result.id);
      setAdded(previous => ({ ...previous, ...Object.fromEntries(successes.map(result => [`${gridId}:${result.teamId}`, String(result.id)])) }));
      setChecked(previous => previous.filter(teamId => !successes.some(result => result.teamId === teamId)));
      if (successes.length < targets.length) setError(targetTeamId ? results[0]?.issue?.message || "Import impossible." : "Certaines équipes n’ont pas pu être ajoutées. Tu peux réessayer.");
      else if (targetTeamId && successes[0] && onOpenTeam) await onOpenTeam(String(successes[0].id));
    } catch { setError("Impossible d’affecter cette grille."); }
    finally { setBusy(""); }
  }

  async function toggleFavorite(gridId: string) {
    if (busy) return;
    const removing = starred.has(gridId);
    setBusy("favorite");
    setError("");
    try {
      const table = createClient().from("shooting_grid_favorites");
      const { error: issue } = removing
        ? await table.delete().eq("user_id",ownerId).eq("grid_id",gridId)
        : await table.upsert({ user_id:ownerId, grid_id:gridId }, { onConflict:"user_id,grid_id", ignoreDuplicates:true });
      if (issue) throw issue;
      setStarred(previous => {
        const next = new Set(previous);
        if (removing) next.delete(gridId);
        else next.add(gridId);
        return next;
      });
    } catch { setError("Impossible de modifier ce favori."); }
    finally { setBusy(""); }
  }

  function favoriteButton(grid: Grid) {
    const isStarred = starred.has(grid.id);
    const label = isStarred ? "Retirer des favoris" : "Ajouter à mes grilles de tir";
    return <button type="button" className="favorite-star" title={label} aria-label={`${label} · ${grid.name}`}
      aria-pressed={isStarred} disabled={Boolean(busy)} onClick={() => void toggleFavorite(grid.id)}>
      <Star size={20} aria-hidden="true" fill={isStarred ? "currentColor" : "none"} />
    </button>;
  }

  async function openPersonalCopy(grid: Grid) {
    if (!onOpenMine) return;
    setBusy("copy");
    setError("");
    try {
      if (grid.owner_id === ownerId) {
        await onOpenMine(grid.id);
        return;
      }
      if (!spots?.length) throw new Error("Cette grille ne contient aucune position à copier.");
      const db = createClient();
      const { id: _source, owner_id: _author, catalog_only: _origin, ...definition } = grid;
      const { data: copy, error: issue } = await db.from("personal_shooting_grids").insert({
        ...definition, owner_id: ownerId, description: grid.description ?? "", is_published: false,
      }).select("id").single();
      if (issue) throw issue;
      const { error: copyError } = await db.from("personal_shooting_grid_rows").insert(spots.map(spot => ({ ...spot, grid_id: copy.id })));
      if (copyError) {
        await db.from("personal_shooting_grids").delete().eq("id", copy.id);
        throw copyError;
      }
      await onOpenMine(copy.id);
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Impossible d’ajouter la grille à tes modèles."); }
    finally { setBusy(""); }
  }

  if (!data) return error ? <p role="alert">{error}</p> : favorites ? null : <p role="status">Chargement des grilles…</p>;
  const selectedTheme = favorites ? personalTheme : filter;
  const items = (favorites
    ? data.grids.filter(grid => (grid.owner_id !== ownerId || grid.catalog_only) && starred.has(grid.id))
    : data.grids).filter(grid => !selectedTheme || grid.specialty === selectedTheme);
  const objective = (grid: Grid) => `${grid.fixed_value} ${grid.input_mode === "fixed_makes" ? "paniers à marquer" : "tirs à tenter"} par position`;
  const teamGridUrl = (teamId: string, gridId: string) => `/equipes/${encodeURIComponent(teamId)}?tab=shooting&shootingGrid=${encodeURIComponent(gridId)}#shooting-grid-tool`;
  if (favorites && !items.length && !opened) return null;
  return <section className="public-grids">
    {error && <p role="alert">{error}</p>}
    {opened ? <div className="grid-detail">
      <div className="detail-actions">
      <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => {spotRequest.current++; setOpened(null); setError("");}}><ChevronLeft size={16}/> Toutes les grilles</button>
      <div className="detail-actions">{favoriteButton(opened)}
      {onOpenMine && <button type="button" disabled={Boolean(busy) || (opened.owner_id !== ownerId && !spots?.length)} onClick={() => void openPersonalCopy(opened)}>
        {opened.owner_id === ownerId ? "Modifier ma grille" : "Créer une copie modifiable"}
      </button>}</div>
      </div>
      <header>
        {opened.specialty && <small className="theme-tag">{specialties[opened.specialty]}</small>}
        <h3>{opened.name}</h3>
        <p>{objective(opened)}</p>
      </header>
      {opened.description && <p>{opened.description}</p>}
      {shootingGridImages(opened).length || opened.movement_video_url ? <ShootingGridMedia grid={opened} /> : <p>Aucun schéma publié pour cette grille.</p>}
      <section aria-label="Positions de tir">
        <h4>Positions de tir</h4>
        {!spots ? <p>{error ? "Positions indisponibles." : "Chargement des positions…"}</p> : spots.length ? <ol className="spots">{spots.map((spot, index) => <li key={index}>{spot.name}</li>)}</ol> : <p>Aucune position renseignée.</p>}
      </section>
      <fieldset disabled={Boolean(busy)}>
        <legend>{targetTeamId ? "Importer dans cette équipe" : "Affecter à mes équipes"}</legend>
        {data.teams.length ? <div className="team-list">{data.teams.map(team => {
          const copy = added[`${opened.id}:${team.id}`] ?? data.copies.find(item => item.public_source_id === opened.id && item.team_id === team.id)?.id;
          return <div key={team.id} className="team-option">
            {copy ? <><span><Check size={16} aria-hidden="true"/> {team.name}</span>{onOpenTeam ? <button type="button" className="secondary" onClick={() => void onOpenTeam(copy).catch(() => setError("Impossible d’ouvrir la grille."))}>Ouvrir</button> : <a href={teamGridUrl(team.id, copy)}>Ouvrir</a>}</> :
              targetTeamId ? <button type="button" onClick={() => void assign(opened.id)}>{busy === "assign" ? "Import…" : "Importer dans " + team.name}</button> :
              <label><input type="checkbox" checked={checked.includes(team.id)} onChange={event => {
                const isChecked = event.currentTarget.checked;
                setChecked(previous => isChecked ? [...previous, team.id] : previous.filter(id => id !== team.id));
              }}/> {team.name}</label>}
          </div>;
        })}</div> : <p>Aucune équipe disponible.</p>}
        {!targetTeamId && <button type="button" disabled={!checked.length || Boolean(busy)} onClick={() => void assign(opened.id)}>{busy === "assign" ? "Affectation en cours…" : "Affecter aux équipes cochées"}</button>}
      </fieldset>
    </div> : <>
      {favorites ? <h3>Favoris</h3> : <ShootingThemePills value={filter} onChange={setFilter} filter />}
      {!items.length && <p>Aucune grille publique pour ce filtre.</p>}
      <div className="grid-list">
        {items.map(grid => {
          const images = shootingGridImages(grid);
          return <article key={grid.id}>
            <div className="card-heading">
              <h4>{grid.name}</h4>
              {favoriteButton(grid)}
            </div>
            {grid.specialty && <small className="theme-tag">{specialties[grid.specialty]}</small>}
            <p className="description">{grid.description || "Aucune consigne"}</p>
            <ShootingGridMedia compact grid={{court_schema_url:grid.court_schema_url,court_schema_data:grid.court_schema_data}} />
            <small className="description">{images.length} schéma{images.length > 1 ? "s" : ""}{grid.movement_video_url ? " · 1 vidéo" : ""}</small>
            <button type="button" className="card-action" onClick={() => void openGrid(grid)}><BookOpen size={16}/> Ouvrir la grille</button>
          </article>;
        })}
      </div>
    </>}
    <style jsx>{`
      .public-grids, .grid-detail { display: grid; gap: 12px; }
      .detail-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
      .grid-list { display: grid; }
      article, .grid-detail { border: 1px solid #eadfe2; border-radius: 14px; overflow: hidden; background: white; }
      article { display: flex; flex-direction: column; min-width: 0; padding: 18px; border-radius: 16px; }
      .grid-list { grid-template-columns: repeat(auto-fill,minmax(min(100%,265px),1fr)); gap: 18px; }
      .card-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
      .card-heading h4 { font-size: 21px; overflow-wrap: anywhere; }
      .description { color: #756760; font-size: 12px; margin-bottom: 8px; }
      .card-action { margin-top: auto; width: 100%; justify-content: center; }
      .detail-actions .favorite-star, .card-heading .favorite-star { padding: 4px; background: transparent; color: #805406; }
      .theme-tag { align-self: flex-start; margin-bottom: 6px; }
      .grid-detail { padding: 16px; }
      h3, h4, p { margin: 0; }
      h3, h4, small, a { color: #6b1a2c; }
      .theme-tag { display: inline-block; justify-self: start; border-radius: 999px; padding: 3px 9px; background: #f7eee2; font-weight: 800; }
      button { display: inline-flex; gap: 5px; align-items: center; justify-self: start; border: 0; border-radius: 8px; padding: 8px 12px; color: white; background: #6b1a2c; cursor: pointer; }
      button.secondary { background: white; color: #6b1a2c; border: 1px solid #eadfe2; }
      button:disabled { opacity: .55; cursor: default; }
      fieldset { display: grid; gap: 10px; min-width: 0; border: 1px solid #eadfe2; border-radius: 10px; padding: 12px; }
      legend { padding: 0 6px; font-weight: 800; color: #6b1a2c; }
      .team-list, .spots { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,185px),1fr)); gap: 7px; }
      .spots { padding-left: 22px; }
      .team-option { display: flex; justify-content: space-between; align-items: center; gap: 5px; padding: 7px; background: #faf6f4; border-radius: 7px; }
      .team-option label, .team-option span { display: inline-flex; align-items: center; gap: 5px; }
    `}</style>
  </section>;
}
