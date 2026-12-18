/**
 * Paystack Service
 * 
 * Handles Paystack payment validation and verification
 * Follows Single Responsibility Principle - only handles Paystack operations
 */

import axios from 'axios';
import crypto from 'crypto';
import { config } from '../../config/env.js';
import { BadRequestError, ServiceUnavailableError } from '../../common/errors/AppError.js';

/**
 * Verify a Paystack payment reference
 */
export async function verifyPaystackPayment(
    paymentReference: string
): Promise<{
    verified: boolean;
    amount?: number;
    status?: string;
    customer?: {
        email: string;
        name?: string;
    };
    metadata?: Record<string, unknown>;
    error?: string;
    // True when verification could not be performed (provider outage,
    // timeout, throttling, or rejected platform credentials): callers must
    // surface a retryable outcome, never a definitive payment failure.
    unavailable?: boolean;
}> {
    if (!config.paystack.secretKey) {
        throw new ServiceUnavailableError('Paystack secret key not configured');
    }

    try {
        const response = await axios.get(
            `https://api.paystack.co/transaction/verify/${encodeURIComponent(paymentReference)}`,
            {
                timeout: 15000,
                signal: AbortSignal.timeout(15000),
                headers: {
                    Authorization: `Bearer ${config.paystack.secretKey}`,
                },
            }
        );

        const data = response.data.data;

        if (!data || data.status !== 'success') {
            return {
                verified: false,
                error: 'Payment not successful',
            };
        }

        return {
            verified: true,
            amount: data.amount / 100, // Paystack returns amount in kobo, convert to naira
            status: data.status,
            customer: {
                email: data.customer?.email || '',
                name: data.customer?.first_name || data.customer?.last_name || undefined,
            },
            metadata: data.metadata || {},
        };
    } catch (error: unknown) {
        if (axios.isAxiosError(error)) {
            const status = error.response?.status;
            if (status === 404) {
                return {
                    verified: false,
                    error: 'Payment reference not found',
                };
            }
            if (status === undefined || status === 401 || status === 403 || status === 408 || status === 429 || status >= 500) {
                return {
                    verified: false,
                    unavailable: true,
                    error: 'Paystack verification temporarily unavailable',
                };
            }
            return {
                verified: false,
                error: error.response?.data?.message || 'Failed to verify payment',
            };
        }
        return {
            verified: false,
            unavailable: true,
            error: 'Paystack verification temporarily unavailable',
        };
    }
}

/**
 * Check if a payment reference has already been used
 */
export async function checkDuplicatePayment(
    _paymentReference: string
): Promise<boolean> {
    // This will be checked in the database by the controller
    // This function is here for potential future use (e.g., caching)
    return false;
}

