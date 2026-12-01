/**
 * Runtime configuration for the Sales Analytics Platform.
 * Keep secrets out of front-end code. The Chat bot calls /api/chat on the
 * same origin; server.mjs reads API_KEY from environment variables.
 */
export const CONFIG = {
  chatEndpoint: "/api/chat",
  siteName: "Verdant Ledger",
  demoDataPath: "data/demo_sales.csv",
  maxRows: 50000
};
