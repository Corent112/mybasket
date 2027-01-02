import type { NextRequest } from "next/server";

/**
 * URL publique de MyBasket.
 *
 * Priorité :
 * 1. NEXT_PUBLIC_SITE_URL configurée sur Vercel (recommandé)
 * 2. NEXT_PUBLIC_APP_URL
 * 3. origine réelle de la requête (domaine actuellement utilisé)
 * 4. fallback Vercel
 */
export function getSiteUrl(request?: NextRequest | Request | null) {
  const configured =
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "";

  if (configured.trim()) {
    return configured.trim().replace(/\/$/, "");
  }

  if (request) {
    try {
      return new URL(request.url).origin.replace(/\/$/, "");
    } catch {
      // fallback plus bas
    }
  }

  // Domaine public MyBasket. On évite volontairement le domaine technique
  // Vercel dans les e-mails d'authentification pour améliorer la délivrabilité.
  return "https://mybasket.fr";
}

export function safeInternalPath(
  value: unknown,
  fallback = "/mon-compte",
) {
  const path = String(value || fallback).trim();

  if (!path.startsWith("/")) return fallback;
  if (path.startsWith("//") || /[\\\x00-\x20\x7f]/.test(path)) return fallback;
  try { if(new URL(path,"https://mybasket.invalid").origin!=="https://mybasket.invalid")return fallback; } catch { return fallback; }
  if (/^\/\s*https?:\/\//i.test(path)) return fallback;

  return path;
}

export function absoluteSiteUrl(
  path: string,
  request?: NextRequest | Request | null,
) {
  const safePath = safeInternalPath(path, "/");
  return `${getSiteUrl(request)}${safePath}`;
}

// Vercel redirige mybasket.fr vers www.mybasket.fr. Les liens d'authentification
// et les cookies de session doivent donc utiliser le même domaine canonique.
const AUTH_PUBLIC_ORIGIN = "https://www.mybasket.fr";
const AUTH_PUBLIC_HOSTS = new Set([
  "mybasket.fr",
  "www.mybasket.fr",
  "mybasket.vercel.app",
]);

export function getAuthSiteUrl(request: Request) {
  if (AUTH_PUBLIC_HOSTS.has(new URL(request.url).hostname)) {
    return AUTH_PUBLIC_ORIGIN;
  }
  const siteUrl = getSiteUrl(request);
  return AUTH_PUBLIC_HOSTS.has(new URL(siteUrl).hostname)
    ? AUTH_PUBLIC_ORIGIN
    : siteUrl;
}

/** Les anciens liens token_hash restent valides, sans redirection en boucle.
 *  Les codes PKCE, liés au navigateur d'origine, ne changent pas de domaine.
 */
export function getAuthCallbackRedirect(requestUrl: string): URL | null {
  const url = new URL(requestUrl);
  if (
    url.searchParams.get("code") ||
    !url.searchParams.get("token_hash") ||
    !AUTH_PUBLIC_HOSTS.has(url.hostname) ||
    url.origin === AUTH_PUBLIC_ORIGIN
  ) {
    return null;
  }

  const destination = new URL("/auth/callback", AUTH_PUBLIC_ORIGIN);
  destination.search = url.search;
  return destination;
}