export function verifyPaystackWebhookSignature(
    rawBody: Buffer,
    signatureHeader: string | undefined
): boolean {
    // Paystack signs webhook payloads with the integration secret key.
    const secret = config.paystack.secretKey;
    if (!secret || !signatureHeader) {
        return false;
    }
    const hash = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
    const expected = Buffer.from(hash, 'hex');
    const received = Buffer.from(signatureHeader, 'hex');
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

export function generatePaystackReference(): string {
    return `awoof-${Date.now()}-${crypto.randomBytes(16).toString('hex')}`;
}

export class PaystackMutationRejectedError extends BadRequestError {
    constructor() { super('Paystack rejected the payout configuration. Correct it and retry.'); }
}

export class PaystackInitializationRejectedError extends BadRequestError {
    constructor() { super('Payment initialization was rejected. Correct the payment configuration before retrying.'); }
}

export function isDefinitiveInitializationRejection(error: unknown): boolean {
    if (!axios.isAxiosError(error)) return false;
    const response = error.response;
    const detail = response?.data;
    // A reused reference may describe an existing accepted initialization.
    const message = `${detail?.code ?? ''} ${detail?.message ?? ''}`;
    if (/duplicate|already|in.use|used|exists/i.test(message)) return false;
    return [400, 401, 403, 404, 422].includes(response?.status ?? 0) && detail?.status === false;
}

export async function initializePaystackTransaction(params: {
    email: string;
    amountKobo: number;
    reference: string;
    callbackUrl: string;
    metadata: Record<string, unknown>;
    subaccountCode?: string | null;
    transactionChargeKobo?: number;
}): Promise<{ authorizationUrl: string; accessCode: string }> {
    if (!config.paystack.secretKey) {
        throw new BadRequestError('Paystack secret key not configured');
    }

    const body: Record<string, unknown> = {
        email: params.email,
        amount: params.amountKobo,
        reference: params.reference,
        callback_url: params.callbackUrl,
        metadata: params.metadata,
    };

    if (params.subaccountCode) {
        body.subaccount = params.subaccountCode;
        body.transaction_charge = params.transactionChargeKobo ?? 0;
        body.bearer = 'subaccount';
    }

    const response = await axios.post(
        'https://api.paystack.co/transaction/initialize',
        body,
        {
            timeout: 15000,
            signal: AbortSignal.timeout(15000),
            headers: {
                Authorization: `Bearer ${config.paystack.secretKey}`,
            },
        }
    ).catch((error: unknown) => {
        if (isDefinitiveInitializationRejection(error)) throw new PaystackInitializationRejectedError();
        throw error;
    });

    const data = response.data?.data;
    if (!data?.authorization_url) {
        throw new BadRequestError('Paystack initialize failed');
    }

    return {
        authorizationUrl: data.authorization_url,
        accessCode: data.access_code,
    };
}

function requirePaystackSecret(): string {
    if (!config.paystack.secretKey) {
        throw new BadRequestError('Paystack secret key not configured');
    }
    return config.paystack.secretKey;
}

function paystackAuthHeaders() {
    return { Authorization: `Bearer ${requirePaystackSecret()}` };
}

function paystackErrorMessage(error: unknown, fallback: string): string {
    if (axios.isAxiosError(error)) {
        const msg = error.response?.data?.message;
        if (typeof msg === 'string' && msg.trim()) return msg;
    }
    return fallback;
}

export async function listPaystackBanks(): Promise<{ name: string; code: string }[]> {
    try {
        const response = await axios.get('https://api.paystack.co/bank', {
            timeout: 15000,
            signal: AbortSignal.timeout(15000),
            headers: paystackAuthHeaders(),
            params: { country: 'nigeria', currency: 'NGN' },
        });
        const rows = response.data?.data;
        if (!Array.isArray(rows)) {
            throw new BadRequestError('Failed to load banks from Paystack');
        }
        return rows
            .map((b: { name?: string; code?: string }) => ({
                name: String(b.name ?? ''),
                code: String(b.code ?? ''),
            }))
            .filter((b: { name: string; code: string }) => b.name && b.code)
            .sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name));
    } catch (error: unknown) {
        if (error instanceof BadRequestError) throw error;
        throw new BadRequestError(paystackErrorMessage(error, 'Failed to load banks from Paystack'));
    }
}

export async function resolvePaystackAccount(
    bankCode: string,
    accountNumber: string
): Promise<{ accountNumber: string; accountName: string }> {
    try {
        const response = await axios.get('https://api.paystack.co/bank/resolve', {
            timeout: 15000,
            signal: AbortSignal.timeout(15000),
            headers: paystackAuthHeaders(),
            params: {
                bank_code: bankCode,
                account_number: accountNumber,
            },
        });
        const data = response.data?.data;
        if (!data?.account_name) {
            throw new BadRequestError('Could not resolve account name');
        }
        return {
            accountNumber: String(data.account_number ?? accountNumber),
            accountName: String(data.account_name),
        };
    } catch (error: unknown) {
        if (error instanceof BadRequestError) throw error;
        if (axios.isAxiosError(error) && (!error.response || error.code === 'ERR_CANCELED')) {
            throw new ServiceUnavailableError('Bank account resolution is temporarily unavailable. Please retry.');
        }
        throw new BadRequestError(paystackErrorMessage(error, 'Could not resolve bank account'));
    }
}

export async function createPaystackSubaccount(params: {
    businessName: string;
    bankCode: string;
    accountNumber: string;
    percentageCharge: number;
}): Promise<{ subaccountCode: string }> {
    try {
        const response = await axios.post(
            'https://api.paystack.co/subaccount',
            {
                business_name: params.businessName,
                settlement_bank: params.bankCode,
                account_number: params.accountNumber,
                percentage_charge: params.percentageCharge,
            },
            { headers: paystackAuthHeaders(), timeout: 15000, signal: AbortSignal.timeout(15000) }
        );
        const code = response.data?.data?.subaccount_code;
        if (!code) {
            throw new BadRequestError('Paystack did not return a subaccount code');
        }
        return { subaccountCode: String(code) };
    } catch (error: unknown) {
        if (error instanceof BadRequestError) throw error;
        if (isDefinitiveInitializationRejection(error)) throw new PaystackMutationRejectedError();
        throw new BadRequestError(paystackErrorMessage(error, 'Failed to create Paystack subaccount'));
    }
}

