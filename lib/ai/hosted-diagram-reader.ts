import "server-only";

export function getHostedDiagramReader() {
  const endpoint = process.env.MYBASKET_VISION_URL;
  const token = process.env.MYBASKET_VISION_TOKEN;
  if (!endpoint || !token) return null;
  let url: URL;
  try { url = new URL(endpoint); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const chat = new URL("/api/chat", url);
  const model = process.env.MYBASKET_VISION_MODEL || "qwen3-vl:8b";
  return {
    model,
    async read(prompt: string, image: string, signal: AbortSignal) {
      const response = await fetch(chat, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.any([signal, AbortSignal.timeout(48_000)]),
        body: JSON.stringify({
          model, stream: false, format: "json", think: false,
          options: { temperature: 0, num_predict: 6500 },
          messages: [{
            role: "user", content: prompt,
            images: [image.slice(image.indexOf(",") + 1)],
          }],
        }),
      });
      if (!response.ok) throw Object.assign(new Error("Le moteur MyBasket n’a pas répondu."), { status: response.status });
      const result = await response.json() as { message?: { content?: string }; done_reason?: string };
      if (result.done_reason === "length") throw new Error("La réponse du moteur MyBasket est incomplète.");
      return result.message?.content ?? "";
    },
  };
}
