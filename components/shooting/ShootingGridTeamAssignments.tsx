"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type Team = { id: string; name: string };

export default function ShootingGridTeamAssignments({ gridId, ownerId }: { gridId: string; ownerId: string }) {
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [assigned, setAssigned] = useState<string[]>([]);
  const [checked, setChecked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const db = createClient();
    async function load() {
      const owned = await db.from("teams").select("id,name").eq("user_id",ownerId)
        .or("team_type.is.null,team_type.neq.scout").order("name");
      if (owned.error) throw owned.error;
      const available: Team[] = owned.data ?? [];
      const copies = available.length ? await db.from("shooting_grids").select("team_id")
        .eq("public_source_id",gridId).eq("assignment_active",true).in("team_id", available.map(team => team.id))
        : { data: [], error: null };
      if (copies.error) throw copies.error;
      if (!active) return;
      const ids = (copies.data ?? []).map((copy: { team_id: string }) => copy.team_id);
      setAssigned(ids);
      setChecked(ids);
      setTeams(available);
    }
    void load().catch(() => { if (active) setError("Impossible de charger l’affectation aux équipes."); });
    return () => { active = false; };
  },[gridId,ownerId]);

  const add = checked.filter(id => !assigned.includes(id));
  const remove = assigned.filter(id => !checked.includes(id));

  async function save() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const { error: issue } = await createClient().rpc("update_personal_shooting_grid_assignments", {
        p_grid_id: gridId, p_add: add, p_remove: remove,
      });
      if (issue) throw issue;
      setAssigned(checked);
      setMessage("Affectations enregistrées.");
    } catch (issue) {
      setError(issue && typeof issue === "object" && "message" in issue ? String(issue.message) : "Impossible d’enregistrer les affectations.");
    } finally { setBusy(false); }
  }

  return <section className="assignments">
    <h3>Affecter à mes équipes</h3>
    {!teams && !error && <p role="status">Chargement des équipes…</p>}
    {error && <p role="alert">{error}</p>}
    {teams?.length === 0 && <p>Aucune équipe disponible.</p>}
    {Boolean(teams?.length) && <>
      <p>Coche les équipes à ajouter. Décoche une équipe pour retirer son affectation.</p>
      <div className="teams">
        {teams?.map(team => <label key={team.id}>
          <input type="checkbox" checked={checked.includes(team.id)} disabled={busy} onChange={event => {
            const selected = event.currentTarget.checked;
            setChecked(previous => selected ? [...previous,team.id] : previous.filter(id => id !== team.id));
            setMessage("");
          }}/>
          <span>{team.name}</span>
          {assigned.includes(team.id) && <small>Affectée</small>}
        </label>)}
      </div>
      <button type="button" disabled={busy || (!add.length && !remove.length)} onClick={() => void save()}>{busy ? "Enregistrement…" : "Enregistrer les affectations"}</button>
    </>}
    {message && <p role="status">{message}</p>}
    <style jsx>{`
      .assignments { border: 1px solid #eadfe2; border-radius: 12px; background: white; display: grid; gap: 10px; padding: 14px; }
      h3, p { margin: 0; }
      h3, small { color: #6b1a2c; }
      .teams { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,190px),1fr)); gap: 7px; }
      label { display: flex; align-items: center; gap: 7px; padding: 8px; background: #faf6f4; border-radius: 7px; }
      small { margin-left: auto; font-weight: 700; }
      button { justify-self: start; border: 0; border-radius: 8px; padding: 8px 12px; color: white; background: #6b1a2c; }
      button:disabled { opacity: .55; }
    `}</style>
  </section>;
}
