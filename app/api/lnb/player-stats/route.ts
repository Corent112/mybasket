import { createClient } from "@/lib/supabase/server";
import { readLnbTeamGameRows, readLnbPlayerStats, resolveLnbPlayer, normalizeLnbName } from "@/lib/lnb-player-stats";
import { lnbIdentity } from "@/lib/lnb-statistics-model";
import { createHash } from "node:crypto";
export const maxDuration = 60;
// Stable owner + official person identity prevents duplicate inserts on retry.
function lnbProfileId(userId: string, personId: number) {
  const bytes = createHash("sha1").update(`mybasket:lnb-player:${userId}:${personId}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
const profileFields = [
  ["birth_date", "dob"], ["height", "taille"], ["photo_url", "photo"],
  ["number", "num"], ["position_primary", "postePrincipal"], ["age", "age"],
] as const;

export async function POST(request: Request) {
  try {
    const sb = await createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return Response.json({ error: "Connexion requise." }, { status: 401 });
    const { teamId, action, connectionId } = await request.json();
    if (typeof teamId !== "string") return Response.json({ error: "Équipe invalide." }, { status: 400 });
    const team = await sb.from("teams").select("id,user_id,metadata,team_type,name").eq("id", teamId).eq("user_id", user.id).single();
    if (team.error || !team.data) return Response.json({ error: "Modification réservée au propriétaire." }, { status: 403 });
    if (action !== "complete" && action !== "sync-official" && !(team.data.team_type === "scout" || team.data.metadata?.isScoutTeam === true || team.data.metadata?.scout === true)) return Response.json({ error: "Création réservée aux équipes scoutées." }, { status: 400 });
    const lookup = sb.from("ffbb_team_connections").select("source_url,last_synced_at").eq("team_id", teamId);
    if (typeof connectionId === "string") lookup.eq("id", connectionId);
    const connections = await lookup.order("last_synced_at", { ascending: false });
    if (connections.error) throw connections.error;
    const sourceUrl = connections.data?.find(row => /^https:\/\/(www\.)?lnb\.fr\//i.test(row.source_url))?.source_url;
    if (!sourceUrl) throw new Error("Connecte d’abord cette équipe à la LNB.");
    const official = await readLnbPlayerStats(sourceUrl);
    if (!official.players.length) throw new Error("La LNB n’a renvoyé aucun joueur pour cette équipe et cette saison.");
    const owned = await sb.from("players").select("id,team_id,first_name,last_name,birth_date,number,photo_url,position_primary,height,age,metadata").eq("user_id", user.id);
    if (owned.error) throw owned.error;
    if (action === "complete") {
      const members = (owned.data || []).filter(p => p.team_id === teamId || p.metadata?.additionalTeamIds?.includes(teamId));
      let completed = 0;
      for (const row of official.players) {
        const id = resolveLnbPlayer(row.person, members, team.data.metadata?.lnbPlayerLinks || {});
        const existing = members.find(p => p.id === id);
        if (!existing) continue;
        const identity = lnbIdentity(row), fields: Record<string, unknown> = {}, metadata: Record<string, unknown> = { ...existing.metadata, lnbExternalId: row.person.external_id };
        for (const [column, key] of profileFields) {
          const saved = existing[column] != null && existing[column] !== "" ? existing[column] : existing.metadata?.[key];
          const value = identity[key];
          if ((saved == null || saved === "") && value != null && value !== "") { fields[column] = value; metadata[key] = value; }
        }
        if (!Object.keys(fields).length) continue;
        const saved = await sb.from("players").update({ ...fields, metadata }).eq("id", existing.id).eq("user_id", user.id).select("id");
        if (saved.error || !saved.data?.length) throw new Error(saved.error?.message || "Informations non enregistrées.");
        completed++;
      }
      return Response.json({ completed });
    }
    const links = team.data.metadata?.lnbPlayerLinks || {};
    // Resolve all ambiguous names before writing any profile.
    const plan = official.players.map((row: any) => {
      const id = String(row.person.external_id);
      if (Object.prototype.hasOwnProperty.call(links, id) && links[id] === null) return null;
      const explicit = (owned.data || []).find(p => p.id === links[id]);
      const identity = (owned.data || []).filter(p => Number(p.metadata?.lnbExternalId) === Number(row.person.external_id));
      const names = (owned.data || []).filter(p => normalizeLnbName(`${p.first_name || p.metadata?.firstName || ""} ${p.last_name || p.metadata?.lastName || ""}`) === normalizeLnbName(`${row.person.first_name} ${row.person.family_name}`));
      const existing = explicit || (identity.length === 1 ? identity[0] : names.length === 1 ? names[0] : undefined);
      if (!explicit && (identity.length > 1 || (!identity.length && names.length > 1) || (!identity.length && existing?.birth_date && row.person.dob && String(existing.birth_date).slice(0, 10) !== row.person.dob.slice(0, 10)) || (existing?.metadata?.lnbExternalId && Number(existing.metadata.lnbExternalId) !== row.person.external_id))) throw new Error(`Association à vérifier pour ${row.person.first_name} ${row.person.family_name}. Choisis sa fiche dans le tableau avant de créer les autres.`);
      return { row, existing, id: existing?.id || lnbProfileId(user.id, row.person.external_id) };
    }).filter(Boolean);
    let created = 0, reused = 0;
    const savedLinks: Record<string, string> = {};
    for (const item of plan) {
      const { row, id, existing } = item;
      if (!existing) {
        const num = /^\d+$/.test(row.player_role?.shirt_number || "") ? Number(row.player_role.shirt_number) : null;
        const metadata = { firstName: row.person.first_name, lastName: row.person.family_name, num, photo: row.person.photo?.md || null, club: team.data.name, dob: row.person.dob?.slice(0, 10) || "", lnbExternalId: row.person.external_id, primaryTeamId: teamId, additionalTeamIds: [] };
        const insert = await sb.from("players").upsert({ id, user_id: user.id, team_id: teamId, first_name: row.person.first_name, last_name: row.person.family_name, number: num, photo_url: metadata.photo, birth_date: metadata.dob || null, position_primary: row.player_role?.playing_position || "", height: row.person.height == null ? "" : String(row.person.height), age: row.person.age ?? null, status: "Disponible", metadata }, { onConflict: "id", ignoreDuplicates: true });
        if (insert.error) throw insert.error;
        created++;
      } else reused++;
      const current = await sb.from("players").select("team_id,metadata,birth_date,height,photo_url,number,position_primary,age").eq("id", id).eq("user_id", user.id).single();
      if (current.error || !current.data) throw new Error("Fiche joueur non enregistrée.");
      const additional = Array.from(new Set([...(current.data.metadata?.additionalTeamIds || []), ...(current.data.team_id === teamId ? [] : [teamId])]));
      const metadata = { ...current.data.metadata, lnbExternalId: row.person.external_id, primaryTeamId: current.data.team_id, additionalTeamIds: additional };
      const fields: Record<string, unknown> = {};
      const officialIdentity = lnbIdentity(row);
      for (const [column, key] of profileFields) {
        const saved = current.data[column] ?? metadata[key];
        const value = officialIdentity[key];
        if ((saved == null || saved === "") && value != null && value !== "") {
          fields[column] = value;
          metadata[key] = value;
        }
      }
      const update = await sb.from("players").update({ ...fields, metadata }).eq("id", id).eq("user_id", user.id);
      if (update.error) throw update.error;
      savedLinks[String(row.person.external_id)] = id;
    }
    const latest = await sb.from("teams").select("metadata").eq("id", teamId).eq("user_id", user.id).single();
    if (latest.error) throw latest.error;
    const update = await sb.from("teams").update({ metadata: { ...latest.data.metadata, lnbPlayerLinks: { ...latest.data.metadata?.lnbPlayerLinks, ...savedLinks }, lnbScoutSeason: official } }).eq("id", teamId).eq("user_id", user.id).select("id");
    if (update.error || !update.data?.length) throw new Error(update.error?.message || "Liaisons non enregistrées.");
    return Response.json({ created, reused });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Création impossible. Les fiches déjà créées sont conservées ; tu peux relancer." }, { status: 400 }); }
}
export async function GET(request: Request) {
  try {
    const sb = await createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return Response.json({ error: "Connexion requise." }, { status: 401 });
    const params = new URL(request.url).searchParams;
    const teamId = params.get("teamId");
    let sourceUrl = params.get("sourceUrl") || "";
    let savedSeason: Awaited<ReturnType<typeof readLnbPlayerStats>> | undefined;
    let localPlayers: any[] = [], links = {}, canEdit = false, isScout = false, matches: any[] = [];
    if (teamId) {
      const team = await sb.from("teams").select("id,user_id,metadata,team_type").eq("id", teamId).single();
      if (team.error || !team.data) return Response.json({ error: "Équipe inaccessible." }, { status: 403 });
      const connections = await sb.from("ffbb_team_connections").select("id,source_url,last_synced_at").eq("team_id", teamId).order("last_synced_at", { ascending: false });
      if (connections.error) throw connections.error;
      const connection = (connections.data || []).find(row => /^https:\/\/(www\.)?lnb\.fr\//i.test(row.source_url));
      sourceUrl = connection?.source_url || "";
      if (connection) {
        const games = await sb.from("ffbb_synced_matches").select("source_match_key,match_date,opponent,our_score,opponent_score,home_away").eq("team_id", teamId).eq("connection_id", connection.id).order("match_date");
        if (games.error) throw games.error;
        matches = games.data || [];
      }
      if (!sourceUrl) return Response.json({ connected: false });
      const players = await sb.from("players").select("id,team_id,first_name,last_name,metadata").eq("user_id", team.data.user_id);
      if (players.error) throw players.error;
      localPlayers = (players.data || []).filter(p => p.team_id === teamId || p.metadata?.additionalTeamIds?.includes(teamId));
      links = team.data.metadata?.lnbPlayerLinks || {};
      canEdit = team.data.user_id === user.id;
      if (team.data.metadata?.lnbScoutSeason?.sourceUrl === sourceUrl && Array.isArray(team.data.metadata.lnbScoutSeason.players)) {
        savedSeason = team.data.metadata.lnbScoutSeason;
      }
      isScout = team.data.team_type === "scout" || team.data.metadata?.isScoutTeam === true || team.data.metadata?.scout === true;
    }
    const personId = params.get("personId") ? Number(params.get("personId")) : undefined;
    if (personId !== undefined && (!Number.isSafeInteger(personId) || personId <= 0)) throw new Error("Joueur LNB invalide.");
    const refresh = params.get("refresh") === "1";
    const stats = await readLnbPlayerStats(sourceUrl, personId, refresh).catch(error => {
      if (savedSeason && personId === undefined && !refresh) return savedSeason;
      throw error;
    });
    const gameRows = teamId && !personId && params.get("teamGames") === "1" ? await readLnbTeamGameRows(stats, sourceUrl, refresh) : undefined;
    return Response.json({ ...stats, gameRows, connected: true, canEdit, isScout, matches, localPlayers: localPlayers.map(p => ({ id: p.id, name: `${p.first_name || p.metadata?.firstName || ""} ${p.last_name || p.metadata?.lastName || ""}`.trim() })), players: stats.players.map((row: any) => ({ ...row, playerId: resolveLnbPlayer(row.person, localPlayers, links) })) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Statistiques LNB indisponibles." }, { status: 502 });
  }
}
export async function PATCH(request: Request) {
  try {
    const sb = await createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return Response.json({ error: "Connexion requise." }, { status: 401 });
    const { teamId, personId, playerId } = await request.json();
    if (!Number.isSafeInteger(personId) || personId <= 0 || typeof teamId !== "string" || (playerId !== null && typeof playerId !== "string")) return Response.json({ error: "Association invalide." }, { status: 400 });
    const team = await sb.from("teams").select("metadata").eq("id", teamId).eq("user_id", user.id).single();
    if (team.error || !team.data) return Response.json({ error: "Modification réservée au propriétaire." }, { status: 403 });
    if (playerId) {
      const player = await sb.from("players").select("team_id,metadata").eq("id", playerId).eq("user_id", user.id).single();
      if (player.error || !player.data || (player.data.team_id !== teamId && !player.data.metadata?.additionalTeamIds?.includes(teamId))) return Response.json({ error: "Le joueur doit appartenir à cette équipe." }, { status: 400 });
      const existing = Object.entries(team.data.metadata?.lnbPlayerLinks || {}).find(([id, value]) => id !== String(personId) && value === playerId);
      if (existing) return Response.json({ error: "Cette fiche est déjà associée à un autre joueur LNB." }, { status: 409 });
    }
    const saved = await sb.from("teams").update({ metadata: { ...team.data.metadata, lnbPlayerLinks: { ...team.data.metadata?.lnbPlayerLinks, [personId]: playerId } } }).eq("id", teamId).eq("user_id", user.id).select("id");
    if (saved.error || !saved.data?.length) throw new Error(saved.error?.message || "Association non enregistrée.");
    return Response.json({ success: true });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Association impossible." }, { status: 400 }); }
}
