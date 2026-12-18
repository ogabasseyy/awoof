/**
 * Vendor Integration Page
 * 
 * Integration guide and configuration for vendors
 */

'use client';

import { useState, useEffect } from 'react';
import { BarChart3, CreditCard, LayoutDashboard, LifeBuoy, Puzzle, Settings, ShoppingBag, Tag, Code, Key, Copy, Check, CheckCircle2, AlertCircle } from 'lucide-react';
import Link from 'next/link';
import BenefitPreview from './BenefitPreview';
import ProtectedRoute from '@/components/ProtectedRoute';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DashboardLayout } from '@/components/dashboard';
import type { User } from '@/lib/auth';
import apiClient from '@/lib/api-client';
import toast from 'react-hot-toast';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { getApiErrorMessage } from '@/lib/api-error';
import { resolveDisclosureOrigins } from '@/lib/widget-origins';

const iconProps = { className: 'h-5 w-5', strokeWidth: 1.5, fill: 'currentColor' as const };

const primaryNavItems = [
    { id: 'dashboard', label: 'Dashboard', href: '/vendor/dashboard', icon: <LayoutDashboard {...iconProps} /> },
    { id: 'manage-deals', label: 'Manage Deals', href: '/vendor/deals', icon: <Tag {...iconProps} /> },
    { id: 'orders', label: 'Orders', href: '/vendor/orders', icon: <ShoppingBag {...iconProps} /> },
    { id: 'analytics', label: 'Analytics', href: '/vendor/analytics', icon: <BarChart3 {...iconProps} /> },
    { id: 'payment', label: 'Payment', href: '/vendor/payment', icon: <CreditCard {...iconProps} /> },
    { id: 'integration', label: 'Integration', href: '/vendor/integration', icon: <Puzzle {...iconProps} /> },
];

const secondaryNavItems = [
    { id: 'support', label: 'Support', href: '/vendor/support', icon: <LifeBuoy {...iconProps} /> },
    { id: 'settings', label: 'Settings', href: '/vendor/settings', icon: <Settings {...iconProps} /> },
];

interface ApiKeyInfo {
    hasApiKey: boolean;
    keyInfo?: {
        name: string;
        rateLimit: number;
        usageCount: number;
        createdAt: string;
        expiresAt: string | null;
        status: string;
    };
}

interface PaymentSettings {
    paymentMethod: 'awoof' | 'vendor_website' | null;
    paystackSubaccountCode: string | null;
}

interface WidgetConfig {
    vendorId: string;
    allowedDomains: string[];
    allowedOrigins?: string[];
    apiKey: string;
    status: string;
}

