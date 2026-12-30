import type { ReactNode } from "react";
export default function InfoPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main style={{ maxWidth: 800, margin: "0 auto", padding: "2.5rem 1.25rem 3rem", lineHeight: 1.6 }}>
      <h1 style={{ color: "#6B1A2C", marginBottom: "1.5rem" }}>{title}</h1>
      {children}
      <p style={{ marginTop: "1.5rem" }}>Contact MyBasket · <a href="mailto:contact@mybasket.fr">contact@mybasket.fr</a></p>
    </main>
  );
}
