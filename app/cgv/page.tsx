import InfoPage from "@/components/InfoPage";

export const metadata = { title: "Conditions d’utilisation et de vente · MyBasket" };

export default function Page() {
  return (
    <InfoPage title="Conditions d’utilisation et de vente">
      <section style={{ marginBottom: "1.25rem" }}>
        <h2 style={{ color: "#6B1A2C", fontSize: "1.1rem" }}>{"Utilisation de MyBasket"}</h2>
        <p>{"MyBasket propose une bibliothèque de contenus basket et des outils de dessin, d’analyse et de gestion d’équipe."}</p>
      </section>
      <section style={{ marginBottom: "1.25rem" }}>
        <h2 style={{ color: "#6B1A2C", fontSize: "1.1rem" }}>{"Questions sur une commande"}</h2>
        <p>{"Pour une question sur un produit, la livraison, un retour ou une commande, contacte MyBasket en précisant la référence de la commande si tu en as une."}</p>
      </section>
      <section style={{ marginBottom: "1.25rem" }}>
        <h2 style={{ color: "#6B1A2C", fontSize: "1.1rem" }}>{"Conditions détaillées"}</h2>
        <p>{"Les conditions détaillées d’utilisation et de vente sont en cours de publication. Pour les obtenir, contacte MyBasket à l’adresse ci-dessous."}</p>
      </section>
    </InfoPage>
  );
}
