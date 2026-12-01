/**
 * Shared chat limits and settings. Keep these in one place so frontend and
 * backend enforce the same values.
 */
export const CHAT_LIMITS = {
  MAX_INPUT_CHARS: 100,
  MAX_OUTPUT_TOKENS: 500,
  MAX_INPUT_TOKENS: 3000,
  MAX_HISTORY_MESSAGES: 6,
  RATE_LIMIT_REQUESTS: 10,
  RATE_LIMIT_WINDOW_MS: 60_000,
};

export const CHAT_BOT_NAME = "Chat bot";

export const CHAT_CHART_IDS = [
  "chart-trend",
  "chart-category",
  "chart-pareto",
  "chart-region",
  "chart-channel",
  "chart-margin",
  "chart-heatmap",
];
