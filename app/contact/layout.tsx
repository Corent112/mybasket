// app/contact/layout.tsx
import type { ReactNode } from "react";
import "../accompagnement/accompagnement.css"; // réutilise les variables + classes de formulaire
import "./contact.css";

export default function ContactLayout({ children }: { children: ReactNode }) {
  return <div className="acc-scope">{children}</div>;
}
