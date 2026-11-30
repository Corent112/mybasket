import { lnbCompetitionRankings } from "@/lib/lnb-competition-rankings";

// Fields and requests verified against the public API used by lnb.fr.
const divisions: Record<string, number> = { PROA: 1, PROB: 2, ESPA: 3, ESPB: 4 };
const cache = new Map<string, { expires: number; value: any }>();
let credentialsCache: {token:string;expires:number} | null = null;
async function getCredentials() {
  if (credentialsCache && credentialsCache.expires > Date.now()) return credentialsCache.token;
  const response = await fetch("https://lnb.fr/api/token", { cache:"no-store", redirect:"error", signal:AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error("Accès LNB indisponible.");
  const { token } = await response.json();
  if (typeof token !== "string" || !token) throw new Error("Accès LNB indisponible.");
  credentialsCache = {token, expires:Date.now()+240000};
  return token;
}
async function request(path: string, token: string, body?: Record<string, unknown>) {
  const response = await fetch(`https://api-prod.lnb.fr/${path}`, {
    method: body ? "POST" : "GET", cache: "no-store", redirect: "error",
    headers: { Authorization: `Bearer ${token}`, device_type: "web", language_code: "fr", "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Statistiques LNB indisponibles (${response.status}).`);
  const result = await response.json();
  if (result.status !== true) throw new Error("Réponse statistiques LNB invalide.");
  return result.data;
}
export function normalizeLnbName(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}
export function resolveLnbPlayer(person: any, players: any[], links: Record<string, string | null>) {
  const externalId = String(person.external_id);
  if (Object.prototype.hasOwnProperty.call(links, externalId)) return players.find(p => p.id === links[externalId])?.id || null;
  const identities = players.filter(p => Number(p.metadata?.lnbExternalId) === Number(person.external_id));
  if (identities.length) return identities.length === 1 ? identities[0].id : null;
  const name = normalizeLnbName(`${person.first_name} ${person.family_name}`);
  const matches = players.filter(p => normalizeLnbName(`${p.first_name || p.metadata?.firstName || ""} ${p.last_name || p.metadata?.lastName || ""}`) === name);
  return matches.length === 1 ? matches[0].id : null;
}
export async function readLnbPlayerStats(sourceUrl: string, personId?: number, refresh = false) {
  const source = new URL(sourceUrl);
  const abbrev = source.searchParams.get("abbrev") || "";
  const year = Number(source.searchParams.get("yid"));
  const teamId = Number(source.searchParams.get("tid"));
  if (source.protocol !== "https:" || !["lnb.fr", "www.lnb.fr"].includes(source.hostname) || !divisions[abbrev] || !Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isSafeInteger(teamId) || teamId <= 0) throw new Error("Connecte d’abord le club et la saison LNB de cette équipe.");
  const key = `${abbrev}:${year}:${teamId}:${personId || "all"}`;
  const previous = cache.get(key);
  if (!refresh && previous && previous.expires > Date.now()) return previous.value;
  const token = await getCredentials();
  const full = cache.get(`${abbrev}:${year}:${teamId}:all`);
  if (personId && full && full.expires > Date.now()) {
    const row = full.value.players.find((p:any) => Number(p.person?.external_id) === personId);
    if (!row) throw new Error("Joueur absent de cette équipe et cette saison.");
    const detail = row.s_games == null ? { general_game_log:[] } : await request("person/getPersonSeasonAll", token, { competition_external_id:full.value.competitionExternalId, team_external_id:teamId, person_external_id:personId, format:"average" });
    if (!Array.isArray(detail?.general_game_log) || (row.s_games != null && detail.general?.competition?.competition_abbrev !== abbrev)) throw new Error("Détail LNB incompatible avec le championnat choisi.");
    const value = {...full.value,detail,updatedAt:new Date().toISOString()};
    cache.set(key,{value,expires:Date.now()+300000});
    return value;
  }
  const competitions = await request(`competition/getDivisionCompetitionByYear?year=${year}&division_external_id=${divisions[abbrev]}`, token);
  const competition = competitions.find((item: any) => Number(item.year) === year && (item.competition_abbrev === abbrev || normalizeLnbName(item.competition_name || "") === ({ ESPA: "espoirselite", ESPB: "espoirselite2", PROA: "betclicelite", PROB: "elite2" } as Record<string, string>)[abbrev]));
  if (!competition) throw new Error("Championnat LNB introuvable pour cette saison.");
  const [rows, roster, totals, standings] = await Promise.all([
    request("altrstats/getPersonCriterion", token, { competitionExternalId: competition.external_id, year, format: "average", criterion: "sPoints" }),
    request(`teams/getRoster?team_external_id=${teamId}&year=${year}`, token),
    request("altrstats/getPersonCriterion", token, { competitionExternalId: competition.external_id, year, format: "total", criterion: "sPoints" }),
    request("altrstats/getStandingByCompetition", token, {
      competition_external_id: competition.external_id, competition_filter_name: "all", round_numbers: [],
    }).catch(() => null),
  ]);
  if (!Array.isArray(rows) || !Array.isArray(totals) || !Array.isArray(roster)) throw new Error("Liste des statistiques LNB invalide.");
  const players = rows.filter((row: any) => Number(row.team?.external_id) === teamId).map((row: any) => {
    const identity = Array.isArray(roster) ? roster.find((p: any) => p.person?.external_id === row.person?.external_id) : null;
    return { ...row, seasonTotals: totals.find((p: any) => Number(p.team?.external_id) === teamId && p.person?.external_id === row.person?.external_id) || null, person: { ...identity?.person, ...row.person }, player_role: identity?.player_role };
  });
  if (Array.isArray(roster)) for (const player of roster) {
    if (Number.isSafeInteger(player.person?.external_id) && !players.some((p: any) => p.person.external_id === player.person.external_id)) players.push({ person: player.person, player_role: player.player_role, team: { external_id: teamId, team_name: players[0]?.team?.team_name || "" } });
  }
  const leagueStandings = Array.isArray(standings)
    ? standings.flatMap(group => Array.isArray(group.data) ? group.data : [])
    : [];
  const standing = leagueStandings.find(row => Number(row.team?.external_id) === teamId);
  const rawRank = Number(standing?.rank);
  const ranking = Number.isSafeInteger(rawRank) && rawRank > 0 ? rawRank : null;
  const standingGames = Number(standing?.s_games);
  const gamesPlayed = Number.isSafeInteger(standingGames) && standingGames > 0 ? standingGames : null;
  let detail = null;
  if (personId) {
    if (!players.some((row: any) => Number(row.person?.external_id) === personId)) throw new Error("Ce joueur n’a pas de statistiques dans cette équipe et cette saison.");
    const published = players.find((row: any) => Number(row.person?.external_id) === personId)?.s_games != null;
    if (!published) {
      return { sourceUrl, year, competition: competition.competition_name, players, detail: { general_game_log: [] }, updatedAt: new Date().toISOString() };
    }
    detail = await request("person/getPersonSeasonAll", token, { competition_external_id: competition.external_id, team_external_id: teamId, person_external_id: personId, format: "average" });
    if (detail?.general?.competition?.competition_abbrev !== abbrev || !Array.isArray(detail.general_game_log)) throw new Error("Détail LNB incompatible avec le championnat choisi.");
  }
  const rankings = lnbCompetitionRankings(teamId, leagueStandings, totals, rows);
  const value = { ...rankings, sourceUrl, year, competitionExternalId:competition.external_id, competition: competition.competition_name, ranking, gamesPlayed, players, detail, updatedAt: new Date().toISOString() };
  if (cache.size > 100) cache.clear();
  cache.set(key, { value, expires: Date.now() + 300000 });
  return value;
}

const teamLogCache = new Map<string, { expires: number; rows: Promise<Record<string, unknown>[]> }>();
export function readLnbTeamGameRows(stats: Awaited<ReturnType<typeof readLnbPlayerStats>>, sourceUrl: string, refresh: boolean) {
  const cached = teamLogCache.get(sourceUrl);
  if (!refresh && cached && cached.expires > Date.now()) return cached.rows;
  const rows = (async () => {
    const players = stats.players.filter((player: any) => Number(player.s_games) > 0);
    const token = await getCredentials();
    const team = Number(new URL(sourceUrl).searchParams.get("tid"));
    const batches: Record<string, unknown>[] = [];
    for (let start = 0; start < players.length; start += 6) {
      const logs = await Promise.all(players.slice(start, start + 6).map(async (player: any) => {
        const detail = await request("person/getPersonSeasonAll", token, {
          competition_external_id: stats.competitionExternalId, team_external_id: team,
          person_external_id: player.person.external_id, format: "average",
        }).catch(() => null);
        if (!Array.isArray(detail?.general_game_log)) return [];
        return detail.general_game_log.filter((game: any) => game.match_status === "COMPLETE" && Number(game.external_id) > 0)
          .map((game: any) => ({
            match_id: String(game.external_id), player_id: String(player.person.external_id),
            pts: game.pts, p2m: game.two_p, p2a: game.two_pa, p3m: game.three_p, p3a: game.three_pa,
            ftm: game.ft, fta: game.fta, off_reb: game.or, def_reb: game.dr,
            turnovers: game.to ?? game.tov, ast: game.ast,
            stl: game.stl, blk: game.blk, pf: game.pf, fpf: game.fpf,
          }));
      }));
      batches.push(...logs.flat());
    }
    return batches;
  })().catch(() => []);
  if (teamLogCache.size >= 100) teamLogCache.clear();
  teamLogCache.set(sourceUrl, { expires: Date.now() + 300000, rows });
  return rows;
}
