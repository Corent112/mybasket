const gridTables = {
  personal: "personal_shooting_grids",
  team: "shooting_grids",
  institution: "institutional_shooting_grids",
} as const;

type GridScope = keyof typeof gridTables;

export type ShootingGridDrawingContext = {
  id: string;
  scope: GridScope;
  teamId?: string;
  imageIndex?: number;
  institutionReturn?: string;
};

export function parseShootingGridDrawing(params: URLSearchParams): ShootingGridDrawingContext | null {
  if (params.get("return") !== "shooting-grid") return null;
  const id = params.get("shootingGrid") || "";
  const scope = params.get("gridScope");
  const teamId = params.get("teamId") || "";
  const image = params.get("schemaIndex");
  if (!id || (scope !== "team" && scope !== "personal" && scope !== "institution") || (scope === "team" && !teamId)) return null;
  const parent = params.get("institutionReturn");
  const institutionReturn = scope === "institution" && parent?.startsWith("/") && !parent.startsWith("//") && !parent.includes("\\") ? parent : undefined;
  return { id, scope, teamId, institutionReturn, imageIndex: image !== null && /^\d+$/.test(image) ? Number(image) : undefined };
}

export function shootingGridDrawingUrl({ id, scope, teamId, imageIndex, institutionReturn }: ShootingGridDrawingContext) {
  const params = new URLSearchParams({ return: "shooting-grid", shootingGrid: id, gridScope: scope });
  if (teamId && scope === "team") params.set("teamId", teamId);
  if (scope === "institution" && institutionReturn) params.set("institutionReturn", institutionReturn);
  if (imageIndex != null && imageIndex >= 0) params.set("schemaIndex", String(imageIndex));
  return `/plaquette?${params}`;
}

export function shootingGridReturnUrl({ id, scope, teamId, institutionReturn }: ShootingGridDrawingContext) {
  if (scope === "institution" && institutionReturn) {
    const origin = "https://mybasket.invalid";
    const url = new URL(institutionReturn,origin);
    if (url.origin === origin) {
      url.searchParams.set("shootingGrid",id);
      url.hash = "shooting-grid-tool";
      return `${url.pathname}${url.search}${url.hash}`;
    }
  }
  const params = new URLSearchParams({ tab: scope === "team" ? "shooting" : "papiers", shootingGrid: id });
  if (scope !== "team") params.set("document", "shooting");
  const path = scope === "team" ? `/equipes/${encodeURIComponent(teamId || "")}` : "/mon-compte";
  return `${path}?${params}#shooting-grid-tool`;
}

export function shootingGridDrawingTable(scope: GridScope) {
  return gridTables[scope];
}
