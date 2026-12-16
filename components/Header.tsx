"use client";

import { premiumLaunchEnabled } from "@/lib/premium-launch";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";

type HeaderUser = {
  id: string;
  email?: string | null;
};

export default function Header() {
  const supabase = useMemo(() => createClient(), []);

  const [user, setUser] = useState<HeaderUser | null>(null);
  const [cartCount, setCartCount] = useState(0);
  const [cartPulse, setCartPulse] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const previousCountRef = useRef(0);
  const pulseTimeoutRef = useRef<number | null>(null);

  const loadUser = useCallback(async () => {
    try {
      // Le header est présent partout : utiliser d'abord la session locale évite
      // une requête auth réseau sur chaque page et à chaque retour de focus.
      const { data: { session } } = await supabase.auth.getSession();
      const sessionUser = session?.user ?? null;

      if (sessionUser) {
        setUser({ id: sessionUser.id, email: sessionUser.email });
        return sessionUser;
      }

      setUser(null);
      return null;
    } catch (error) {
      console.warn("Header auth indisponible:", error instanceof Error ? error.message : error);
      setUser(null);
      return null;
    }
  }, [supabase]);

  const loadCartCount = useCallback(async () => {
    try {
      const currentUser = await loadUser();

    if (!currentUser) {
      setCartCount(0);
      previousCountRef.current = 0;
      return;
    }

    const { data, error } = await supabase
      .from("cart_items")
      .select("quantity,item_type")
      .eq("user_id", currentUser.id)
      .in("item_type", ["product", "subscription"]);

    if (error) {
      // Le compteur du panier est secondaire : une erreur réseau/Supabase
      // ne doit pas déclencher l'overlay d'erreur Next.js.
      console.warn(
        "Compteur panier temporairement indisponible:",
        error.message || error.code || "Load failed",
      );
      setCartCount(0);
      previousCountRef.current = 0;
      return;
    }

    const total = (data ?? []).reduce(
      (sum: number, item: { quantity?: number | string | null }) =>
        sum + Number(item.quantity ?? 1),
      0,
    );

    if (total > previousCountRef.current) {
      setCartPulse(true);

      if (pulseTimeoutRef.current) {
        window.clearTimeout(pulseTimeoutRef.current);
      }

      pulseTimeoutRef.current = window.setTimeout(() => {
        setCartPulse(false);
      }, 650);
    }

      previousCountRef.current = total;
      setCartCount(total);
    } catch (error) {
      console.warn(
        "Compteur panier temporairement indisponible:",
        error instanceof Error ? error.message : error,
      );
      setCartCount(0);
      previousCountRef.current = 0;
    }
  }, [loadUser, supabase]);

  async function signOut() {
    try {
      await supabase.auth.signOut();
    } catch (error) {
      console.warn("Déconnexion Supabase indisponible:", error instanceof Error ? error.message : error);
    } finally {
      setUser(null);
      setCartCount(0);
      window.location.href = "/";
    }
  }

  useEffect(() => {
    void loadCartCount();

    const { data } = supabase.auth.onAuthStateChange(() => {
      void loadCartCount();
    });

    const refreshCart = () => { void loadCartCount(); };
    window.addEventListener("cart-updated", refreshCart);
    window.addEventListener("focus", refreshCart);

    return () => {
      data.subscription.unsubscribe();
      window.removeEventListener("cart-updated", refreshCart);
      window.removeEventListener("focus", refreshCart);

      if (pulseTimeoutRef.current) {
        window.clearTimeout(pulseTimeoutRef.current);
      }
    };
  }, [loadCartCount, supabase]);

  useEffect(() => {
    if (!mobileOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };

    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileOpen]);

  const closeMobile = () => setMobileOpen(false);

  const resetPlaquette = () => {
    localStorage.removeItem("mybasket_plaquette_load");
    localStorage.removeItem("mybasket_plaquette_result");
    localStorage.removeItem("mybasket_plaquette_mode");
    localStorage.removeItem("mybasket_plaquette_return");
    localStorage.removeItem("mb_plaquette_return_to");
    localStorage.removeItem("mybasket_edit_exercise_id");
    localStorage.removeItem("mybasket_edit_schema_index");
  };

  return (
    <>
      <header className="site-header">
        <div className="site-header-inner">
          <Link href="/" className="site-logo">
            <img
              src="/logo-mybasket02.png"
              alt="MyBasket"
              className="site-logo-img"
            />
          </Link>

          <button
            type="button"
            className={`mobile-menu-toggle ${mobileOpen ? "open" : ""}`}
            onClick={() => setMobileOpen((value) => !value)}
            aria-expanded={mobileOpen}
            aria-controls="mybasket-mobile-navigation"
            aria-label={mobileOpen ? "Fermer le menu" : "Ouvrir le menu"}
          >
            <span />
            <span />
            <span />
          </button>

          <nav className="site-nav">
            <div className="nav-item">
              <Link href="/bibliotheque">BIBLIOTHÈQUE</Link>

              <div className="dropdown">
                <Link href="/exercices">EXERCICES</Link>
                <Link href="/systemes">SYSTÈMES</Link>
                <Link href="/seances">SÉANCES</Link>
              </div>
            </div>

            <Link href="/plaquette?new=1" onClick={resetPlaquette}>
              DESSIN
            </Link>

            <div className="nav-item">
              <Link href="/accompagnement">ACCOMPAGNEMENT</Link>

              <div className="dropdown">
                <Link href="/accompagnement/direction-technique">
                  DIRECTION TECHNIQUE
                </Link>
                <Link href="/accompagnement/formation">FORMATION</Link>
                <Link href="/accompagnement/scouting-video">
                  SCOUTING VIDEO
                </Link>
              </div>
            </div>

            <Link href="/annonces">ANNONCES</Link>
            {!premiumLaunchEnabled && <Link href="/abonnements">ABONNEMENTS</Link>}
            <Link href="/boutique">BOUTIQUE</Link>
          </nav>

          <div className="site-actions">
            {user ? (
              <div className="account-menu">
                <Link href="/mon-compte" className="login-link account-trigger">
                  MON COMPTE 👤
                </Link>

                <div className="account-dropdown">
                  <Link href="/mon-compte?tab=profil">MON PROFIL</Link>
                  <Link href="/mon-compte?tab=equipes">MES ÉQUIPES</Link>
                  <Link href="/mon-compte?tab=management">ANALYSES</Link>
                  <Link href="/mon-compte?tab=messagerie">MESSAGERIE</Link>
                  <button type="button" onClick={signOut}>
                    DÉCONNEXION
                  </button>
                </div>
              </div>
            ) : (
              <Link href="/connexion" className="login-link">
                S&apos;IDENTIFIER 👤
              </Link>
            )}
          </div>
        </div>

        <div
          id="mybasket-mobile-navigation"
          className={`mobile-drawer ${mobileOpen ? "open" : ""}`}
          aria-hidden={!mobileOpen}
        >
          <div className="mobile-drawer-head">
            <img src="/logo-mybasket02.png" alt="MyBasket" />
            <button type="button" onClick={closeMobile} aria-label="Fermer le menu">×</button>
          </div>

          <div className="mobile-drawer-scroll">
            <Link href="/mon-compte?tab=messagerie" onClick={closeMobile}>MESSAGERIE</Link>
            <Link href="/bibliotheque" onClick={closeMobile}>BIBLIOTHÈQUE</Link>
            <div className="mobile-subnav">
              <Link href="/exercices" onClick={closeMobile}>Exercices</Link>
              <Link href="/systemes" onClick={closeMobile}>Systèmes</Link>
              <Link href="/seances" onClick={closeMobile}>Séances</Link>
            </div>

            <Link href="/plaquette?new=1" onClick={() => { resetPlaquette(); closeMobile(); }}>DESSIN</Link>
            <Link href="/accompagnement" onClick={closeMobile}>ACCOMPAGNEMENT</Link>
            <div className="mobile-subnav">
              <Link href="/accompagnement/direction-technique" onClick={closeMobile}>Direction technique</Link>
              <Link href="/accompagnement/formation" onClick={closeMobile}>Formation</Link>
              <Link href="/accompagnement/scouting-video" onClick={closeMobile}>Scouting vidéo</Link>
            </div>

            <Link href="/annonces" onClick={closeMobile}>ANNONCES</Link>
            {!premiumLaunchEnabled && <Link href="/abonnements" onClick={closeMobile}>ABONNEMENTS</Link>}
            <Link href="/boutique" onClick={closeMobile}>BOUTIQUE</Link>

            <div className="mobile-divider" />

            {user ? (
              <>
                <Link href="/mon-compte?tab=profil" onClick={closeMobile}>MON PROFIL</Link>
                <Link href="/mon-compte?tab=equipes" onClick={closeMobile}>MES ÉQUIPES</Link>
                <Link href="/mon-compte?tab=management" onClick={closeMobile}>ANALYSES</Link>
                <button type="button" className="mobile-signout" onClick={signOut}>DÉCONNEXION</button>
              </>
            ) : (
              <Link href="/connexion" onClick={closeMobile}>S&apos;IDENTIFIER</Link>
            )}
          </div>
        </div>

        <button
          type="button"
          className={`mobile-backdrop ${mobileOpen ? "open" : ""}`}
          onClick={closeMobile}
          aria-label="Fermer le menu"
          tabIndex={mobileOpen ? 0 : -1}
        />
      </header>

      <div className="blackbar">
        <div className="icons">
          <Link
            href="/mon-compte/favoris"
            className="icon-link"
            aria-label="Favoris"
          >
            <svg className="favorites-star" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="m12 1.5 3.2 6.7 7.3 1-5.3 5.2 1.3 7.3-6.5-3.5-6.5 3.5 1.3-7.3-5.3-5.2 7.3-1z" style={{ fill: "#ffd166" }} />
            </svg>
          </Link>

          <Link
            href="/panier"
            className={`cart-link ${cartPulse ? "pulse" : ""}`}
            aria-label={`Ouvrir le panier, ${cartCount} produit${
              cartCount > 1 ? "s" : ""
            }`}
          >
            <svg
              className="cart-svg"
              viewBox="0 0 64 54"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M10 8H17L22 32C22.7 35.4 25.6 38 29.1 38H45.3C48.7 38 51.7 35.6 52.5 32.3L56 18H20"
                stroke="white"
                strokeWidth="5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              <circle cx="30" cy="47" r="4" fill="white" />
              <circle cx="47" cy="47" r="4" fill="white" />

              {cartCount > 0 && (
                <g className="badge-group">
                  <circle
                    cx="51"
                    cy="12"
                    r="10"
                    fill="#d4a24c"
                    stroke="#000"
                    strokeWidth="3"
                  />
                  <text
                    x="51"
                    y="16"
                    textAnchor="middle"
                    fontSize="12"
                    fontWeight="900"
                    fill="#111"
                  >
                    {cartCount > 99 ? "99" : cartCount}
                  </text>
                </g>
              )}
            </svg>

            <span className="mini-cart">
              <strong>Panier</strong>
              <small>
                {cartCount} produit{cartCount > 1 ? "s" : ""}
              </small>
              <span>Voir mon panier →</span>
            </span>
          </Link>
        </div>
      </div>

      <style jsx>{`
        .site-header {
          width: 100%;
          height: 76px;
          background: #fff;
          border-bottom: 1px solid #eee;
          position: relative;
          z-index: 1000;
        }

        .site-header-inner {
          max-width: 1400px;
          height: 76px;
          margin: 0 auto;
          padding: 0 20px;
          display: grid;
          grid-template-columns: 120px 1fr 220px;
          align-items: center;
          gap: 20px;
        }

        .site-logo {
          display: flex;
          align-items: center;
        }

        .site-logo-img {
          width: 76px;
          height: 76px;
          object-fit: contain;
        }

        .site-nav {
          display: flex;
          justify-content: center;
          align-items: center;
          gap: 28px;
        }

        .site-nav > :global(a),
        .nav-item > :global(a),
        .site-actions :global(a),
        .login-link {
          text-decoration: none;
          color: #111;
          text-transform: uppercase;
          font-family: Arial, Roboto, sans-serif;
          font-size: 16px;
          font-weight: 900;
          letter-spacing: 0;
          line-height: 1;
          white-space: nowrap;
        }

        .site-nav > :global(a:hover),
        .nav-item > :global(a:hover),
        .site-actions :global(a:hover) {
          color: #6b1a2c;
        }

        .nav-item,
        .account-menu {
          position: relative;
          height: 76px;
          display: flex;
          align-items: center;
        }

        .dropdown,
        .account-dropdown {
          display: none;
          position: absolute;
          top: 76px;
          left: 50%;
          transform: translateX(-50%);
          min-width: 230px;
          background: #fff;
          border-top: 3px solid #c9a227;
          box-shadow: 0 12px 30px rgba(0, 0, 0, 0.16);
          border-radius: 0 0 10px 10px;
          overflow: hidden;
          z-index: 2000;
        }

        .account-dropdown {
          right: 0;
          left: auto;
          transform: none;
          min-width: 220px;
        }

        .dropdown :global(a),
        .account-dropdown :global(a),
        .account-dropdown button {
          display: block;
          width: 100%;
          padding: 16px 18px;
          color: #111;
          background: #fff;
          border: 0;
          text-align: left;
          text-transform: uppercase;
          text-decoration: none;
          font-family: Arial, Roboto, sans-serif;
          font-size: 14px;
          font-weight: 900;
          line-height: 1.2;
          white-space: nowrap;
          cursor: pointer;
        }

        .dropdown :global(a:hover),
        .account-dropdown :global(a:hover),
        .account-dropdown button:hover {
          background: #f5f2eb;
          color: #6b1a2c;
        }

        .nav-item:hover .dropdown,
        .account-menu:hover .account-dropdown {
          display: block;
        }

        .site-actions {
          display: flex;
          justify-content: flex-end;
          align-items: center;
          gap: 12px;
        }

        .blackbar {
          height: 62px;
          background: linear-gradient(180deg, #111 0%, #000 100%);
          border-top: 3px solid #c9a227;
          display: flex;
          align-items: center;
          justify-content: flex-end;
          padding: 0 40px;
          position: relative;
          z-index: 900;
        }

        .icons {
          --cart-width: 64px;
          --cart-height: 54px;
          display: flex;
          align-items: center;
          gap: 22px;
          position: relative;
        }

        .icon-link {
          width: 34px;
          height: 34px;
          display: flex;
          align-items: center;
          justify-content: center;
          background: transparent;
          border: none;
          color: #efbd5a;
          cursor: pointer;
          text-decoration: none;
          line-height: 1;
          transition:
            transform 0.2s ease,
            color 0.2s ease;
        }

        .favorites-star {
          display: block;
          width: calc(var(--cart-height) * .6);
          height: calc(var(--cart-height) * .6);
          flex: none;
          filter: drop-shadow(0 0 4px #efbd5a44);
        }

        .icon-link:focus-visible {
          outline: 2px solid #efbd5a;
          outline-offset: 4px;
          border-radius: 4px;
        }

        .cart-link {
          width: var(--cart-width);
          height: var(--cart-height);
          display: flex;
          align-items: center;
          justify-content: center;
          text-decoration: none;
          color: #fff;
          overflow: visible;
          position: relative;
          transition: transform 0.2s ease;
        }

        .cart-svg {
          width: var(--cart-width);
          height: var(--cart-height);
          display: block;
          overflow: visible;
          filter: drop-shadow(0 0 4px rgba(255, 255, 255, 0.18));
          transition:
            transform 0.2s ease,
            filter 0.2s ease;
        }

        .cart-link:hover .cart-svg {
          transform: scale(1.06);
          filter: drop-shadow(0 0 8px rgba(255, 255, 255, 0.28));
        }

        .cart-link.pulse .cart-svg {
          animation: cartBounce 0.62s ease;
        }

        .cart-link.pulse .badge-group {
          transform-origin: 51px 12px;
          animation: badgePop 0.62s ease;
        }

        .mini-cart {
          position: absolute;
          top: 58px;
          right: 0;
          width: 190px;
          padding: 14px 16px;
          border-radius: 14px;
          background: #fff;
          color: #111;
          border: 1px solid rgba(212, 162, 76, 0.45);
          box-shadow: 0 18px 40px rgba(0, 0, 0, 0.22);
          opacity: 0;
          pointer-events: none;
          transform: translateY(8px);
          transition:
            opacity 0.2s ease,
            transform 0.2s ease;
          z-index: 3000;
          font-family: Arial, Roboto, sans-serif;
        }

        .mini-cart::before {
          content: "";
          position: absolute;
          top: -7px;
          right: 22px;
          width: 14px;
          height: 14px;
          background: #fff;
          border-left: 1px solid rgba(212, 162, 76, 0.45);
          border-top: 1px solid rgba(212, 162, 76, 0.45);
          transform: rotate(45deg);
        }

        .mini-cart strong {
          display: block;
          color: #6b1a2c;
          font-size: 14px;
          font-weight: 900;
          text-transform: uppercase;
          margin-bottom: 5px;
        }

        .mini-cart small {
          display: block;
          color: #555;
          font-size: 12px;
          font-weight: 800;
          margin-bottom: 8px;
        }

        .mini-cart span {
          display: block;
          color: #d4a24c;
          font-size: 12px;
          font-weight: 900;
          text-transform: uppercase;
        }

        .cart-link:hover .mini-cart {
          opacity: 1;
          pointer-events: auto;
          transform: translateY(0);
        }

        .icon-link:hover,
        .cart-link:hover {
          transform: translateY(-2px);
        }

        @keyframes cartBounce {
          0% {
            transform: scale(1);
          }
          30% {
            transform: scale(1.16) rotate(-5deg);
          }
          55% {
            transform: scale(0.94) rotate(3deg);
          }
          80% {
            transform: scale(1.05) rotate(0deg);
          }
          100% {
            transform: scale(1);
          }
        }

        @keyframes badgePop {
          0% {
            transform: scale(1);
          }
          35% {
            transform: scale(1.35);
          }
          70% {
            transform: scale(0.9);
          }
          100% {
            transform: scale(1);
          }
        }

        .mobile-menu-toggle,
        .mobile-drawer,
        .mobile-backdrop {
          display: none;
        }

        @media (max-width: 980px) {
          .site-header {
            height: 68px;
            position: sticky;
            top: 0;
          }

          .site-header-inner {
            height: 68px;
            display: grid;
            grid-template-columns: 56px 1fr auto;
            gap: 10px;
            padding: 0 14px;
          }

          .site-logo {
            justify-self: center;
            grid-column: 2;
          }

          .site-logo-img {
            width: 58px;
            height: 58px;
          }

          .site-nav {
            display: none;
          }

          .site-actions {
            grid-column: 3;
            grid-row: 1;
          }

          .site-actions .account-menu > :global(a),
          .site-actions > :global(a) {
            display: none;
          }

          .mobile-menu-toggle {
            display: inline-flex;
            grid-column: 1;
            grid-row: 1;
            width: 42px;
            height: 42px;
            border: 1px solid #e8e0d6;
            border-radius: 11px;
            background: #fff;
            align-items: center;
            justify-content: center;
            flex-direction: column;
            gap: 5px;
            z-index: 3050;
          }

          .mobile-menu-toggle span {
            width: 19px;
            height: 2px;
            border-radius: 999px;
            background: #6b1a2c;
            transition: transform .2s ease, opacity .2s ease;
          }

          .mobile-menu-toggle.open span:nth-child(1) {
            transform: translateY(7px) rotate(45deg);
          }
          .mobile-menu-toggle.open span:nth-child(2) { opacity: 0; }
          .mobile-menu-toggle.open span:nth-child(3) {
            transform: translateY(-7px) rotate(-45deg);
          }

          .mobile-drawer {
            display: flex;
            position: fixed;
            inset: 0 auto 0 0;
            width: min(86vw, 380px);
            height: 100dvh;
            background: #fff;
            z-index: 3200;
            flex-direction: column;
            transform: translateX(-105%);
            transition: transform .25s ease;
            box-shadow: 22px 0 60px rgba(0,0,0,.22);
          }

          .mobile-drawer.open { transform: translateX(0); }

          .mobile-drawer-head {
            min-height: 72px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 8px 16px;
            border-bottom: 1px solid #ece4da;
          }

          .mobile-drawer-head img {
            width: 58px;
            height: 58px;
            object-fit: contain;
          }

          .mobile-drawer-head button {
            width: 40px;
            height: 40px;
            border-radius: 50%;
            background: #f7f2ec;
            color: #6b1a2c;
            font-size: 28px;
            line-height: 1;
          }

          .mobile-drawer-scroll {
            padding: 12px 16px 28px;
            overflow-y: auto;
            overscroll-behavior: contain;
            -webkit-overflow-scrolling: touch;
          }

          .mobile-drawer-scroll > :global(a),
          .mobile-signout {
            display: flex;
            width: 100%;
            min-height: 48px;
            align-items: center;
            padding: 0 10px;
            border-radius: 9px;
            color: #181413;
            font-weight: 900;
            font-size: 15px;
            text-align: left;
          }

          .mobile-drawer-scroll > :global(a:hover),
          .mobile-signout:hover { background: #fbf4ea; color: #6b1a2c; }

          .mobile-subnav {
            display: grid;
            gap: 2px;
            padding: 0 0 7px 14px;
          }

          .mobile-subnav :global(a) {
            padding: 8px 10px;
            border-left: 2px solid #d4a24c;
            color: #766a64;
            font-size: 13px;
            font-weight: 800;
          }

          .mobile-divider {
            height: 1px;
            margin: 10px 0;
            background: #ece4da;
          }

          .mobile-signout {
            border: 0;
            background: transparent;
          }

          .mobile-backdrop {
            display: block;
            position: fixed;
            inset: 0;
            z-index: 3100;
            background: rgba(0,0,0,.45);
            opacity: 0;
            pointer-events: none;
            transition: opacity .2s ease;
          }

          .mobile-backdrop.open {
            opacity: 1;
            pointer-events: auto;
          }

          .blackbar {
            height: 50px;
            padding: 0 14px;
          }

          .icons { gap: 12px; --cart-width: 52px; --cart-height: 44px; }
          .icon-link { width: 32px; height: 32px; }
          .mini-cart { display: none; }
        }

        @media (min-width: 981px) and (max-width: 1200px) {
          .site-header-inner {
            grid-template-columns: 110px 1fr 210px;
          }

          .site-nav {
            gap: 18px;
          }

          .site-nav > :global(a),
          .nav-item > :global(a),
          .site-actions :global(a),
          .login-link {
            font-size: 13px;
          }
        }

        @media (max-width: 520px) {
          .site-header-inner { padding: 0 10px; }
          .blackbar { padding: 0 10px; }
          .mobile-drawer { width: min(92vw, 360px); }
        }
      `}</style>
    </>
  );
}