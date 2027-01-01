"use client";

import { useEffect, useMemo, useState } from "react";
import RadarChart from "@/components/equipes/RadarChart";
import { latestProfileRatings, profileRadar } from "@/lib/player-profile-radar";
import { createClient } from "@/lib/supabase/client";
import type { RadarCompetences } from "@/types/player";

export default function PlayerProfileRadar({ teamId, playerId, fallback }: {
  teamId: string;
  playerId: string;
  fallback?: RadarCompetences;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [scores, setScores] = useState<Partial<RadarCompetences> | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      const { data, error } = await supabase.from("player_profile_assessments")
        .select("criterion,rating,basket_ratings,character_ratings")
        .eq("team_id", teamId)
        .eq("player_id", playerId)
        .order("assessment_date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });
      if (!active) return;
      if (error) setFailed(true);
      else setScores(profileRadar(latestProfileRatings(data ?? [])));
    }
    void load();
    return () => { active = false; };
  }, [supabase, teamId, playerId]);

  if (failed) return <p className="muted" role="status">Évaluations indisponibles.</p>;
  if (!scores) return <p className="muted" role="status">Chargement des évaluations…</p>;
  if (Object.keys(scores).length > 0) {
    return <><p className="muted">Dernières notes de profilage · sur 5</p><RadarChart data={scores} max={5} /></>;
  }
  return fallback && Object.values(fallback).some(value => value > 0)
    ? <><p className="muted">Évaluation coach · sur 10</p><RadarChart data={fallback} /></>
    : <p className="muted">Ajoute des notes dans l’onglet Profilage.</p>;
}
