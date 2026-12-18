# Analyse de schémas avec le moteur hébergé par MyBasket

L’import photo commence par le scanner dans le navigateur. Les schémas dont
les joueurs et les tracés passent les contrôles locaux arrivent directement en
vérification. L’assistant intervient sur les cas incomplets si le coach l’active.

## Serveur d’inférence

Installer Ollama sur une machine réservée au projet et charger le modèle avec
`ollama pull qwen3-vl:8b`. Laisser Ollama sur le réseau privé. Publier uniquement
`POST /api/chat` via un proxy HTTPS qui vérifie le jeton Bearer, bloque les
autres routes et applique une limite de taille et de concurrence.

Configurer sur Vercel les variables serveur suivantes.

- `MYBASKET_VISION_URL` — origine HTTPS du proxy.
- `MYBASKET_VISION_TOKEN` — secret partagé entre le proxy et Vercel.
- `MYBASKET_VISION_MODEL` — modèle chargé, `qwen3-vl:8b` par défaut.
- `MYBASKET_VISION_REQUIRED=1` — impose ce moteur pour la lecture de schémas,
  même si une clé d’API externe est configurée pour les autres fonctions.

Valider en prévisualisation les trois images de référence et le schéma bordeaux
original. Comparer les numéros, le porteur, la nature et l’ordre des actions
dans Dessin. Vérifier l’import local avec le serveur d’inférence coupé.
