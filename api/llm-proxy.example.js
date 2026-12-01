/**
 * Example serverless proxy for optional LLM mode.
 * Deploy this on a platform such as Vercel, Netlify Functions, or Cloudflare Workers.
 * Store the provider API key in an environment variable, never in front-end code.
 *
 * Expected request body:
 *   { "question": "...", "context": { "summary": "...", "rows": ... } }
 *
 * The proxy should forward a constrained prompt to the model and return:
 *   { "answer": "..." }
 */

// Example: Vercel Edge/Node handler shape
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = process.env.API_KEY || process.env.LLM_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "API_KEY is not configured." });
  }

  const { question, context } = req.body || {};
  if (!question || typeof question !== "string") {
    return res.status(400).json({ error: "Missing question." });
  }

  const system = [
    "You are a sales analytics assistant.",
    "Answer only from the provided dataset summary.",
    "If the answer is not supported by the data, say so clearly.",
    "Never invent figures. Include units and the exact numbers you use."
  ].join(" ");

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: process.env.LLM_MODEL || "gpt-4o-mini",
      temperature: 0.2,
      messages: [
        { role: "system", content: system },
        { role: "user", content: `Dataset context:\n${JSON.stringify(context).slice(0,12000)}\n\nQuestion: ${question}` }
      ]
    })
  });

  if (!response.ok) {
    const text = await response.text();
    return res.status(502).json({ error: "Upstream model error", detail: text });
  }

  const data = await response.json();
  const answer = data.choices?.[0]?.message?.content?.trim() || "No answer returned.";
  return res.status(200).json({ answer });
}
