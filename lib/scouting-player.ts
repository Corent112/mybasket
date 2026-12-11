export const groups = [
  ["ath", "Évaluation athlétique", ["Vitesse / Explosivité (premier pas)", "Agilité / Coordination / Appuis", "Détente / Puissance au contact"]],
  ["tech", "Profil technique", ["Tir extérieur (3 pts)", "Tir mi-distance / Floater", "Dribble / Création 1c1", "Finition au cercle (main faible / contact)", "Vision du jeu / Qualité de passe", "Jeu sans ballon (coupes, démarquage)", "Rebond (offensif / défensif)", "Défense sur l’homme (pression balle)", "Polyvalence défensive"]],
  ["mental", "Mental et attitude", ["Intensité / Combativité", "Langage corporel / Réaction à l’erreur", "QI Basket (choix de tirs, lecture)"]],
] as const;
export const positions = ["1", "2", "3", "4", "5"];
const positionNames = ["Meneur", "Arrière", "Ailier", "Ailier fort", "Pivot"];
export const identity = [
  ["nom", "Nom"], ["prenom", "Prénom"], ["naissance", "Date de naissance"], ["club", "Club actuel"],
  ["maillot", "Numéro de maillot"], ["taille", "Taille (cm)"], ["poids", "Poids (kg)"], ["envergure", "Envergure (cm)"],
] as const;
export const morphology = [
  ["morphotype", "Morphotype", ["Longiligne / Fin", "Athlétique / Équilibré", "Massif / Puissant"]],
  ["stade", "Stade pubertaire estimé", ["Pré-pubère", "En cours de pic de croissance", "Post-pubère"]],
  ["croissance", "Projection de croissance", ["Forte marge attendue", "Marge modérée", "Proche de la taille adulte"]],
] as const;
export type Fields = Record<string, string>;
export type Player = { id: string; fields: Fields; positions: string[]; primaryPosition?: string; photo?: string };
export function ratingValue(value: string | undefined) {
  const number = Number(value);
  return number >= 1 && number <= 5 ? number : null;
}

function categoryAverage(fields: Fields, key: string, count: number) {
  const values = Array.from({ length: count }, (_, index) => ratingValue(fields[key + index]))
    .filter((value): value is number => value !== null);
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

export function formatRating(value: number | null) {
  return value === null ? "" : value.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
}

export function average(fields: Fields, key: string, count: number) {
  return formatRating(categoryAverage(fields, key, count));
}

export function scoutingRadar(fields: Fields) {
  const categories = ["Athlétique", "Technique", "Mental"];
  return [
    ...groups.map(([key, , criteria], index) => ({
      label: categories[index], score: categoryAverage(fields, key, criteria.length),
    })),
    { label: "Niveau immédiat", score: ratingValue(fields.niveau) },
    { label: "Potentiel à 2–3 ans", score: ratingValue(fields.potentiel) },
  ];
}

export const radarPoint = (index: number, score: number) => {
  const angle = 2 * Math.PI * index / 5 - Math.PI / 2;
  const radius = 86 * score / 5;
  return { x: 175 + Math.cos(angle) * radius, y: 112 + Math.sin(angle) * radius };
};

export function playerName(player: Player) {
  return [player.fields.prenom, player.fields.nom].filter(Boolean).join(" ");
}

export function primaryPosition(player: Player) {
  return player.primaryPosition ?? player.positions[0] ?? "";
}

export function secondaryPositions(player: Player) {
  return player.positions.filter(post => post !== primaryPosition(player));
}

export function positionLabel(post: string) {
  return positionNames[Number(post) - 1] || "";
}

