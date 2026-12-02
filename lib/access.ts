import { hasLaunchPremiumSection, isOrganizationPlan, premiumLaunchEnabled } from "@/lib/premium-launch";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin-server";
import {
  getEffectiveSubscriptionForUser,
  isTotalAccessPlan,
} from "@/lib/effective-subscription";
import { userHasSubscriptionAccess } from "@/lib/subscription-entitlements";

type AccessResult = { userId: string | null; allowed: boolean };
type LimitResult = { userId: string | null; limit: number | null; count: number; canCreate: boolean };
type ClubSubscriptionAccess = {
  userId: string | null;
  planId: string | null;
  planName: string | null;
  planSlug: string | null;
  hasClubSubscription: boolean;
  isAdmin: boolean;
  limits: {
    maxCoaches: number | null;
    maxTeams: number | null;
    maxPlayers: number | null;
    maxDocuments: number | null;
    storageGb: number | null;
  };
};

function isAdminRole(role: unknown) {
  const normalized = String(role ?? "").trim().toLowerCase();
  return normalized === "ceo" || normalized === "superadmin" || normalized === "admin";
}

async function getContext() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return {
      supabase, user: null, profile: null, subscription: null, plan: null,
      totalAccess: false,
    };
  }

  const admin = createAdminClient();
  const profileClient = admin || supabase;

  const [profileResult, effective] = await Promise.all([
    profileClient
      .from("profiles")
      .select("platform_role,status")
      .eq("id", user.id)
      .maybeSingle(),
    getEffectiveSubscriptionForUser({
      supabase,
      userId: user.id,
      email: user.email,
    }),
  ]);

  const profile = profileResult.data;
  const totalAccess =
    isAdminRole(profile?.platform_role) ||
    (effective.active && isTotalAccessPlan(effective.plan));

  return {
    supabase,
    user,
    profile,
    subscription: effective.subscription,
    plan: effective.plan,
    totalAccess,
  };
}

export async function hasAccess(sectionKey: string): Promise<boolean> {
  const { supabase, user, profile, totalAccess, plan } = await getContext();
  if (!user) return false;
  if (hasLaunchPremiumSection(sectionKey)) return true;
  if (isAdminRole(profile?.platform_role)) return true;
  if (premiumLaunchEnabled && !isOrganizationPlan(plan)) return false;
  if (totalAccess) return true;

  return userHasSubscriptionAccess({
    supabase,
    userId: user.id,
    email: user.email,
    sectionKey,
  });
}

export async function getAccessResult(sectionKey: string): Promise<AccessResult> {
  const { user } = await getContext();
  return { userId: user?.id ?? null, allowed: await hasAccess(sectionKey) };
}

async function getLimitResult(options: {
  limitKey: "max_teams" | "max_documents" | "max_playbooks";
  table: string;
  ownerColumn?: string;
}): Promise<LimitResult> {
  const { supabase, user, profile, plan, totalAccess } = await getContext();
  if (!user) return { userId: null, limit: 0, count: 0, canCreate: false };
  if (premiumLaunchEnabled) return { userId: user.id, limit: null, count: 0, canCreate: true };
  if (isAdminRole(profile?.platform_role)) {
    return { userId: user.id, limit: null, count: 0, canCreate: true };
  }
  if (totalAccess) {
    const rawPlanLimit = plan ? Number((plan as Record<string, unknown>)[options.limitKey]) : NaN;
    const planLimit = Number.isFinite(rawPlanLimit) ? (rawPlanLimit < 0 ? null : rawPlanLimit) : null;
    // Premium garde les limites configurées si elles existent ; sinon illimité.
    if (planLimit === null) {
      return { userId: user.id, limit: null, count: 0, canCreate: true };
    }
  }
  if (!plan) return { userId: user.id, limit: 0, count: 0, canCreate: false };

  const limit = Number((plan as Record<string, unknown>)[options.limitKey]);
  const normalizedLimit = Number.isFinite(limit) ? (limit < 0 ? null : limit) : null;
  const ownerColumn = options.ownerColumn ?? "user_id";
  const { count, error } = await supabase.from(options.table)
    .select("*", { count: "exact", head: true }).eq(ownerColumn, user.id);
  if (error) return { userId: user.id, limit: normalizedLimit, count: 0, canCreate: false };
  const current = count ?? 0;
  return { userId: user.id, limit: normalizedLimit, count: current,
    canCreate: normalizedLimit === null ? true : current < normalizedLimit };
}

