/** Set to false and redeploy to restore subscription-based access. */
export const premiumLaunchEnabled = process.env.NEXT_PUBLIC_MYBASKET_FREE_PREMIUM !== "false";

const reservedSections = new Set(["club", "club_space", "institution", "institutionnel", "gestion_administrative"]);

export function hasLaunchPremiumSection(section: string) {
  return premiumLaunchEnabled && !reservedSections.has(section);
}

export function isOrganizationPlan(plan?: { target?: string | null; slug?: string | null; name?: string | null } | null) {
  return [plan?.target, plan?.slug, plan?.name].some(value => /^(?:club|institution)(?:[\s_-]|$)/i.test(value?.trim() || ""));
}
