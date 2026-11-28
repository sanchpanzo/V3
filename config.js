/**
 * Runtime configuration for the Sales Analytics Platform.
 * Keep secrets out of front-end code. For LLM mode, point llmEndpoint
 * to your own serverless proxy (see /api/llm-proxy.example.js).
 */
export const CONFIG = {
  // Set to a deployed proxy URL to enable optional LLM answers.
  // Leave empty to use the deterministic local intent engine.
  llmEndpoint: "",
  llmModel: "gpt-4o-mini",
  siteName: "Verdant Ledger",
  demoDataPath: "data/demo_sales.csv",
  maxRows: 50000
};
