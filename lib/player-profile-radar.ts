import { BASKET_PROFILE_CRITERIA, CHARACTER_PROFILE_CRITERIA } from "./development-profiling";
import type { RadarCompetences } from "../types/player";

export type ProfileAssessment = {
  criterion: string | null;
  rating: number | null;
  basket_ratings: Record<string, number> | null;
  character_ratings: Record<string, number> | null;
};

const criteria = [...BASKET_PROFILE_CRITERIA, ...CHARACTER_PROFILE_CRITERIA];
const normalize = (label: string) => label.replaceAll("’", "'");

export function latestProfileRatings(rows: ProfileAssessment[]) {
  const ratings = new Map<string, number>();
  for (const row of rows) {
    for (const { key, label } of criteria) {
      const rating = row.criterion
        ? normalize(row.criterion) === normalize(label) ? row.rating : undefined
        : row.basket_ratings?.[key] ?? row.character_ratings?.[key];
      if (!ratings.has(key) && typeof rating === "number" && rating >= 1 && rating <= 5) {
        ratings.set(key, rating);
      }
    }
  }
  return ratings;
}

const axes = {
  tir: ["shooting"],
  dribble: ["dribble"],
  passe: ["passing"],
  lectureJeu: ["game_reading"],
  defense: ["on_ball_defense", "off_ball_defense"],
  rebond: ["rebounding"],
  mental: CHARACTER_PROFILE_CRITERIA.map(({ key }) => key),
  athletisme: ["motor_athleticism"],
} satisfies Record<keyof RadarCompetences, string[]>;

export function profileRadar(ratings: ReadonlyMap<string, number>) {
  const radar: Partial<RadarCompetences> = {};
  for (const axis of Object.keys(axes) as Array<keyof RadarCompetences>) {
    const values = axes[axis].flatMap(key => {
      const value = ratings.get(key);
      return value === undefined ? [] : [value];
    });
    if (values.length) radar[axis] = Math.round(10 * values.reduce((sum, value) => sum + value, 0) / values.length) / 10;
  }
  return radar;
}