export async function updatePaystackSubaccount(
    subaccountCode: string,
    params: {
        businessName: string;
        bankCode: string;
        accountNumber: string;
        percentageCharge: number;
    }
): Promise<{ subaccountCode: string }> {
    try {
        const response = await axios.put(
            `https://api.paystack.co/subaccount/${encodeURIComponent(subaccountCode)}`,
            {
                business_name: params.businessName,
                bank_code: params.bankCode,
                settlement_bank: params.bankCode,
                account_number: params.accountNumber,
                percentage_charge: params.percentageCharge,
            },
            { headers: paystackAuthHeaders(), timeout: 15000, signal: AbortSignal.timeout(15000) }
        );
        const code = response.data?.data?.subaccount_code ?? subaccountCode;
        return { subaccountCode: String(code) };
    } catch (error: unknown) {
        if (error instanceof BadRequestError) throw error;
        if (isDefinitiveInitializationRejection(error)) throw new PaystackMutationRejectedError();
        throw new BadRequestError(paystackErrorMessage(error, 'Failed to update Paystack subaccount'));
    }
}


/** Verify a merchant-account charge. Credentials are selected exclusively by
 * the authenticated vendor, never from request data or platform credentials. */
export async function verifyMerchantPaystackPayment(
    vendorId: string,
    paymentReference: string,
): Promise<{ verified: boolean; amountKobo?: number; currency?: string; metadata?: Record<string, unknown>; error?: string }> {
    const credential = Object.hasOwn(config.paystack.merchantSecretKeys, vendorId)
        ? config.paystack.merchantSecretKeys[vendorId] : undefined;
    // Missing credentials are an Awoof-side configuration outage, not proof
    // the checkout is unpaid: surface retryable 503 like a revoked or rotated
    // merchant secret (401/403) so the report stays available for reconciliation.
    if (!credential?.secret) throw new ServiceUnavailableError('Merchant Paystack verification is not configured');
    try {
        const response = await axios.get(
            `https://api.paystack.co/transaction/verify/${encodeURIComponent(paymentReference)}`,
            { timeout: 15000, signal: AbortSignal.timeout(15000), headers: { Authorization: `Bearer ${credential.secret}` } },
        );
        const data = response.data?.data;
        if (response.data?.status !== true || data?.status !== 'success' || data.reference !== paymentReference) {
            return { verified: false, error: 'Merchant payment not successful' };
        }
        if (data.domain !== credential.domain) {
            return { verified: false, error: 'Merchant payment environment does not match the configured account' };
        }
        if (!Number.isSafeInteger(data.amount) || data.amount <= 0 || data.currency !== 'NGN'
            || !data.metadata || typeof data.metadata !== 'object' || Array.isArray(data.metadata)) {
            return { verified: false, error: 'Merchant payment amount, currency or metadata is invalid' };
        }
        // Reconcile only a fully explained customer-paid fee. Partial debits
        // and unexplained differences must never settle the authorised price.
        const requested = data.requested_amount === undefined ? data.amount : data.requested_amount;
        if (!Number.isSafeInteger(requested) || requested <= 0
            || (data.amount !== requested && (!Number.isSafeInteger(data.fees)
                || data.fees <= 0 || data.amount - requested !== data.fees))) {
            return { verified: false, error: 'Merchant payment requested amount or fee is invalid' };
        }
        return { verified: true, amountKobo: requested, currency: data.currency, metadata: data.metadata };
    } catch (error: unknown) {
        // Provider errors can contain account information; keep the public error generic.
        // An outage is retryable: report 503 so merchants retry instead of
        // treating the checkout as definitively unpaid. Throttling and
        // timeouts are explicitly transient, not rejections. Provider
        // authentication failures (401/403) mean the configured merchant
        // secret was revoked, rotated, or rejected — an Awoof-side
        // configuration problem, not proof the checkout is unpaid — so they
        // surface as 503 too, keeping the report available for reconciliation.
        if (axios.isAxiosError(error) && (!error.response || error.response.status >= 500
            || error.response.status === 401 || error.response.status === 403
            || error.response.status === 408 || error.response.status === 429)) {
            throw new ServiceUnavailableError('Merchant payment verification is temporarily unavailable. Please retry.');
        }
        return { verified: false, error: 'Merchant payment verification failed' };
    }
}
