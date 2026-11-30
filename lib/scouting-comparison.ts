import { boxOf, indicators, opponentBoxOf, ratio, sumKnown, type DataRow } from "./analytics/matches";
import { score, scoutingSeasonRates, type ScoutingStats } from "./scouting-report-stats";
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
  ["efg", "eFG % · Adresse effective", true],
  ["ts", "TS % · Adresse réelle", true],
  ["ftr", "LF réussis / tirs tentés", true],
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
    team.competitionSource === "lnb" ? loadLnbTeamStatistics(team.id, false, true).catch(() => null) : null,
  ]);
  return { data, fixtures, official };
}

export function scoutingComparisonStats(data: ScoutData, results: readonly DataRow[], period: ScoutPeriod, date?: string, seasonStats?: ScoutingStats, official?: DataRow | null) {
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
  const lnbRows = new Map<string, Map<string, DataRow>>();
  for (const row of (Array.isArray(official?.gameRows) ? official.gameRows : [])) {
    const id = String(row.match_id);
    const players = lnbRows.get(id) ?? new Map<string, DataRow>();
    players.set(String(row.player_id), row);
    lnbRows.set(id, players);
  }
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
  const seasonPace = seasonStats ? scoutingSeasonRates(seasonStats).pace : null;
  let possessions = 0, codedFor = 0, codedAgainst = 0, turnovers = 0, possessionGames = 0, extrapolated = 0;
  let offRebounds = 0, availableRebounds = 0, reboundGames = 0;
  let efgMade = 0, efgAttempts = 0, tsPoints = 0, tsAttempts = 0, freeThrowsMade = 0, freeThrowAttemptsBasis = 0;
  const games = [];
  const observations: { stl: number | null; blk: number | null; pf: number | null; fpf: number | null; two: number | null; three: number | null; free: number | null; reb: number | null; ast: number | null; assistShare: number | null; offReb: number | null; defReb: number | null; lostBalls: number | null; win: boolean; pace: number | null; tov: number | null; efg: number | null; orb: number | null; for: number; against: number; ftr: number | null }[] = [];
  for (const match of group) {
    const us = score(match, "us")!, them = score(match, "them")!;
    const candidates = allCoded.filter(item => day(item) === day(match) && score(item, "us") === us && score(item, "them") === them);
    const coded = candidates.find(item => item.id === match.id) ?? (candidates.length === 1 ? candidates[0] : undefined);
    const rows = coded ? matchRows.get(String(coded.id)) ?? [] : [];
    const officialId = match.source_match_key?.match(/^lnb:[^:]+:[^:]+:(\d+)$/)?.[1];
    const published = officialId ? [...(lnbRows.get(officialId)?.values() ?? [])] : [];
    const officialBox = boxOf(published);
    const localBox = boxOf(rows);
    const hasOfficialBox = officialBox.pts === us && published.length > 0;
    const box = hasOfficialBox
      ? Object.fromEntries(Object.entries(officialBox).map(([key, value]) => [key, localBox[key as keyof typeof localBox] ?? value])) as typeof localBox
      : localBox;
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
    const attempts = box.p2a != null && box.p3a != null ? box.p2a + box.p3a : null;
    const efg = box.p2m != null && box.p3m != null ? ratio(box.p2m + 1.5 * box.p3m, attempts, 100) : null;
    const ftr = ratio(box.ftm, attempts, 100);
    if (attempts != null) {
      if (box.p2m != null && box.p3m != null) {
        efgMade += box.p2m + 1.5 * box.p3m;
        efgAttempts += attempts;
      }
      if (box.fta != null) {
        tsPoints += us;
        tsAttempts += 2 * (attempts + .44 * box.fta);
      }
      if (box.ftm != null) {
        freeThrowsMade += box.ftm;
        freeThrowAttemptsBasis += attempts;
      }
    }
    const tov = box.turnovers != null && attempts != null && box.fta != null
      ? ratio(box.turnovers, attempts + .44 * box.fta + box.turnovers, 100) : null;
    if (us !== them) {
      const made = box.p2m != null && box.p3m != null ? box.p2m + box.p3m : null;
      const detailedStat = (key: string) => sumKnown(rows.filter(row => row.present !== false), key)
        ?? (hasOfficialBox ? sumKnown(published, key) : null);
      observations.push({ stl: detailedStat("stl"), blk: detailedStat("blk"), pf: detailedStat("pf"), fpf: detailedStat("fpf"), win: us > them, pace: measured ? estimate : null, tov, efg, orb, ftr,
        two: ratio(box.p2m, box.p2a, 100), three: ratio(box.p3m, box.p3a, 100), free: ratio(box.ftm, box.fta, 100),
        reb: box.off_reb != null && box.def_reb != null ? box.off_reb + box.def_reb : null,
        ast: box.ast, assistShare: ratio(box.ast, made, 100), offReb: box.off_reb, defReb: box.def_reb,
        lostBalls: box.turnovers, for: us, against: them });
    }
    games.push({ date: day(match), opponent: String(match.opponent ?? match.opponent_name ?? ""), us, them,
      possessions: matchPace, extrapolated: !measured && matchPace != null, ortg: ratio(us, matchPace, 100), drtg: ratio(them, matchPace, 100) });
  }
  const fga = seasonStats?.p2a != null && seasonStats.p3a != null ? seasonStats.p2a + seasonStats.p3a : null;
  const shotTotals = period === "season" && seasonStats ? {
    efg: seasonStats.p2m != null && seasonStats.p3m != null ? ratio(seasonStats.p2m + 1.5 * seasonStats.p3m, fga, 100) : null,
    ts: fga != null && seasonStats.fta != null ? ratio(ratio(pf, group.length), 2 * (fga + .44 * seasonStats.fta), 100) : null,
    ftr: ratio(seasonStats.ftm ?? null, fga, 100),
  } : { efg: ratio(efgMade, efgAttempts, 100), ts: ratio(tsPoints, tsAttempts, 100), ftr: ratio(freeThrowsMade, freeThrowAttemptsBasis, 100) };
  const insights = ([
    ["ast", "Passes décisives / match", 2, ""], ["assistShare", "Paniers sur passe décisive", 5, " %"],
    ["offReb", "Rebonds offensifs / match", 2, ""], ["defReb", "Rebonds défensifs / match", 2, ""],
    ["reb", "Rebonds totaux / match", 3, ""], ["two", "Adresse à 2 points", 5, " %"], ["three", "Adresse à 3 points", 5, " %"], ["free", "Adresse aux lancers francs", 7, " %"],
    ["stl", "Interceptions / match", 2, ""], ["blk", "Contres / match", 1, ""], ["pf", "Fautes commises / match", 3, ""], ["fpf", "Fautes provoquées / match", 3, ""],
    ["lostBalls", "Ballons perdus / match", 2, ""],
    ["pace", "Possessions", 4, ""], ["tov", "TOV % · Ballons perdus par action utilisée", 3, " %"],
    ["efg", "Adresse effective (eFG %)", 5, " %"], ["orb", "Rebonds offensifs (%OR)", 5, " %"],
    ["ftr", "Lancers francs réussis par tir tenté", 5, " %"],
    ["for", "Points marqués", 6, ""], ["against", "Points encaissés", 6, ""],
  ] as const).flatMap(([key, label, threshold, unit]) => {
    const sample = observations.filter(row => row[key] != null);
    const wins = sample.filter(row => row.win), losses = sample.filter(row => !row.win);
    if (wins.length < 2 || losses.length < 2 || sample.length < 5) return [];
    const average = (rows: typeof sample) => rows.reduce((sum, row) => sum + row[key]!, 0) / rows.length;
    const won = average(wins), lost = average(losses);
    const mean = average(sample);
    const deviation = Math.sqrt(sample.reduce((sum, row) => sum + (row[key]! - mean) ** 2, 0) / sample.length);
    const correlation = deviation > 0 ? (won - lost) / deviation * Math.sqrt(wins.length * losses.length) / sample.length : 0;
    if (Math.abs(won - lost) < threshold || Math.abs(correlation) < 0.55) return [];
    const pivot = (won + lost) / 2;
    const direction = Math.sign(won - lost);
    return [{ key, label, wins: wins.length, losses: losses.length,
      verified: key !== "for" && key !== "against",
      winsRecurring: wins.filter(row => (row[key]! - pivot) * direction > 0).length,
      lossesRecurring: losses.filter(row => (row[key]! - pivot) * direction < 0).length,
      delta: (won - lost).toLocaleString("fr-FR", { maximumFractionDigits: 2, signDisplay: "always" }),
      deltaUnit: unit ? " points de %" : key === "pace" ? " possessions" : key === "ast" ? " passes" : key === "offReb" || key === "defReb" || key === "reb" ? " rebonds" : key === "lostBalls" ? " ballons" : key === "stl" ? " interceptions" : key === "blk" ? " contres" : key === "pf" || key === "fpf" ? " fautes" : " points",
      threshold: pivot, strength: Math.abs(correlation),
      pivot: scoutingComparisonValue(pivot, "") + unit,
      higherInWins: direction > 0,
      wonValue: won, lostValue: lost,
      won: scoutingComparisonValue(won, "") + unit, lost: scoutingComparisonValue(lost, "") + unit }];
  });
  const factorGroups = [["assistShare", "ast"], ["tov", "lostBalls"], ["orb", "offReb", "defReb", "reb"], ["efg", "two", "three"], ["ftr", "free"], ["stl", "blk"], ["pf", "fpf"], ["pace"]];
  const factors = factorGroups
    .flatMap(keys => {
      const best = insights.filter(insight => keys.includes(insight.key)).sort((a, b) => b.strength - a.strength)[0];
      return best ? [best] : [];
    });
  const combinations = factors.flatMap((first, index) => factors.slice(index + 1).flatMap(second => {
    const sample = observations.filter(row => row[first.key] != null && row[second.key] != null);
    const both = sample.filter(row => [first, second].every(factor =>
      (row[factor.key]! - factor.threshold) * (factor.higherInWins ? 1 : -1) > 0));
    const wins = sample.filter(row => row.win).length;
    const losses = sample.length - wins;
    const bothWins = both.filter(row => row.win).length;
    const bothLosses = both.length - bothWins;
    if (wins < 2 || losses < 2 || bothWins < 2 || bothWins / wins - bothLosses / losses < .3) return [];
    return [{ first, second, wins, losses, bothWins, bothLosses, gap: bothWins / wins - bothLosses / losses }];
  })).sort((a, b) => b.gap - a.gap).slice(0, 2);
  return {
    winLoss: {
      wins, losses,
      winsFor: ratio(observations.filter(row => row.win).reduce((sum, row) => sum + row.for, 0), wins),
      winsAgainst: ratio(observations.filter(row => row.win).reduce((sum, row) => sum + row.against, 0), wins),
      lossesFor: ratio(observations.filter(row => !row.win).reduce((sum, row) => sum + row.for, 0), losses),
      lossesAgainst: ratio(observations.filter(row => !row.win).reduce((sum, row) => sum + row.against, 0), losses),
    }, gameReport: games,
    games: group.length, possessionGames, reboundGames, extrapolated, insights: [...factors, ...insights.filter(insight => !insight.verified)].sort((a, b) => b.strength - a.strength), combinations,
    values: {
      record: group.length ? `${wins} V · ${losses} D${draws ? ` · ${draws} N` : ""}` : null,
      pointsFor: ratio(pf, group.length), pointsAgainst: ratio(pa, group.length),
      ...shotTotals, pace: ratio(possessions, possessionGames), net: ratio(codedFor - codedAgainst, possessions, 100),
      ortg: ratio(codedFor, possessions, 100), drtg: ratio(codedAgainst, possessions, 100),
      orb: ratio(offRebounds, availableRebounds, 100), tov: ratio(turnovers, possessions, 100),
    },
  };
}

export function scoutingComparisonValue(value: string | number | null | undefined, key: string) {
  if (value == null) return "—";
  if (typeof value === "string") return value;
  return `${value.toLocaleString("fr-FR", { maximumFractionDigits: 1 })}${["orb", "tov", "efg", "ts", "ftr"].includes(key) ? " %" : ""}`;
}

export function scoutingLeagueBenchmark(official: DataRow | null | undefined, key: string) {
  const mean = official?.leagueAverages?.[key];
  const value = official?.leagueTeamValues?.[key];
  const average = typeof mean === "number" ? scoutingComparisonValue(mean, key) : "—";
  if (typeof mean !== "number" || typeof value !== "number") return { average, gap: "—" };
  const rounded = Math.round((value - mean) * 10) / 10 || 0;
  const formatted = rounded.toLocaleString("fr-FR", { maximumFractionDigits: 1, signDisplay: "exceptZero" });
  return { average, gap: ["orb", "tov", "efg", "ts", "ftr"].includes(key) ? formatted + " pt" : formatted };
}
