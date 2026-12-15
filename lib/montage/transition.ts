export const montageTransitions = [
  ["none", "Coupe directe"], ["dissolve", "Fondu enchaîné"], ["fade", "Fondu au noir"],
  ["white", "Fondu au blanc"], ["wipe", "Balayage"], ["slide", "Glissement"],
] as const;
export type MontageTransition = typeof montageTransitions[number][0];

export function transitionProgress(elapsed: number, duration: number, configured = .25) {
  return Math.min(1, Math.max(0, elapsed / Math.max(.05, Math.min(configured, duration / 2))));
}
