"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { TESTIMONIALS } from "@/lib/mockData";
import { listExercises } from "@/lib/exercises";
import { rowToSystem, type SystemItem } from "@/lib/systems";
import type { Exercise } from "@/types/exercise";
import HomeSlideVisual from "@/components/home/HomeSlideVisual";
import { DEFAULT_SLIDES, type SliderRow } from "@/lib/home/slider";


const BIG_CARDS = [
  { href: "/bibliotheque", label: "BIBLIOTHÈQUE", image: "/images/home-bibliotheque.png" },
  { href: "/plaquette", label: "DESSIN", image: "/images/home-plaquette.png" },
];

const SMALL_CARDS = [
  { href: "/accompagnement", label: "ACCOMPAGNEMENT", image: "/images/home-accompagnement.png" },
  { href: "/annonces", label: "ANNONCES", image: "/images/home-annonce.png" },
  { href: "/boutique", label: "BOUTIQUE", image: "/images/home-boutique.png" },
];

type LatestItem = (Exercise & { kind: "exercise" }) | (SystemItem & { kind: "system" });
const latestHref = (item: LatestItem) => `/${item.kind === "system" ? "systemes" : "exercices"}/${encodeURIComponent(item.id)}`;
const latestLabel = (item: LatestItem) => item.kind === "system" ? "Système" : "Exercice";

