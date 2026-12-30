import InfoPage from "@/components/InfoPage";

export const metadata = { title: "Mentions légales · MyBasket" };

export default function Page() {
  return (
    <InfoPage title="Mentions légales">
      <section style={{ marginBottom: "1.25rem" }}>
        <h2 style={{ color: "#6B1A2C", fontSize: "1.1rem" }}>{"Site et contact"}</h2>
        <p>{"MyBasket est une plateforme d’outils pour les coachs de basketball, accessible sur mybasket.fr."}</p>
      </section>
      <section style={{ marginBottom: "1.25rem" }}>
        <h2 style={{ color: "#6B1A2C", fontSize: "1.1rem" }}>{"Hébergement de l’application"}</h2>
        <p>{"L’application MyBasket est hébergée sur Vercel."}</p>
      </section>
      <section style={{ marginBottom: "1.25rem" }}>
        <h2 style={{ color: "#6B1A2C", fontSize: "1.1rem" }}>{"Informations sur l’éditeur"}</h2>
        <p>{"Les informations d’identification de l’éditeur sont en cours de publication. Pour toute question, utilise l’adresse de contact ci-dessous."}</p>
      </section>
    </InfoPage>
  );
}
