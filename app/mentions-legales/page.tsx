import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Mentions légales | MyBasket",
};

export default function MentionsLegalesPage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="mb-8 text-3xl font-bold text-[#6b1a2c]">Mentions légales</h1>

      <section aria-labelledby="contact-mybasket" className="mb-8">
        <h2 id="contact-mybasket" className="mb-2 text-xl font-semibold">Contact MyBasket</h2>
        <p>
          <a className="underline" href="mailto:contact@mybasket.fr">contact@mybasket.fr</a>
        </p>
        <p><Link className="underline" href="/contact">Page de contact</Link></p>
      </section>

      <section aria-labelledby="hebergement">
        <h2 id="hebergement" className="mb-2 text-xl font-semibold">Hébergement</h2>
        <address className="not-italic">
          Vercel Inc.<br />
          440 N Barranca Avenue #4133<br />
          Covina, CA 91723, États-Unis
        </address>
        <p><a className="underline" href="https://vercel.com/contact">Contacter Vercel</a></p>
      </section>
    </main>
  );
}
