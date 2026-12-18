export type Campaign = { vendorId: string; offerId: string; reference: string };
export type Binding = Campaign & { receiptId: string };
export type Command = { action: 'authorize' | 'status' | 'cancel' | 'redeem' }
  | { action: 'authorize'; currency: 'NGN'; grossKobo: number; eligibleKobo: number; quoteUntil: string }
  | { action: 'redeem' | 'refund'; amountKobo: number; eventId: string };
export type Decision = { state: 'eligible' | 'active' | 'authorized' | 'cancelled' | 'redeemed' | 'refunded' | 'expired';
  expiresAt: string; applied: boolean; payableKobo?: number; refundedKobo?: number };
export declare function benefitsClient(config: { origin: string; privateKey: string; loopback?: boolean; fetch?: typeof fetch }): {
  campaign(input: Campaign): string;
  exchange(input: Campaign & { code: string; purpose: string }): Promise<Binding>;
  command(binding: Binding, command: Command): Promise<Decision>;
};
