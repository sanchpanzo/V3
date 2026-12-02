/**
 * Currency rate configuration for display conversion.
 * usdToKzt is the number of KZT per 1 USD.
 * Set usdToKzt to 0 if the current official rate is not known; the UI will
 * prompt for a manual rate and never invent one.
 */
export const RATE_CONFIG = {
  usdToKzt: 0, // TODO: set the current official National Bank of Kazakhstan rate
  rateDate: "",
  rateSource: "National Bank of Kazakhstan",
};