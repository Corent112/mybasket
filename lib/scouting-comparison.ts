import { boxOf, indicators, opponentBoxOf, ratio, type DataRow } from "./analytics/matches";
import { score, type ScoutingStats } from "./scouting-report-stats";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadMatchAnalysis, loadOfficialTeamMatches } from "./analytics/load-matches";
import { loadLnbTeamStatistics } from "./lnb-statistics-client";

export const scoutingReportMetrics = [
  ["record", "Bilan", false],
  ["pointsFor", "Points marqués / match", false],
  ["pointsAgainst", "Points encaissés / match", false],
  ["pace", "Possessions estimées / match", true],
  ["ortg", "ORtg · Points marqués / 100 possessions", true],
  ["drtg", "DRtg · Points encaissés / 100 possessions", true],
  ["net", "Net Rating · Différentiel / 100 possessions", true],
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

export function scoutingComparisonStats(data: ScoutData, results: readonly DataRow[], period: ScoutPeriod, date?: string, seasonStats?: ScoutingStats) {
  const reference = /^\d{4}-\d{2}-\d{2}$/.test(date ?? "") ? date! : new Date().toISOString().slice(0, 10);
  const year = Number(reference.slice(0, 4)) - (Number(reference.slice(5, 7)) < 7 ? 1 : 0);
  const start = `${year}-07-01`;
  const selected = (matches: readonly DataRow[]) => matches
    .filter(match => day(match) >= start && day(match) <= reference && score(match, "us") != null && score(match, "them") != null)
    .sort((a, b) => day(b).localeCompare(day(a)))
    .slice(0, period === "last5" ? 5 : undefined);
  const group = selected(results);
  const allCoded = data.matches.filter(match => day(match) >= start && day(match) <= reference);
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
  const seasonTov = seasonStats?.to;
  const seasonPace = seasonStats && [seasonStats.p2a, seasonStats.p3a, seasonStats.fta, seasonStats.off, seasonTov]
    .every(value => value != null)
    ? seasonStats.p2a! + seasonStats.p3a! + 0.44 * seasonStats.fta! - seasonStats.off! + seasonTov!
    : null;
  let possessions = 0, codedFor = 0, codedAgainst = 0, turnovers = 0, possessionGames = 0, extrapolated = 0;
  let offRebounds = 0, availableRebounds = 0, reboundGames = 0;
  const observations: { win: boolean; pace: number; tov: number; efg: number | null; orb: number | null }[] = [];
  for (const match of group) {
    const us = score(match, "us")!, them = score(match, "them")!;
    const candidates = allCoded.filter(item => day(item) === day(match) && score(item, "us") === us && score(item, "them") === them);
    const coded = candidates.find(item => item.id === match.id) ?? (candidates.length === 1 ? candidates[0] : undefined);
    const rows = coded ? matchRows.get(String(coded.id)) ?? [] : [];
    const box = boxOf(rows.filter(row => row.present !== false));
    const opponent = opponentBoxOf(coded ?? match, coded ? matchActions.get(String(coded.id)) ?? [] : []);
    const estimate = indicators(box, opponent).possessions;
    const measured = estimate != null && estimate > 0 && box.turnovers != null;
    const matchPace = measured ? estimate : seasonPace;
    const matchTov = measured ? box.turnovers : seasonTov;
    if (matchPace != null && matchPace > 0) {
      possessions += matchPace;
      codedFor += us;
      codedAgainst += them;
      turnovers += matchTov ?? 0;
      possessionGames++;
      if (!measured) extrapolated++;
    }
    const orb = box.off_reb != null && opponent.def_reb != null
      ? ratio(box.off_reb, box.off_reb + opponent.def_reb, 100) : null;
    if (orb != null) {
      offRebounds += box.off_reb!;
      availableRebounds += box.off_reb! + opponent.def_reb!;
      reboundGames++;
    }
    if (measured && us !== them) {
      observations.push({ win: us > them, pace: estimate, tov: 100 * box.turnovers! / estimate,
        efg: box.p2m != null && box.p3m != null && box.p2a != null && box.p3a != null
          ? ratio(box.p2m + 1.5 * box.p3m, box.p2a + box.p3a, 100) : null, orb });
    }
  }
  const insights = ([
    ["pace", "Possessions", 4, ""], ["tov", "Ballons perdus par possession", 3, " %"],
    ["efg", "Adresse effective (eFG %)", 5, " %"], ["orb", "Rebonds offensifs (%OR)", 5, " %"],
  ] as const).flatMap(([key, label, threshold, unit]) => {
    const sample = observations.filter(row => row[key] != null);
    const wins = sample.filter(row => row.win), losses = sample.filter(row => !row.win);
    if (wins.length < 3 || losses.length < 3 || sample.length < 8) return [];
    const average = (rows: typeof sample) => rows.reduce((sum, row) => sum + row[key]!, 0) / rows.length;
    const won = average(wins), lost = average(losses);
    const mean = average(sample);
    const deviation = Math.sqrt(sample.reduce((sum, row) => sum + (row[key]! - mean) ** 2, 0) / sample.length);
    const correlation = deviation > 0 ? (won - lost) / deviation * Math.sqrt(wins.length * losses.length) / sample.length : 0;
    if (Math.abs(won - lost) < threshold || Math.abs(correlation) < 0.55) return [];
    return [{ key, label, wins: wins.length, losses: losses.length,
      won: scoutingComparisonValue(won, "") + unit, lost: scoutingComparisonValue(lost, "") + unit }];
  });
  return {
    games: group.length, possessionGames, reboundGames, extrapolated, insights,
    values: {
      record: group.length ? `${wins} V · ${losses} D${draws ? ` · ${draws} N` : ""}` : null,
      pointsFor: ratio(pf, group.length), pointsAgainst: ratio(pa, group.length),
      pace: ratio(possessions, possessionGames), net: ratio(codedFor - codedAgainst, possessions, 100),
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
