export type Fixture = {
  id: string;
  team_id?: string | null;
  match_date?: string | null;
  opponent?: string | null;
  home?: boolean | null;
  source?: string | null;
  project_status?: string | null;
  finalized_at?: string | null;
  project_state?: Record<string, unknown> | null;
};

export const fixtureOpponent = (name?: string | null) =>
  (name ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function oneProjectPerFixture<T extends Fixture>(matches: readonly T[], teamId = ""): T[] {
  const fixtures = new Map<string, T>();
  const priority = (match: T) =>
    Number(match.project_status === "completed") * 10 + Number(match.source !== "external");
  const saved = (match: T) => String(match.finalized_at ?? match.project_state?.savedAt ?? "");
  for (const match of matches) {
    const opponent = fixtureOpponent(match.opponent);
    const key = match.match_date && opponent
      ? JSON.stringify([match.team_id ?? teamId, match.match_date, opponent, match.home !== false])
      : match.id;
    const previous = fixtures.get(key);
    if (!previous || priority(match) > priority(previous) ||
        (priority(match) === priority(previous) &&
          (saved(match) > saved(previous) || (saved(match) === saved(previous) && match.id > previous.id)))) {
      fixtures.set(key, match);
    }
  }
  return [...fixtures.values()];
}

export async function fixtureUuid(key: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))).slice(0, 16);
  bytes[6] = (bytes[6] & 15) | 80;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export type FixtureFilter = (match: Pick<Fixture, "match_date" | "opponent">) => boolean;

export function phaseFixtureKey(date?: string | null, opponent?: string | null) {
  const name = fixtureOpponent(opponent);
  return date && name ? JSON.stringify([date.slice(0, 10), name]) : null;
}