export default function VendorIntegrationPage() {
    const { user, logout } = useAuth();
    const confirm = useConfirm();
    const [apiKey, setApiKey] = useState<string | null>(null);
    const [apiKeyInfo, setApiKeyInfo] = useState<ApiKeyInfo | null>(null);
    const [isGeneratingApiKey, setIsGeneratingApiKey] = useState(false);
    const [isLoading, setIsLoading] = useState(true);
    const [copiedText, setCopiedText] = useState<string | null>(null);
    const [paymentSettings, setPaymentSettings] = useState<PaymentSettings | null>(null);
    const [activeTab, setActiveTab] = useState<'overview' | 'widget' | 'api' | 'webhook'>('overview');
    const [widgetConfig, setWidgetConfig] = useState<WidgetConfig | null>(null);
    const [widgetConfigLoading, setWidgetConfigLoading] = useState(false);
    const [newDomain, setNewDomain] = useState('');
    const [savingWidgetConfig, setSavingWidgetConfig] = useState(false);

    type VendorProfile = { companyName?: string | null; name?: string | null };
    const extendedUser = user as (User & { profile?: VendorProfile }) | null;
    const companyName = extendedUser?.profile?.companyName ?? null;
    const displayName = companyName ?? extendedUser?.profile?.name ?? extendedUser?.email ?? 'Vendor';

    // Get API base URL
    const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5001';

    useEffect(() => {
        fetchIntegrationData();
    }, []);

    useEffect(() => {
        if (activeTab === 'widget') {
            fetchWidgetConfig();
        }
    }, [activeTab]);

    const fetchWidgetConfig = async () => {
        try {
            setWidgetConfigLoading(true);
            const res = await apiClient.get('/vendors/widget-config');
            setWidgetConfig(res.data?.data ?? null);
        } catch {
            setWidgetConfig(null);
        } finally {
            setWidgetConfigLoading(false);
        }
    };

    const fetchIntegrationData = async () => {
        try {
            setIsLoading(true);
            const [apiKeyRes, settingsRes] = await Promise.all([
                apiClient.get('/vendors/payment/api-key').catch(() => ({ data: { data: { hasApiKey: false } } })),
                apiClient.get('/vendors/payment/settings').catch(() => null),
            ]);

            setApiKeyInfo(apiKeyRes.data.data);

            // If API key exists but not shown, indicate it exists
            if (apiKeyRes.data.data.hasApiKey && !apiKeyRes.data.data.apiKey) {
                setApiKey((current) => current && current !== '***hidden***' ? current : '***hidden***');
            }

            if (settingsRes?.data?.data?.settings) {
                setPaymentSettings({
                    paymentMethod: settingsRes.data.data.settings.paymentMethod || null,
                    paystackSubaccountCode: settingsRes.data.data.settings.paystackSubaccountCode || null,
                });
            }
        } catch (error: unknown) {
            console.error('Error fetching integration data:', error);
        } finally {
            setIsLoading(false);
        }
    };

    const handleGenerateApiKey = async () => {
        const ok = await confirm({
            title: 'Generate new API key?',
            description: 'This will revoke your existing key. Copy the new key immediately — it will not be shown again.',
            confirmLabel: 'Generate key',
            variant: 'destructive',
        });
        if (!ok) return;

        try {
            setIsGeneratingApiKey(true);
            const response = await apiClient.post('/vendors/payment/api-key');
            const newApiKey = response.data.data.apiKey;
            setApiKey(newApiKey);
            toast.success('API key generated — copy it now');
            await fetchIntegrationData();
        } catch (error: unknown) {
            console.error('Error generating API key:', error);
            toast.error(getApiErrorMessage(error, 'Failed to generate API key'));
        } finally {
            setIsGeneratingApiKey(false);
        }
    };

    const copyToClipboard = async (text: string, label: string) => {
        try {
            await navigator.clipboard.writeText(text);
            setCopiedText(label);
            setTimeout(() => setCopiedText(null), 2000);
        } catch (error) {
            console.error('Failed to copy:', error);
        }
    };

    const getIntegrationStatus = () => {
        const hasApiKey = apiKeyInfo?.hasApiKey || false;
        const hasPaystackConfig = !!paymentSettings?.paystackSubaccountCode;

        // Vendor Website selection is disabled, so readiness on the enabled
        // mode comes from actual setup signals rather than the stored method.
        if (hasApiKey && hasPaystackConfig) {
            return { status: 'partial', message: 'Settings saved — checkout and payment validation pending' };
        } else if (hasApiKey || hasPaystackConfig) {
            return { status: 'started', message: 'Setup underway — complete the remaining steps' };
        } else {
            return { status: 'not_started', message: 'Integration not started' };
        }
    };

    if (isLoading) {
        return (
            <ProtectedRoute requiredRole="vendor">
                <DashboardLayout
                    navItems={primaryNavItems}
                    secondaryNavItems={secondaryNavItems}
                    pageTitle="Integration"
                    onLogout={logout}
                    logoutLabel="Log out"
                    user={{
                        name: displayName,
                        email: user?.email ?? null,
                        roleLabel: 'Vendor',
                        secondaryText: companyName ?? undefined,
                        profileHref: '/vendor/settings/profile',
                        avatarUrl: null,
                    }}
                >
                    <div className="flex items-center justify-center rounded-2xl bg-white p-12 shadow-sm">
                        <p className="text-slate-500">Loading integration settings...</p>
                    </div>
                </DashboardLayout>
            </ProtectedRoute>
        );
    }

    const integrationStatus = getIntegrationStatus();

    return (
        <ProtectedRoute requiredRole="vendor">
            <DashboardLayout
                navItems={primaryNavItems}
                secondaryNavItems={secondaryNavItems}
                pageTitle="Integration"
                onLogout={logout}
                logoutLabel="Log out"
                user={{
                    name: displayName,
                    email: user?.email ?? null,
                    roleLabel: 'Vendor',
                    secondaryText: companyName ?? undefined,
                    profileHref: '/vendor/settings/profile',
                    avatarUrl: null,
                }}
            >
                <div className="space-y-6">
                    {/* Integration Status */}
                    <div className={`rounded-2xl border p-6 shadow-sm ${integrationStatus.status === 'complete' ? 'border-green-200 bg-green-50' :
                        integrationStatus.status === 'partial' ? 'border-yellow-200 bg-yellow-50' :
                            integrationStatus.status === 'started' ? 'border-blue-200 bg-blue-50' :
                                'border-slate-200 bg-white'
                        }`}>
                        <div className="flex items-center gap-3">
                            {integrationStatus.status === 'complete' ? (
                                <CheckCircle2 className="h-6 w-6 text-green-600" />
                            ) : integrationStatus.status === 'partial' ? (
                                <AlertCircle className="h-6 w-6 text-yellow-600" />
                            ) : (
                                <AlertCircle className="h-6 w-6 text-slate-400" />
                            )}
                            <div>
                                <h2 className="text-lg font-semibold text-slate-900">Integration Status</h2>
                                <p className="text-sm text-slate-600">{integrationStatus.message}</p>
                            </div>
                        </div>
                    </div>

                    {/* Tabs */}
                    <div className="border-b border-slate-200">
                        <nav className="-mb-px flex space-x-8">
                            <button
                                onClick={() => setActiveTab('overview')}
                                className={`whitespace-nowrap border-b-2 px-1 py-4 text-sm font-medium ${activeTab === 'overview'
                                    ? 'border-blue-500 text-blue-600'
                                    : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-700'
                                    }`}
                            >
                                Overview
                            </button>
                            <button
                                onClick={() => setActiveTab('widget')}
                                className={`whitespace-nowrap border-b-2 px-1 py-4 text-sm font-medium ${activeTab === 'widget'
                                    ? 'border-blue-500 text-blue-600'
                                    : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-700'
                                    }`}
                            >
                                Checkout origins
                            </button>
                            <button
                                onClick={() => setActiveTab('api')}
                                className={`whitespace-nowrap border-b-2 px-1 py-4 text-sm font-medium ${activeTab === 'api'
                                    ? 'border-blue-500 text-blue-600'
                                    : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-700'
                                    }`}
                            >
                                API Configuration
                            </button>
                            <button
                                onClick={() => setActiveTab('webhook')}
                                className={`whitespace-nowrap border-b-2 px-1 py-4 text-sm font-medium ${activeTab === 'webhook'
                                    ? 'border-blue-500 text-blue-600'
                                    : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-700'
                                    }`}
                            >
                                Payment events
                            </button>
                        </nav>
                    </div>

                    {/* Overview Tab */}
                    {activeTab === 'overview' && (
                        <div className="space-y-6">
                            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                                <h2 className="mb-4 text-lg font-semibold text-slate-900">Quick Start Guide</h2>
                                <div className="space-y-4">
                                    <div className="flex items-start gap-4">
                                        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-100 text-sm font-semibold text-blue-600">
                                            1
                                        </div>
                                        <div className="flex-1">
                                            <h3 className="font-semibold text-slate-900">Choose Payment Method</h3>
                                            <p className="mt-1 text-sm text-slate-600">
                                                Go to{' '}
                                                <a href="/vendor/payment" className="text-blue-600 hover:underline">
                                                    Payment Settings
                                                </a>{' '}
                                                and keep &quot;Awoof Platform&quot; selected (&quot;Vendor Website&quot; is unavailable while merchant verification is being replaced).
                                            </p>
                                        </div>
                                    </div>

                                    <div className="flex items-start gap-4">
                                        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-100 text-sm font-semibold text-blue-600">
                                            2
                                        </div>
                                        <div className="flex-1">
                                            <h3 className="font-semibold text-slate-900">Implement hosted checkout</h3>
                                            <p className="mt-1 text-sm text-slate-600">
                                                Use the hosted claim and fixed merchant callback in the Developer guide. Save allowed domains in Checkout origins. The hosted widget is unavailable for general installation; see the Widget Integration section in Checkout origins for the controlled pilot status.
                                            </p>
                                        </div>
                                    </div>

                                    <div className="flex items-start gap-4">
                                        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-100 text-sm font-semibold text-blue-600">
                                            3
                                        </div>
                                        <div className="flex-1">
                                            <h3 className="font-semibold text-slate-900">Configure Payment Tracking</h3>
                                            <p className="mt-1 text-sm text-slate-600">
                                                Confirm payment on your backend, then report the checkout-bound benefit authorization. Independent Paystack accounts require separate merchant-secret configuration; see Payment events and the Developer guide.
                                            </p>
                                        </div>
                                    </div>

                                    <div className="flex items-start gap-4">
                                        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-100 text-sm font-semibold text-blue-600">
                                            4
                                        </div>
                                        <div className="flex-1">
                                            <h3 className="font-semibold text-slate-900">Test Integration</h3>
                                            <p className="mt-1 text-sm text-slate-600">
                                                Test the complete flow: student verification → discount application → payment processing → transaction tracking.
                                            </p>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className="grid gap-4 md:grid-cols-2">
                                <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                                    <div className="flex items-center gap-3">
                                        <Code className="h-6 w-6 text-blue-600" />
                                        <h3 className="text-lg font-semibold text-slate-900">Widget Status</h3>
                                    </div>
                                    <p className="mt-2 text-sm text-slate-600">
                                        Browser widget unavailable for general installation; hosted checkout requires merchant backend validation. See the Widget Integration section in Checkout origins for the controlled pilot status.
                                    </p>
                                </div>

                                <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                                    <div className="flex items-center gap-3">
                                        <Key className="h-6 w-6 text-blue-600" />
                                        <h3 className="text-lg font-semibold text-slate-900">API Key Status</h3>
                                    </div>
                                    <p className="mt-2 text-sm text-slate-600">
                                        {apiKeyInfo?.hasApiKey
                                            ? `Stored (${apiKeyInfo.keyInfo?.usageCount || 0} requests; ${apiKeyInfo.keyInfo?.status || 'status unavailable'})`
                                            : 'No API key generated'}
                                    </p>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Widget Integration Tab */}
                    {activeTab === 'widget' && (
                        <div className="space-y-6">
                            {process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_BENEFIT_PREVIEW === 'true' && widgetConfig &&
                                <BenefitPreview vendorId={widgetConfig.vendorId} origins={widgetConfig.allowedOrigins ?? []} />}
                            {/* Widget config: allowed domains + API key */}
                            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                                <h2 className="mb-2 text-lg font-semibold text-slate-900">Checkout origin settings</h2>
                                <p className="mb-4 text-sm text-slate-600">
                                    Add the HTTPS hostnames for your merchant checkout (standard port 443). Saving authorizes those exact HTTPS origins for student disclosure consent; it does not validate your callback or enable a widget.
                                </p>
                                {widgetConfigLoading ? (
                                    <p className="text-slate-500 text-sm">Loading...</p>
                                ) : widgetConfig ? (
                                    <div className="space-y-4">
                                        <div>
                                            <p className="mb-3 text-sm">Vendor ID <code className="break-all select-all">{widgetConfig.vendorId}</code></p>
                                            <Label className="mb-2 block">Widget API key</Label>
                                            <div className="flex gap-2">
                                                <Input
                                                    value={widgetConfig.apiKey}
                                                    readOnly
                                                    className="flex-1 font-mono text-sm"
                                                />
                                                <Button type="button" variant="outline" size="sm" onClick={() => copyToClipboard(widgetConfig.apiKey, 'widget-api-key')}>
                                                    {copiedText === 'widget-api-key' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                                                </Button>
                                            </div>
                                            <p className="mt-1 text-xs text-slate-500">This is a public site key for an approved widget installation. Keep the separate merchant server key out of browser code.</p>
                                        </div>
                                        <div>
                                            <Label className="mb-2 block">Allowed domains</Label>
                                            {widgetConfig.allowedDomains.length > 0 && !widgetConfig.allowedOrigins?.length && (
                                                <Button variant="outline" disabled={savingWidgetConfig} onClick={async () => {
                                                    setSavingWidgetConfig(true);
                                                    try {
                                                        await apiClient.put('/vendors/widget-config', { allowedDomains: widgetConfig.allowedDomains, allowedOrigins: resolveDisclosureOrigins(widgetConfig.allowedDomains, widgetConfig.allowedOrigins) });
                                                        await fetchWidgetConfig();
                                                        toast.success('HTTPS disclosure origins saved');
                                                    } catch (error) { toast.error(getApiErrorMessage(error, 'Unable to save disclosure origins')); }
                                                    finally { setSavingWidgetConfig(false); }
                                                }}>Save HTTPS disclosure origins</Button>
                                            )}
                                            <ul className="mb-2 rounded-lg border border-slate-200 divide-y divide-slate-200">
                                                {(widgetConfig.allowedDomains || []).map((d) => (
                                                    <li key={d} className="flex items-center justify-between px-3 py-2 text-sm">
                                                        <span className="font-mono">{d}</span>
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            size="sm"
                                                            className="text-red-600 hover:text-red-700"
                                                            onClick={async () => {
                                                                const next = (widgetConfig.allowedDomains || []).filter((x) => x !== d);
                                                                if (next.length === 0) return;
                                                                setSavingWidgetConfig(true);
                                                                try {
                                                                    await apiClient.put('/vendors/widget-config', { allowedDomains: next, allowedOrigins: resolveDisclosureOrigins(next, widgetConfig.allowedOrigins) });
                                                                    await fetchWidgetConfig();
                                                                } finally {
                                                                    setSavingWidgetConfig(false);
                                                                }
                                                            }}
                                                            disabled={savingWidgetConfig || (widgetConfig.allowedDomains?.length ?? 0) <= 1}
                                                        >
                                                            Remove
                                                        </Button>
                                                    </li>
                                                ))}
                                            </ul>
                                            <div className="flex gap-2">
                                                <Input
                                                    placeholder="example.com"
                                                    value={newDomain}
                                                    onChange={(e) => setNewDomain(e.target.value)}
                                                    onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), document.getElementById('add-domain-btn')?.click())}
                                                    className="font-mono"
                                                />
                                                <Button
                                                    id="add-domain-btn"
                                                    type="button"
                                                    variant="outline"
                                                    disabled={savingWidgetConfig || !newDomain.trim()}
                                                    onClick={async () => {
                                                        const domain = newDomain.replace(/^https?:\/\//, '').split('/')[0].toLowerCase().trim();
                                                        if (!domain) return;
                                                        const current = widgetConfig.allowedDomains || [];
                                                        if (current.includes(domain)) {
                                                            setNewDomain('');
                                                            return;
                                                        }
                                                        setSavingWidgetConfig(true);
                                                        try {
                                                            const next = [...current, domain];
                                                            await apiClient.put('/vendors/widget-config', { allowedDomains: next, allowedOrigins: resolveDisclosureOrigins(next, widgetConfig.allowedOrigins) });
                                                            setNewDomain('');
                                                            await fetchWidgetConfig();
                                                        } finally {
                                                            setSavingWidgetConfig(false);
                                                        }
                                                    }}
                                                >
                                                    Add domain
                                                </Button>
                                            </div>
                                        </div>
                                    </div>
                                ) : (
                                    <p className="text-slate-500 text-sm">Could not load widget config.</p>
                                )}
                            </div>

                            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                                <h2 className="mb-4 text-lg font-semibold text-slate-900">Widget Integration</h2>
                                <p className="text-sm text-slate-600">
                                    Widget integration is not yet available. Installation instructions will appear here
                                    when student verification and discount redemption are ready for merchant use.
                                    Pilot <code>Awoof.init</code>/<code>Awoof.verify</code> and server-side code-exchange
                                    examples are in the <Link href="/developers" className="underline">developer guide</Link>.
                                </p>
                                <p className="mt-3 text-sm text-slate-600">
                                    The controlled synthetic pilot uses a popup. Merchant pages must preserve its opener connection; <code>Cross-Origin-Opener-Policy: same-origin</code> breaks that handoff. See the <Link href="/developers" className="underline">developer guide</Link> for tested policy pairings.
                                </p>
                            </div>
                        </div>
                    )}

                    {/* API Configuration Tab */}
                    {activeTab === 'api' && (
                        <div className="space-y-6">
                            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                                <h2 className="mb-4 text-lg font-semibold text-slate-900">API Key Management</h2>
                                <p className="mb-2 text-sm text-slate-600">
                                    Generate an API key to authenticate transaction reporting requests.
                                </p>
                                <p className="mb-6 text-sm text-slate-600">
                                    Server keys live on your backend: use this key for server-to-server
                                    calls only — never in a browser, an app bundle, or a URL. See the{' '}
                                    <Link href="/developers" className="font-semibold text-[#1D4ED8] hover:underline">Developer guide</Link>{' '}
                                    for the verification API.
                                </p>
                                <p className="mb-6 text-sm text-slate-600">
                                    Business use is governed by the{' '}
                                    <Link href="/legal/merchant-terms" className="font-semibold text-[#1D4ED8] hover:underline">Merchant Partnership Terms</Link>{' '}
                                    under an accepted order; personal-data exchange needs the{' '}
                                    <Link href="/legal/data-protection" className="font-semibold text-[#1D4ED8] hover:underline">Partner Data-Protection Schedule</Link>{' '}
                                    with completed annexes.
                                </p>

                                <div className="space-y-4">
                                    <div>
                                        <Label>API Key</Label>
                                        <div className="mt-2 flex gap-2">
                                            <Input
                                                value={apiKey || 'No API key generated yet'}
                                                readOnly
                                                placeholder="Generate API key"
                                                className="flex-1 font-mono text-sm"
                                            />
                                            <Button
                                                type="button"
                                                variant="outline"
                                                onClick={handleGenerateApiKey}
                                                disabled={isGeneratingApiKey}
                                            >
                                                <Key className="mr-2 h-4 w-4" />
                                                {isGeneratingApiKey ? 'Generating...' : 'Generate'}
                                            </Button>
                                            {apiKey && apiKey !== '***hidden***' && (
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => copyToClipboard(apiKey, 'api-key')}
                                                >
                                                    {copiedText === 'api-key' ? (
                                                        <Check className="h-4 w-4" />
                                                    ) : (
                                                        <Copy className="h-4 w-4" />
                                                    )}
                                                </Button>
                                            )}
                                        </div>
                                        <p className="mt-2 text-xs text-slate-500">
                                            Keep your API key secure. Use it to authenticate transaction reporting requests.
                                        </p>
                                        {apiKeyInfo?.hasApiKey && apiKeyInfo.keyInfo && (
                                            <div className="mt-3 rounded-lg bg-slate-50 p-3">
                                                <div className="text-xs text-slate-600">
                                                    <p><strong>Usage:</strong> {apiKeyInfo.keyInfo.usageCount} requests</p>
                                                    <p><strong>Rate Limit:</strong> {apiKeyInfo.keyInfo.rateLimit} requests/hour</p>
                                                    <p><strong>Created:</strong> {new Date(apiKeyInfo.keyInfo.createdAt).toLocaleDateString()}</p>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>

                            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                                <h2 className="mb-4 text-lg font-semibold text-slate-900">Transaction Reporting API</h2>
                                <p className="mb-6 text-sm text-slate-600">
                                    Report transactions after successful payments on your website.
                                    Each report needs the benefit authorization from exchanging a
                                    product-bound merchant assertion; it settles only while the
                                    student holds current enrollment. Legacy verification tokens
                                    are retired and always fail.
                                </p>

                                <div className="space-y-4">
                                    <div>
                                        <Label>API Endpoint</Label>
                                        <div className="mt-2 flex gap-2">
                                            <Input
                                                value={`${apiBaseUrl}/api/vendors/transactions/report`}
                                                readOnly
                                                className="flex-1 font-mono text-sm"
                                            />
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                onClick={() => copyToClipboard(
                                                    `${apiBaseUrl}/api/vendors/transactions/report`,
                                                    'api-endpoint'
                                                )}
                                            >
                                                {copiedText === 'api-endpoint' ? (
                                                    <Check className="h-4 w-4" />
                                                ) : (
                                                    <Copy className="h-4 w-4" />
                                                )}
                                            </Button>
                                        </div>
                                    </div>

                                    <div>
                                        <Label>Example Request</Label>
                                        <div className="relative mt-2">
                                            <pre tabIndex={0} aria-label="Example transaction reporting request" className="overflow-x-auto rounded-lg bg-slate-900 p-4 text-xs text-slate-100">
                                                {`fetch('${apiBaseUrl}/api/vendors/transactions/report', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer YOUR_API_KEY',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    benefitAuthorizationId: 'authorization_from_exchange',
    paymentReference: 'paystack_ref_123',
    amount: 15000,
    productId: 'product-uuid',
    paymentGateway: 'paystack_merchant'
  })
})
.then(async (response) => {
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    // 409/429/503 mean the report is NOT settled: retain the paid
    // checkout for an exact retry or reconciliation, never record success.
    throw new Error('Report not settled (' + response.status + '); retain for reconciliation');
  }
  console.log('Transaction reported:', data);
})
.catch(error => {
  console.error('Error reporting transaction:', error);
});`}
                                            </pre>
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                className="absolute right-2 top-2"
                                                onClick={() => copyToClipboard(
                                                    `fetch('${apiBaseUrl}/api/vendors/transactions/report', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer YOUR_API_KEY',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    benefitAuthorizationId: 'authorization_from_exchange',
    paymentReference: 'paystack_ref_123',
    amount: 15000,
    productId: 'product-uuid',
    paymentGateway: 'paystack_merchant'
  })
})
.then(async (response) => {
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    // 409/429/503 mean the report is NOT settled: retain the paid
    // checkout for an exact retry or reconciliation, never record success.
    throw new Error('Report not settled (' + response.status + '); retain for reconciliation');
  }
  console.log('Transaction reported:', data);
})
.catch(error => {
  console.error('Error reporting transaction:', error);
});`,
                                                    'api-example'
                                                )}
                                            >
                                                {copiedText === 'api-example' ? (
                                                    <Check className="h-4 w-4" />
                                                ) : (
                                                    <Copy className="h-4 w-4" />
                                                )}
                                            </Button>
                                        </div>
                                    </div>

                                    <div className="rounded-lg bg-slate-50 p-4">
                                        <h3 className="mb-2 text-sm font-semibold text-slate-900">Request Parameters:</h3>
                                        <ul className="space-y-1 text-xs text-slate-600">
                                            <li><strong>benefitAuthorizationId:</strong> Authorization from exchanging a product-bound merchant assertion (one discounted report per authorization)</li>
                                            <li><strong>paymentReference:</strong> Payment reference from your payment gateway</li>
                                            <li><strong>amount:</strong> Transaction amount in kobo (for Naira)</li>
                                            <li><strong>productId:</strong> UUID of the product purchased</li>
                                            <li><strong>paymentGateway:</strong> &apos;paystack_merchant&apos; for configured independent merchant accounts; &apos;paystack&apos; for the Awoof platform account; &apos;other&apos; for merchant-attested payment</li>
                                        </ul>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'webhook' && (
                        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
                            <h2 className="text-lg font-semibold text-slate-900">Merchant-owned payment events</h2>
                            <p className="text-sm text-slate-600">Receive independent merchant payment notifications on your own backend. Validate the provider signature over the raw payload, persist and deduplicate events, then verify the trusted order reference, account, environment, amount and currency before reporting to Awoof. A browser callback alone cannot confirm payment.</p>
                            <p className="text-sm text-slate-600">For Paystack merchant accounts, initialize payment with metadata awoofVendorId, awoofProductId and awoofBenefitAuthorizationId. The operator must configure the merchant account secret server-side before paystack_merchant reporting can verify payment. Your subaccount setting alone does not supply this configuration.</p>
                            <p className="text-sm text-slate-600">Awoof&apos;s existing /api/webhooks/paystack route serves its marketplace payment flow. It is not a general webhook destination for independent merchant accounts. Independent merchant checkouts use their own event handler and POST /api/vendors/transactions/report.</p>
                            <p className="text-sm text-slate-600">Retry reports with the exact original authorization, product, amount, reference and gateway. Keep unresolved payments pending for reconciliation. Confirm refunds with the provider first, then update a completed external-payment order to refunded in your vendor orders dashboard or through PUT /api/vendors/orders/:id/status using your signed-in vendor JWT. This bookkeeping restores consumed stock and reverses recorded student savings; it does not initiate a PSP refund. Reconcile unrecorded or legacy cases through vendor support.</p>
                            <Link href="/developers#payment" className="inline-flex min-h-[44px] items-center font-semibold text-[#1D4ED8] underline">Payment modes, reporting and reconciliation guide</Link>
                            <a href="https://paystack.com/docs/payments/webhooks/" target="_blank" rel="noopener noreferrer" className="block min-h-[44px] content-center font-semibold text-[#1D4ED8] underline">Paystack webhook contract</a>
                        </div>
                    )}
                </div>
            </DashboardLayout>
        </ProtectedRoute>
    );
}
