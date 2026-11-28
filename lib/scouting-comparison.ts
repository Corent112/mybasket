import { boxOf, indicators, opponentBoxOf, ratio, type DataRow } from "./analytics/matches";
import { score } from "./scouting-report-stats";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadMatchAnalysis, loadOfficialTeamMatches } from "./analytics/load-matches";
import { loadLnbTeamStatistics } from "./lnb-statistics-client";

export const scoutingReportMetrics = [
  ["record", "Bilan", false],
  ["pointsFor", "Points marqués / match", false],
  ["pointsAgainst", "Points encaissés / match", false],
  ["ortg", "ORtg · Points marqués / 100 possessions", true],
  ["drtg", "DRtg · Points encaissés / 100 possessions", true],
  ["orb", "%OR · Rebonds offensifs disponibles", true],
  ["tov", "%BP · Ballons perdus par possession", true],
] as const;
export type ScoutPeriod = "season" | "last5";
type ScoutData = { matches: readonly DataRow[]; rows: readonly DataRow[]; actions: readonly DataRow[] };
const day = (match: DataRow) => String(match.match_date ?? match.date ?? "").slice(0, 10);

export async function loadScoutingComparison(db: SupabaseClient, team: { id: string; competitionSource?: string }) {
  const [data, fixtures, official] = await Promise.all([
    loadMatchAnalysis(db, team.id).catch(() => ({ matches: [], rows: [], actions: [] })),
    loadOfficialTeamMatches(db, team.id).catch(() => []),
    team.competitionSource === "lnb" ? loadLnbTeamStatistics(team.id).catch(() => null) : null,
  ]);
  return { data, fixtures, official };
}

export function scoutingComparisonStats(data: ScoutData, results: readonly DataRow[], period: ScoutPeriod, date?: string) {
  const reference = /^\d{4}-\d{2}-\d{2}$/.test(date ?? "") ? date! : new Date().toISOString().slice(0, 10);
  const year = Number(reference.slice(0, 4)) - (Number(reference.slice(5, 7)) < 7 ? 1 : 0);
  const start = `${year}-07-01`;
  const selected = (matches: readonly DataRow[]) => matches
    .filter(match => day(match) >= start && day(match) <= reference && score(match, "us") != null && score(match, "them") != null)
    .sort((a, b) => day(b).localeCompare(day(a)))
    .slice(0, period === "last5" ? 5 : undefined);
  const group = selected(results);
  const resultDays = new Set(group.map(day));
  const coded = selected(data.matches).filter(match => !group.length || resultDays.has(day(match)));
  const matchRows = new Map<string, DataRow[]>();
  const matchActions = new Map<string, DataRow[]>();
  for (const row of data.rows) {
    const id = String(row.match_id), rows = matchRows.get(id) ?? [];
    rows.push(row);
    matchRows.set(id, rows);
  }
  for (const action of data.actions) {
    const id = String(action.match_id), rows = matchActions.get(id) ?? [];
    rows.push(action);
    matchActions.set(id, rows);
  }
  let wins = 0, losses = 0, draws = 0, pf = 0, pa = 0;
  for (const match of group) {
    const us = score(match, "us")!, them = score(match, "them")!;
    pf += us; pa += them;
    if (us > them) wins++; else if (us < them) losses++; else draws++;
  }
  let possessions = 0, codedFor = 0, codedAgainst = 0, turnovers = 0, possessionGames = 0;
  let offRebounds = 0, availableRebounds = 0, reboundGames = 0;
  for (const match of coded) {
    const id = String(match.id);
    const box = boxOf(matchRows.get(id) ?? []);
    const opponent = opponentBoxOf(match, matchActions.get(id) ?? []);
    const estimate = indicators(box, opponent).possessions;
    if (estimate != null && estimate > 0 && box.turnovers != null) {
      possessions += estimate;
      codedFor += score(match, "us")!;
      codedAgainst += score(match, "them")!;
      turnovers += box.turnovers;
      possessionGames++;
    }
    if (box.off_reb != null && opponent.def_reb != null) {
      offRebounds += box.off_reb;
      availableRebounds += box.off_reb + opponent.def_reb;
      reboundGames++;
    }
  }
  return {
    games: group.length, possessionGames, reboundGames,
    values: {
      record: group.length ? `${wins} V · ${losses} D${draws ? ` · ${draws} N` : ""}` : null,
      pointsFor: ratio(pf, group.length), pointsAgainst: ratio(pa, group.length),
      ortg: ratio(codedFor, possessions, 100), drtg: ratio(codedAgainst, possessions, 100),
      orb: ratio(offRebounds, availableRebounds, 100), tov: ratio(turnovers, possessions, 100),
    },
  };
}

export function scoutingComparisonValue(value: string | number | null | undefined, key: string) {
  if (value == null) return "—";
  if (typeof value === "string") return value;
  return `${value.toLocaleString("fr-FR", { maximumFractionDigits: 1 })}${key === "orb" || key === "tov" ? " %" : ""}`;
}
