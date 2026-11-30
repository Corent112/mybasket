export const closeOutColors = {
  white: { label: "blanc", fill: "#ffffff" },
  green: { label: "vert", fill: "#22834b" },
  orange: { label: "orange", fill: "#f08922" },
  red: { label: "rouge", fill: "#c73447" },
} as const;

export type CloseOutColor = keyof typeof closeOutColors;
const closeOutOrder: CloseOutColor[] = ["white", "green", "orange", "red"];
export function nextCloseOut(color?: CloseOutColor) {
  return closeOutOrder[(closeOutOrder.indexOf(color ?? "white") + 1) % closeOutOrder.length];
}

export const defensiveInk = "#087a9c";
export type CourtPoint = { x: number; y: number };
export const defenseColors = [defensiveInk, "#c12647", "#247443", "#6332a2", "#202020", "#ffffff"] as const;
export const defenseTools = [["arrow", "Flèche"], ["dash", "Flèche pointillée"], ["line", "Trait"], ["screen", "Barre"], ["defender", "Défenseur"], ["attacker", "Attaquant"]] as const;
export type DefenseArrow = { from: CourtPoint; to: CourtPoint; color?: string; kind?: typeof defenseTools[number][0]; defender?: number; playerNumber?: number };

export function isScoutingPlayer(kind: DefenseArrow["kind"]) {
  return kind === "defender" || kind === "attacker";
}

export function scoutingPlayerLabel(mark: DefenseArrow) {
  return String(mark.playerNumber ?? mark.defender ?? 1);
}

export function defenseSegments(from: CourtPoint, to: CourtPoint, kind: DefenseArrow["kind"], headSize: number) {
  if (isScoutingPlayer(kind)) return [];
  const shaft = [from, to] as const;
  if (kind === "line") return [shaft];
  if (kind === "screen") {
    const direction = Math.atan2(to.y - from.y, to.x - from.x) + Math.PI / 2;
    const dx = Math.cos(direction) * headSize * .65, dy = Math.sin(direction) * headSize * .65;
    return [shaft, [{ x: to.x - dx, y: to.y - dy }, { x: to.x + dx, y: to.y + dy }] as const];
  }
  const [left, right] = defensiveArrowHead(from, to, headSize);
  return [shaft, [left, to] as const, [to, right] as const];
}
export type PhaseDefense = { arrows: DefenseArrow[]; includeInPdf?: boolean };
export type ScoutingDefense = Record<string, Record<number, PhaseDefense>>;

export function defensiveArrowHead(from: CourtPoint, to: CourtPoint, maxLength: number) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const length = Math.min(maxLength, Math.hypot(to.x - from.x, to.y - from.y) * .45);
  return [-.55, .55].map(offset => ({
    x: to.x - length * Math.cos(angle + offset),
    y: to.y - length * Math.sin(angle + offset),
  }));
}
