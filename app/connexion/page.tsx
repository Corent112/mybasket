"use client";

import { premiumLaunchEnabled } from "@/lib/premium-launch";
import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

function safeNextPath(value: string | null) {
  if (!value) return "/mon-compte";
  if (!value.startsWith("/")) return "/mon-compte";
  if (value.startsWith("//")) return "/mon-compte";
  if (value.includes("http://") || value.includes("https://")) return "/mon-compte";
  return value;
}

function ConnexionContent() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNextPath(params.get("next"));
  const supabase = useMemo(() => createClient(), []);

  const requestedMode = params.get("mode");
  const [tab, setTab] = useState<"signin" | "signup" | "reset" | "update">(
    requestedMode === "signup"
      ? "signup"
      : requestedMode === "reset"
        ? "reset"
        : requestedMode === "update-password"
          ? "update"
          : "signin",
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [showSignupPassword, setShowSignupPassword] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");
  const [confirmationEmail, setConfirmationEmail] = useState("");
  const [resendingConfirmation, setResendingConfirmation] = useState(false);

  useEffect(() => {
    const callbackError = params.get("error");
    if (callbackError) {
      setErr(callbackError);
    }

    if (params.get("confirmed") === "1") {
      setInfo("Adresse e-mail confirmée. Tu peux maintenant te connecter.");
    }

    if (params.get("password-updated") === "1") {
      setTab("signin");
      setInfo("Mot de passe modifié avec succès. Tu peux maintenant te connecter.");
    }
  }, [params]);

  useEffect(() => {
    let alive = true;

    async function checkSession() {
      const result = await supabase.auth.getUser();

      if (!alive) return;

      // Une session de récupération doit rester sur l’écran de changement
      // de mot de passe au lieu d’être redirigée dans l’application.
      if (result.data.user && tab !== "update" && requestedMode !== "update-password") {
        router.replace(next);
      }
    }

    void checkSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event: string) => {
      if (!alive) return;

      if (event === "PASSWORD_RECOVERY") {
        setTab("update");
        setErr("");
        setInfo("");
      }
    });

    return () => {
      alive = false;
      subscription.unsubscribe();
    };
  }, [router, supabase, next, tab, requestedMode]);

  function resetMessages() {
    setErr("");
    setInfo("");
  }

  async function resendConfirmation() {
    const cleanEmail =
      (confirmationEmail || email).trim().toLowerCase();

    if (!cleanEmail || resendingConfirmation) return;

    setResendingConfirmation(true);
    setErr("");

    try {
      const response = await fetch(
        "/api/auth/resend-confirmation",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: cleanEmail,
            next,
          }),
        },
      );

      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        setErr(
          payload?.error ||
            "Impossible de renvoyer l’e-mail pour le moment.",
        );
        return;
      }

      setInfo(
        payload?.message ||
          "Si ton compte est en attente, un nouvel e-mail vient d’être envoyé.",
      );
    } finally {
      setResendingConfirmation(false);
    }
  }

  async function submit() {
    if (busy) return;

    resetMessages();

    const cleanEmail = email.trim().toLowerCase();
    const cleanName = name.trim();

    if (!cleanEmail) {
      setErr("Renseigne ton adresse email.");
      return;
    }

    if (tab !== "reset" && password.length < 8) {
      setErr("Le mot de passe doit contenir au moins 8 caractères.");
      return;
    }

    setBusy(true);

    try {
      if (tab === "signin") {
        const { error } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });

        if (error) {
          const unconfirmed =
            error.message.toLowerCase().includes("email not confirmed");
          const message = unconfirmed
            ? "Ton email n’est pas encore confirmé. Tu peux renvoyer le lien ci-dessous."
            : "Identifiants incorrects ou compte non confirmé.";
          if (unconfirmed) setConfirmationEmail(cleanEmail);
          setErr(message);
          return;
        }

        router.replace(next);
        router.refresh();
        return;
      }

      if (tab === "signup") {
        const response = await fetch("/api/auth/signup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: cleanEmail,
            password,
            displayName: cleanName,
            next,
          }),
        });

        const payload = await response.json().catch(() => ({}));

        if (!response.ok) {
          if (payload?.code === "ACCOUNT_EXISTS") {
            setTab("reset");
            setPassword("");
            setInfo("Ton compte existe déjà. Clique sur « Envoyer le lien » pour créer ou réinitialiser ton mot de passe et retrouver tes accès.");
            return;
          }
          setErr(payload?.error || "Impossible de créer le compte.");
          return;
        }

        setConfirmationEmail(cleanEmail);
        setInfo(
          payload?.message ||
            "Compte créé. Vérifie ta boîte mail et clique sur « Confirmer mon inscription ».",
        );
        return;
      }

      if (tab === "update") {
        if (password !== passwordConfirm) {
          setErr("Les deux mots de passe ne correspondent pas.");
          return;
        }

        const { data: userData } = await supabase.auth.getUser();
        if (!userData.user) {
          setErr(
            "Le lien de réinitialisation n’est plus valide. Demande un nouveau lien.",
          );
          setTab("reset");
          return;
        }

        const { error } = await supabase.auth.updateUser({
          password,
        });

        if (error) {
          setErr(
            error.message.toLowerCase().includes("same password")
              ? "Choisis un mot de passe différent de l’ancien."
              : "Impossible de modifier le mot de passe. Demande un nouveau lien de réinitialisation.",
          );
          return;
        }

        // On ferme la session temporaire créée par le lien de récupération.
        // L’utilisateur se reconnecte ensuite avec son nouveau mot de passe.
        await supabase.auth.signOut();

        router.replace("/connexion?password-updated=1");
        router.refresh();
        return;
      }

      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setErr(payload?.error || "Impossible d’envoyer le lien. Réessaie dans quelques minutes.");
        return;
      }
      setInfo(payload.message);
    } catch {
      setErr("La connexion a échoué. Vérifie ton réseau et réessaie.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <style>{CSS}</style>
      <style>{`
        .confirmation-help{
          display:grid;
          gap:7px;
          margin:4px 0 10px;
          padding:12px 14px;
          border:1px solid #eadfd8;
          border-radius:12px;
          background:#fffaf4;
          min-width:0;
        }
        .confirmation-help strong{font-size:.86rem;color:#2b211e}
        .confirmation-help span{font-size:.76rem;line-height:1.45;color:#756861;overflow-wrap:anywhere}
        .confirmation-help .auth-link-btn{margin:2px 0 0}
      `}</style>

      <section className="auth-card">
        <Link href="/" className="auth-logo">
          <span>MB</span>
          MY BASKET
        </Link>

        <h1>
          {tab === "signin"
            ? "S’identifier"
            : tab === "signup"
              ? "Créer un compte"
              : tab === "update"
                ? "Nouveau mot de passe"
                : "Mot de passe oublié"}
        </h1>

        {premiumLaunchEnabled && tab === "signup" && <p>Les outils Premium individuels sont offerts dès l’inscription.</p>}

        {tab !== "update" && <div className="auth-tabs">
          <button
            type="button"
            className={tab === "signin" ? "active" : ""}
            onClick={() => {
              setTab("signin");
              resetMessages();
            }}
          >
            Connexion
          </button>

          <button
            type="button"
            className={tab === "signup" ? "active" : ""}
            onClick={() => {
              setTab("signup");
              resetMessages();
            }}
          >
            Inscription
          </button>
        </div>}

        {tab === "signup" && (
          <label>
            Nom affiché
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Coach Corentin"
              autoComplete="name"
            />
          </label>
        )}

        {tab !== "update" && (
          <label>
            Email
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
            />
          </label>
        )}

        {tab !== "reset" && (
          <label>
            {tab === "update" ? "Nouveau mot de passe" : "Mot de passe"}
            <span className={tab === "signup" ? "password-field" : undefined}>
              <input
                type={tab === "signup" && showSignupPassword ? "text" : "password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={tab === "signin" ? "current-password" : "new-password"}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void submit();
                }}
              />
              {tab === "signup" && (
                <button
                  type="button"
                  className="password-eye"
                  aria-label={showSignupPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                  title={showSignupPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                  onClick={() => setShowSignupPassword((visible) => !visible)}
                >
                  {showSignupPassword ? "◉" : "◌"}
                </button>
              )}
            </span>
          </label>
        )}

        {tab === "update" && (
          <label>
            Confirmer le nouveau mot de passe
            <input
              type="password"
              value={passwordConfirm}
              onChange={(event) => setPasswordConfirm(event.target.value)}
              autoComplete="new-password"
              onKeyDown={(event) => {
                if (event.key === "Enter") void submit();
              }}
            />
          </label>
        )}

        {err && <p className="auth-error">{err}</p>}
        {info && <p className="auth-info">{info}</p>}

        {confirmationEmail && tab !== "update" && tab !== "reset" && (
          <div className="confirmation-help">
            <strong>Tu n’as rien reçu ?</strong>
            <span>
              Vérifie les indésirables puis renvoie le message sans recréer ton compte.
            </span>
            <button
              type="button"
              className="auth-link-btn"
              disabled={resendingConfirmation}
              onClick={() => void resendConfirmation()}
            >
              {resendingConfirmation
                ? "Renvoi en cours…"
                : "Renvoyer l’e-mail de confirmation"}
            </button>
          </div>
        )}

        <button
          type="button"
          className="auth-submit"
          onClick={() => void submit()}
          disabled={
            busy ||
            (tab !== "update" && !email) ||
            (tab !== "reset" && !password) ||
            (tab === "update" && !passwordConfirm)
          }
        >
          {busy
            ? "Patiente…"
            : tab === "signin"
              ? "Se connecter"
              : tab === "signup"
                ? "Créer mon compte"
                : tab === "update"
                  ? "Enregistrer mon nouveau mot de passe"
                  : "Envoyer le lien"}
        </button>

        {tab === "update" ? null : tab === "signin" ? (
          <button
            type="button"
            className="auth-link-btn"
            onClick={() => {
              setTab("reset");
              resetMessages();
            }}
          >
            Mot de passe oublié ?
          </button>
        ) : (
          <button
            type="button"
            className="auth-link-btn"
            onClick={() => {
              setTab("signin");
              resetMessages();
            }}
          >
            J’ai déjà un compte
          </button>
        )}

        <Link href="/" className="auth-back">
          ← Retour à l’accueil
        </Link>
      </section>
    </main>
  );
}

export default function ConnexionPage() {
  return (
    <Suspense fallback={null}>
      <ConnexionContent />
    </Suspense>
  );
}

const CSS = `
.auth-page {
  min-height: 100vh;
  background: linear-gradient(135deg, #6B1A2C, #191920);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  font-family: system-ui, sans-serif;
}

.password-field{position:relative;display:block}
.password-field input{width:100%;padding-right:46px!important}
.password-eye{position:absolute;right:10px;top:50%;transform:translateY(-50%);width:34px;height:34px;border:0;background:transparent;color:#6B1A2C;font-size:22px;line-height:1;cursor:pointer;display:grid;place-items:center;border-radius:50%}
.password-eye:hover{background:#f6ecef}
.password-eye:focus-visible{outline:2px solid #D4A24C;outline-offset:1px}

.auth-card {
  width: 390px;
  max-width: 100%;
  background: #fff;
  border-radius: 18px;
  border-top: 5px solid #D4A24C;
  box-shadow: 0 20px 60px rgba(0,0,0,.35);
  padding: 26px 24px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.auth-logo {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  color: #191920;
  text-decoration: none;
  font-weight: 900;
}

.auth-logo span {
  width: 34px;
  height: 34px;
  border-radius: 8px;
  background: #191920;
  color: #D4A24C;
  display: flex;
  align-items: center;
  justify-content: center;
}

.auth-card h1 {
  text-align: center;
  color: #6B1A2C;
  font-size: 24px;
}

.auth-tabs {
  display: flex;
  background: #F2EEE8;
  padding: 4px;
  border-radius: 12px;
}

.auth-tabs button {
  flex: 1;
  border: 0;
  background: transparent;
  border-radius: 9px;
  padding: 9px;
  cursor: pointer;
  font-weight: 800;
}

.auth-tabs button.active {
  background: #fff;
  color: #6B1A2C;
  box-shadow: 0 1px 5px rgba(0,0,0,.12);
}

.auth-card label {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 13px;
  font-weight: 700;
}

.auth-card input {
  border: 1px solid #D8D2C8;
  border-radius: 10px;
  padding: 11px 12px;
  font-size: 15px;
}

.auth-submit {
  border: 0;
  background: #6B1A2C;
  color: #fff;
  border-radius: 11px;
  padding: 12px;
  font-weight: 900;
  cursor: pointer;
}

.auth-submit:disabled {
  opacity: .5;
  cursor: not-allowed;
}

.auth-link-btn {
  border: 0;
  background: transparent;
  color: #6B1A2C;
  font-weight: 850;
  cursor: pointer;
  padding: 4px;
}

.auth-error {
  background: #FDECEC;
  color: #C0392B;
  padding: 10px;
  border-radius: 10px;
  font-size: 13px;
}

.auth-info {
  background: #EAF6EC;
  color: #1E7B34;
  padding: 10px;
  border-radius: 10px;
  font-size: 13px;
}

.auth-back {
  text-align: center;
  color: #6B6B6B;
  font-size: 13px;
  text-decoration: none;
}
`;