const formatDate = (value?: string | number) => {
  if (!value) return "Date inconnue";

  return new Date(value).toLocaleDateString("fr-FR", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
};

const getLatestImage = (item: LatestItem) => {
  if (item.kind === "system") return item.schemaImages?.find(Boolean) || item.schemaImage || "/images/home-plaquette.png";
  const schemaDataList = Array.isArray((item as any).schemaDataList)
    ? (item as any).schemaDataList
    : Array.isArray((item as any).schema_data_list)
    ? (item as any).schema_data_list
    : [];

  const schemaFromData = schemaDataList.find((schema: any) =>
    typeof schema?.imageData === "string" && schema.imageData.trim()
  )?.imageData;

  // Les cartes « Derniers ajouts » représentent le contenu basket :
  // uniquement un schéma, jamais une photo d’illustration de la fiche.
  return (
    item.schemaImages?.find(Boolean) ||
    schemaFromData ||
    item.diagrams?.find((diagram: any) => diagram?.imageUrl)?.imageUrl ||
    "/images/home-plaquette.png"
  );
};

export default function Home() {
  const router = useRouter();
  const [current, setCurrent] = useState(0);
  const [slides, setSlides] = useState<SliderRow[]>([]);
  const [sliderLoading, setSliderLoading] = useState(true);
  const latestSliderRef = useRef<HTMLDivElement | null>(null);
  const n = slides.length;

  const go = (i: number) => { if (n) setCurrent((i + n) % n); };

  const [latest, setLatest] = useState<LatestItem[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    const systems = async (): Promise<SystemItem[]> => {
      const { data, error } = await createClient().from("systems").select("*")
        .eq("visibility", "public").eq("review_status", "approved")
        .order("created_at", { ascending: false }).order("id", { ascending: false })
        .limit(6).abortSignal(controller.signal);
      if (error) throw error;
      return (data ?? []).map(rowToSystem);
    };
    void Promise.allSettled([listExercises({ limit: 6, signal: controller.signal }), systems()])
      .then(([exercises, officialSystems]) => {
        if (controller.signal.aborted) return;
        const items: LatestItem[] = [
          ...(exercises.status === "fulfilled" ? exercises.value.map(item => ({ ...item, kind: "exercise" as const })) : []),
          ...(officialSystems.status === "fulfilled" ? officialSystems.value.map(item => ({ ...item, kind: "system" as const })) : []),
        ];
        setLatest(items.sort((left, right) =>
          (new Date(right.createdAt ?? 0).getTime() || 0) - (new Date(left.createdAt ?? 0).getTime() || 0)
        ).slice(0, 6));
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    let requestVersion = 0;
    async function refreshSlider() {
      const version = ++requestVersion;
      try {
        const response = await fetch('/api/home/slider', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Slider indisponible');
        const data = await response.json();
        if (!alive || version !== requestVersion) return;
        setSlides(data.configured ? data.slides : DEFAULT_SLIDES);
        setCurrent(0);
      } catch {
        // Preserve the last known state, including an intentionally empty slider.
      } finally { if (alive && version === requestVersion) setSliderLoading(false); }
    }
    void refreshSlider();
    const visible = () => { if (document.visibilityState === 'visible') void refreshSlider(); };
    const changed = (event: StorageEvent) => { if (event.key === 'mybasket:slider-updated') void refreshSlider(); };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('storage', changed);
    return () => { alive = false; controller.abort(); document.removeEventListener('visibilitychange', visible); window.removeEventListener('storage', changed); };
  }, []);


  const scrollLatest = (direction: "prev" | "next") => {
    const el = latestSliderRef.current;
    if (!el) return;

    const amount = el.clientWidth;
    el.scrollBy({
      left: direction === "next" ? amount : -amount,
      behavior: "smooth",
    });
  };

  const [savingFavorite, setSavingFavorite] = useState<string | null>(null);
  const [favoriteNotice, setFavoriteNotice] = useState("");

  async function addLatestFavorite(item: LatestItem) {
    if (savingFavorite) return;
    setSavingFavorite(item.id);
    setFavoriteNotice("");
    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        router.push(`/connexion?next=${encodeURIComponent(latestHref(item))}`);
        return;
      }
      const { error } = await supabase.from("favorites").upsert({
        user_id: user.id,
        item_type: item.kind,
        item_id: item.id,
        title: item.title || latestLabel(item),
        image_url: getLatestImage(item),
      }, { onConflict: "user_id,item_type,item_id" });
      if (error) throw error;
      setFavoriteNotice(`${item.title || latestLabel(item)} ajouté aux favoris.`);
    } catch {
      setFavoriteNotice("Impossible d’ajouter ce contenu aux favoris.");
    } finally {
      setSavingFavorite(null);
    }
  }

  return (
    <>
      <main>
        {(sliderLoading || slides.length > 0) && <section className="hero-slider" aria-label="À la une">
          <div
            className="slides-wrap"
            style={{ transform: `translateX(-${current * 100}%)` }}
          >
            {slides.map((slide) => (
              <div className="slide slide-studio" key={slide.id} aria-hidden={slides[current]?.id !== slide.id} inert={slides[current]?.id !== slide.id}>
                <HomeSlideVisual slide={slide} />
              </div>
            ))}
          </div>

          {slides.length > 1 && <div className="slider-arrows">
            <button className="slider-arrow" onClick={() => go(current - 1)} aria-label="Précédent">‹</button>
            <button className="slider-arrow" onClick={() => go(current + 1)} aria-label="Suivant">›</button>
          </div>}

          <div className="slider-dots">
            {slides.map((_, index) => (
              <button
                key={index}
                className={`slider-dot ${index === current ? "active" : ""}`}
                onClick={() => go(index)}
                aria-label={`Slide ${index + 1}`}
                aria-pressed={index === current}
              />
            ))}
          </div>
        </section>}

        <div className="container">
          <div className="access-grid">
            {BIG_CARDS.map((card) => (
              <Link href={card.href} className="access-card home-photo-card" key={card.href} style={{ backgroundImage: `url("${card.image}")` }}>
                <div className="access-label">{card.label}</div>
              </Link>
            ))}
          </div>

          <div className="access-grid-small">
            {SMALL_CARDS.map((card) => (
              <Link href={card.href} className="access-card small home-photo-card" key={card.href} style={{ backgroundImage: `url("${card.image}")` }}>
                <div className="access-label">{card.label}</div>
              </Link>
            ))}
          </div>

          <section className="latest-home-section">
            <div className="section-title-bar"><h2>LES DERNIERS AJOUTS</h2></div>

            {latest.length === 0 ? (
              <p className="empty-state">Aucun ajout pour le moment.</p>
            ) : (
              <div className="latest-slider-wrap">
                <button className="latest-arrow latest-arrow-left" onClick={() => scrollLatest("prev")} aria-label="Voir les ajouts précédents">‹</button>

                <div className="latest-slider" ref={latestSliderRef}>
                  <div className="latest-slider-track">
                    {latest.map((item) => (
                      <article className="latest-slide-card" key={`${item.kind}:${item.id}`}>
                        <Link href={latestHref(item)} className="latest-slide-link">
                          <div className="latest-slide-img">
                            <img src={getLatestImage(item)} alt="" />
                          </div>
                          <div className="latest-slide-body">
                            <h3>{item.title}</h3>
                            <p>{latestLabel(item)}</p>
                            <small>{formatDate(item.createdAt)}</small>
                          </div>
                        </Link>
                        <button type="button" className="latest-heart" disabled={savingFavorite !== null}
                          aria-label={`Ajouter ${item.title} aux favoris`} onClick={() => void addLatestFavorite(item)}>♥</button>
                      </article>
                    ))}
                  </div>
                </div>

                <button className="latest-arrow latest-arrow-right" onClick={() => scrollLatest("next")} aria-label="Voir les ajouts suivants">›</button>
              </div>
            )}
            {favoriteNotice && <p role="status">{favoriteNotice}</p>}
          </section>

          <section className="testimonialsSection">
            <div className="section-title-bar"><h2>ILS NOUS FONT CONFIANCE</h2></div>

            <div className="testimonialsList">
              {TESTIMONIALS.map((testimonial) => (
                <article className="testimonial-card" key={testimonial.id}>
                  <p className="testimonial-text">“{testimonial.text}”</p>
                  <p className="testimonial-name">{testimonial.name}</p>
                  <p className="testimonial-role">{testimonial.role}</p>
                </article>
              ))}
            </div>
          </section>
        </div>
      </main>

      <style jsx>{`
        .hero-slider { height: clamp(320px, 31.25vw, 520px); }
        .slide-studio { display: block; padding: 0 !important; }
        .slider-arrows { pointer-events: none; }
        .slider-arrow { pointer-events: auto; }
        @media (max-width: 600px) { .hero-slider { height: 330px; min-height: 0; } }

        .hero-slide-button {
          display: inline-flex;
          align-items: center;
          min-height: 44px;
          margin-top: 18px;
          padding: 0 20px;
          border-radius: 8px;
          background: #d4a24c;
          color: #111;
          font-weight: 900;
          text-decoration: none;
        }

        .home-photo-card {
          background-size: cover !important;
          background-position: center !important;
          background-repeat: no-repeat !important;
          background-color: transparent !important;
        }

        .home-photo-card::before,
        .home-photo-card::after {
          display: none !important;
          content: none !important;
          background: none !important;
        }

        .access-label {
          background: rgba(15, 15, 18, 0.78);
          color: #d4a24c;
          padding: 0.45rem 1rem;
          border-radius: 999px;
          margin-bottom: 0.8rem;
        }

        .home-photo-card:hover {
          transform: translateY(-2px);
          border-color: #d4a24c;
        }

        .latest-home-section { margin-top: 2.5rem; }
        .latest-slider-wrap { position: relative; width: 100%; }
        .latest-slider { width: 100%; overflow-x: auto; scroll-snap-type: x mandatory; scroll-behavior: smooth; padding: 0.25rem 0 1.5rem; }
        .latest-slider::-webkit-scrollbar { height: 8px; }
        .latest-slider::-webkit-scrollbar-thumb { background: #d4a24c; border-radius: 999px; }
        .latest-slider-track { display: grid; grid-auto-flow: column; grid-auto-columns: calc((100% - 2rem) / 3); gap: 1rem; }
        .latest-slide-card { position: relative; scroll-snap-align: start; border: 1px solid #c8c8c8; border-radius: 6px; overflow: hidden; background: #fff; }
        .latest-slide-link { display: block; color: inherit; text-decoration: none; }
        .latest-slide-link:focus-visible { outline: 3px solid #6b1a2c; outline-offset: -3px; }
        .latest-slide-img { position: relative; height: 230px; background: #6b1a2c; overflow: hidden; }
        .latest-slide-img img { width: 100%; height: 100%; object-fit: cover; display: block; }
        .latest-heart { position: absolute; top: 14px; right: 14px; width: 46px; height: 46px; border-radius: 50%; background: #fff; color: #6b6b6b; font-size: 1.5rem; display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.18); }
        .latest-slide-body { padding: 1rem 1.2rem 1.35rem; }
        .latest-slide-body h3 { font-size: 1.1rem; font-weight: 900; margin-bottom: 0.35rem; color: #0f0f12; }
        .latest-slide-body p { color: #6b6b6b; font-size: 0.95rem; margin-bottom: 0.4rem; }
        .latest-slide-body small { color: #6b6b6b; font-size: 0.78rem; }
        .latest-arrow { position: absolute; top: 42%; transform: translateY(-50%); z-index: 5; width: 36px; height: 36px; border-radius: 50%; background: rgba(15, 15, 18, 0.9); color: #fff; font-size: 1.6rem; display: flex; align-items: center; justify-content: center; }
        .latest-arrow-left { left: -18px; }
        .latest-arrow-right { right: -18px; }

        @media (max-width: 900px) {
          .latest-slider-track { grid-auto-columns: calc((100% - 1rem) / 2); }
        }

        @media (max-width: 600px) {
          .latest-slider-track { grid-auto-columns: 85%; }
          .latest-slide-img { height: 190px; }
          .latest-arrow { display: none; }
        }
      `}</style>
    </>
  );
}
