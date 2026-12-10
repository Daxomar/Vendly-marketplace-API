// One door to every payment provider, so orders don't care which one is active.
// Each order stores the provider it started on and always finishes there.
// Moolre joins here later with the same three functions.
import { AppError } from "../../utils/AppError.js";
import { paystack } from "./paystack.js";
import type { Provider } from "./fees.js";

const providers = { paystack } as const;

export function paymentProvider(name: Provider) {
  const provider = (providers as any)[name];
  if (!provider) throw new AppError(503, "PROVIDER_NOT_READY", `Payments through ${name} aren't ready yet. Switch to Paystack in Settings.`);
  return provider as typeof paystack;
}
export type { Provider } from "./fees.js";