export async function getTeamLimitForCurrentUser(): Promise<LimitResult> {
  const { supabase, user, profile, plan, totalAccess } = await getContext();
  if (!user) return { userId: null, limit: 0, count: 0, canCreate: false };
  if (premiumLaunchEnabled) return { userId: user.id, limit: null, count: 0, canCreate: true };
  if (isAdminRole(profile?.platform_role)) return { userId: user.id, limit: null, count: 0, canCreate: true };
  if (!plan) return { userId: user.id, limit: 0, count: 0, canCreate: false };

  const raw = Number((plan as Record<string, unknown>).max_teams);
  const normalizedLimit = Number.isFinite(raw) ? (raw < 0 ? null : raw) : null;
  if (totalAccess && normalizedLimit === null) return { userId: user.id, limit: null, count: 0, canCreate: true };

  // Les équipes scoutées sont des bases d'adversaires : elles ne consomment jamais max_teams.
  const { count, error } = await supabase
    .from("teams")
    .select("*", { count: "exact", head: true })
    .eq("user_id", user.id)
    .neq("team_type", "scout");
  if (error) return { userId: user.id, limit: normalizedLimit, count: 0, canCreate: false };
  const current = count ?? 0;
  return { userId: user.id, limit: normalizedLimit, count: current, canCreate: normalizedLimit === null ? true : current < normalizedLimit };
}
export async function canCreateTeam() { return (await getTeamLimitForCurrentUser()).canCreate; }
export async function getPlaybookLimitForCurrentUser() {
  return getLimitResult({ limitKey: "max_playbooks", table: "playbooks", ownerColumn: "user_id" });
}
export async function canCreatePlaybook() { return (await getPlaybookLimitForCurrentUser()).canCreate; }
export async function getDocumentLimitForCurrentUser() {
  return getLimitResult({ limitKey: "max_documents", table: "user_documents", ownerColumn: "user_id" });
}
export async function canUploadDocument() { return (await getDocumentLimitForCurrentUser()).canCreate; }

export async function getClubSubscriptionAccess(): Promise<ClubSubscriptionAccess> {
  const { user, profile, subscription, plan } = await getContext();
  if (!user) return { userId: null, planId: null, planName: null, planSlug: null,
    hasClubSubscription: false, isAdmin: false,
    limits: { maxCoaches: 0, maxTeams: 0, maxPlayers: 0, maxDocuments: 0, storageGb: 0 } };

  const isAdmin = isAdminRole(profile?.platform_role);
  const isClub = isAdmin || plan?.target === "club" || String(plan?.slug ?? "").startsWith("club-");
  return {
    userId: user.id, planId: subscription?.plan_id ?? plan?.id ?? null,
    planName: isAdmin ? "Accès total CEO" : plan?.name ?? null,
    planSlug: isAdmin ? "ceo-full-access" : plan?.slug ?? null,
    hasClubSubscription: isClub, isAdmin,
    limits: {
      maxCoaches: isAdmin ? null : plan?.max_coaches ?? 0,
      maxTeams: isAdmin ? null : plan?.max_teams ?? 0,
      maxPlayers: isAdmin ? null : plan?.max_players ?? 0,
      maxDocuments: isAdmin ? null : plan?.max_documents ?? 0,
      storageGb: isAdmin ? null : plan?.storage_gb ?? 0,
    },
  };
}

export async function canAccessClubSpace() { return hasAccess("club_space"); }

export async function getClubLimitForCurrentUser(options: {
  table: string; clubId: string; clubColumn?: string;
  limitKey: keyof ClubSubscriptionAccess["limits"];
}): Promise<LimitResult> {
  const access = await getClubSubscriptionAccess();
  if (!access.userId) return { userId: null, limit: 0, count: 0, canCreate: false };
  if (access.isAdmin) return { userId: access.userId, limit: null, count: 0, canCreate: true };
  if (!access.hasClubSubscription) return { userId: access.userId, limit: 0, count: 0, canCreate: false };

  const supabase = await createClient();
  const limit = access.limits[options.limitKey];
  const { count, error } = await supabase.from(options.table)
    .select("*", { count: "exact", head: true })
    .eq(options.clubColumn ?? "club_id", options.clubId);
  if (error) return { userId: access.userId, limit, count: 0, canCreate: false };
  const current = count ?? 0;
  return { userId: access.userId, limit, count: current,
    canCreate: limit === null ? true : current < limit };
}

export async function canCreateClubTeam(clubId: string) {
  return (await getClubLimitForCurrentUser({ table: "club_teams", clubId, limitKey: "maxTeams" })).canCreate;
}
export async function canCreateClubCoach(clubId: string) {
  return (await getClubLimitForCurrentUser({ table: "club_staff", clubId, limitKey: "maxCoaches" })).canCreate;
}
export async function canCreateClubPlayer(clubId: string) {
  return (await getClubLimitForCurrentUser({ table: "club_players", clubId, limitKey: "maxPlayers" })).canCreate;
}
export async function canUploadClubDocument(clubId: string) {
  return (await getClubLimitForCurrentUser({ table: "club_documents", clubId, limitKey: "maxDocuments" })).canCreate;
}
