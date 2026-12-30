import InfoPage from "@/components/InfoPage";

export const metadata = { title: "Confidentialité · MyBasket" };

export default function Page() {
  return (
    <InfoPage title="Confidentialité">
      <section style={{ marginBottom: "1.25rem" }}>
        <h2 style={{ color: "#6B1A2C", fontSize: "1.1rem" }}>{"Compte et contenus"}</h2>
        <p>{"MyBasket utilise les informations de ton compte et les contenus que tu enregistres pour te donner accès à tes outils et retrouver ton travail."}</p>
      </section>
      <section style={{ marginBottom: "1.25rem" }}>
        <h2 style={{ color: "#6B1A2C", fontSize: "1.1rem" }}>{"Boutique et commandes"}</h2>
        <p>{"Si tu passes commande, les informations saisies au moment de la commande servent à traiter le paiement, la commande et, le cas échéant, la livraison."}</p>
      </section>
      <section style={{ marginBottom: "1.25rem" }}>
        <h2 style={{ color: "#6B1A2C", fontSize: "1.1rem" }}>{"Questions et demandes sur tes données"}</h2>
        <p>{"Tu peux contacter MyBasket pour poser une question sur tes données ou demander leur accès, leur rectification ou leur suppression. La notice détaillée de confidentialité est en cours de publication."}</p>
      </section>
    </InfoPage>
  );
}
