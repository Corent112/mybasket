import InfoPage from "@/components/InfoPage";

export const metadata = { title: "Aide et questions fréquentes · MyBasket" };

export default function Page() {
  return (
    <InfoPage title="Aide et questions fréquentes">
      <section style={{ marginBottom: "1.25rem" }}>
        <h2 style={{ color: "#6B1A2C", fontSize: "1.1rem" }}>{"Où trouver les exercices et les systèmes ?"}</h2>
        <p>{"Ouvre Bibliothèque pour accéder aux exercices, aux systèmes et aux séances."}</p>
      </section>
      <section style={{ marginBottom: "1.25rem" }}>
        <h2 style={{ color: "#6B1A2C", fontSize: "1.1rem" }}>{"Comment dessiner ou importer un système ?"}</h2>
        <p>{"Ouvre Dessin, puis utilise les outils de la Plaquette ou le bouton Importer une photo."}</p>
      </section>
      <section style={{ marginBottom: "1.25rem" }}>
        <h2 style={{ color: "#6B1A2C", fontSize: "1.1rem" }}>{"Comment imprimer une fiche séance ?"}</h2>
        <p>{"Ouvre la séance puis utilise Télécharger PDF ou Imprimer depuis son aperçu."}</p>
      </section>
    </InfoPage>
  );
}
