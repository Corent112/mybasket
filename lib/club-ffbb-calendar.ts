import { officialEventId, type OfficialCalendarMatch } from "@/lib/competition-calendar";
import { calendarAgeGroup } from "@/lib/calendar-fixtures";
import type { ClubTeam } from "@/lib/club-core";
import { createClient } from "@/lib/supabase/client";

export async function syncClubFfbbCalendar(clubId: string, teams: ClubTeam[]) {
  if (!teams.length) return { matches: 0, connections: 0, failed: 0 };
  const db = createClient();
  const { data: connections, error } = await db.from("ffbb_team_connections")
    .select("team_id,source_url,ffbb_team_name,competition_name")
    .in("team_id", teams.map(team => team.id));
  if (error) throw new Error(error.message);
  const sources = (connections ?? []).filter((connection: {source_url: string}) =>
    /^https:\/\/competitions\.ffbb\.com\//i.test(connection.source_url ?? ""));
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const rows = new Map<string, Record<string, unknown>>();
  let failed = 0;

  for (const source of sources) {
    const team = teams.find(item => item.id === source.team_id);
    if (!team) continue;
    try {
      const params = new URLSearchParams({ url: source.source_url, team: source.ffbb_team_name || team.name });
      const response = await fetch(`/api/ffbb/competition?${params}`, { cache: "no-store" });
      if (!response.ok) throw new Error("Calendrier FFBB indisponible.");
      const feed: { competition?: string; matches?: OfficialCalendarMatch[] } = await response.json();
      if (!Array.isArray(feed.matches)) throw new Error("Calendrier FFBB absent.");
      const competition = feed.competition || source.competition_name || "";
      const teamAge = calendarAgeGroup(team.category);
      const competitionAge = calendarAgeGroup(competition);
      if (teamAge && competitionAge && teamAge !== competitionAge) continue;

      for (const match of feed.matches) {
        if (!match.sourceKey || !match.opponent || !/^\d{4}-\d{2}-\d{2}$/.test(match.date)
          || match.date < today || match.ourScore != null) continue;
        const id = await officialEventId(JSON.stringify(["club", clubId, team.id, "ffbb", match.sourceKey]));
        const where = match.homeAway === "home" ? "Domicile" : match.homeAway === "away" ? "Extérieur" : "";
        const time = /^([01]\d|2[0-3]):([0-5]\d)/.exec(match.time || "");
        rows.set(id, {
          id, club_id: clubId, team_id: team.id, source: "ffbb", event_type: "match",
          event_date: match.date, start_min: time ? Number(time[1]) * 60 + Number(time[2]) : null,
          title: `${team.name} ${match.homeAway === "away" ? "@" : "–"} ${match.opponent.replace(/\s+0\s+0$/, "")}`,
          description: [competition, where].filter(Boolean).join(" · "),
        });
      }
    } catch {
      failed++;
    }
  }

  if (rows.size) {
    const { error: saveError } = await db.from("club_events").upsert([...rows.values()], { onConflict: "id", defaultToNull: false });
    if (saveError) throw new Error(saveError.message);
  }
  return { matches: rows.size, connections: sources.length, failed };
}
