import { apiCall } from './apiService';

export interface SupplierResult {
    name: string;
    title?: string;
    website?: string;
    phone?: string;
    mobile?: string;
    landline?: string;
    whatsappPhone?: string;
    whatsappAvailable?: boolean;
    city?: string;
    estimatedPrice?: string;
    stockStatus?: string;
    brand?: string;
    description?: string;
    pros?: string;
    itemIndex?: number;
    itemName?: string;
    isNew?: boolean;
    crawledUrl?: string;
    verifiedFromWebsite?: boolean;
    phoneSource?: string;
}

export interface AiPurchaseSearchResult {
    success: boolean;
    item?: {
        itemName: string;
        specifications?: string;
        itemCode?: string;
        quantity: number;
        unit: string;
        category?: string;
    };
    additionalNotes?: string;
    summary: string;
    searchKeywords: string[];
    technicalTips: string[];
    suppliers: SupplierResult[];
    rfqTemplate: string;
    generatedAt: string;
    warning?: string | null;
    error?: string;
    nationalInternetMode?: boolean;
    crawledSitesCount?: number;
    mobileExtractedCount?: number;
}

export interface SendRfqParams {
    platform: 'whatsapp' | 'bale' | 'telegram';
    target: string;
    message: string;
    supplierName?: string;
    requestNumber?: string;
    lineId?: string;
}

export interface SendRfqResponse {
    success: boolean;
    sent: boolean;
    queued?: boolean;
    dryRun?: boolean;
    via?: 'purchase_whatsapp' | 'direct_link' | 'bale_bot' | 'telegram_bot' | string;
    lineId?: string;
    lineLabel?: string;
    jobId?: string;
    quotaRemainingToday?: number;
    warning?: string | null;
    directUrl?: string;
    errorMsg?: string | null;
    platform: string;
    target: string;
}

export interface AutoSourceDispatchItem {
    supplierName: string;
    phone: string;
    itemName?: string;
    city?: string;
    website?: string;
    status: 'queued' | 'dry_run' | 'skipped_no_mobile' | 'skipped_fake_phone' | 'skipped_limit' | 'wa_not_connected' | 'blocked';
    jobId?: string;
    estimatedDelayMs?: number;
    warning?: string | null;
    reason?: string | null;
}

export interface AutoSourceAndSendParams {
    requestId?: string;
    requestNumber?: string;
    items: Array<{
        itemName: string;
        specifications?: string;
        itemCode?: string;
        quantity?: number;
        unit?: string;
        category?: string;
    }>;
    additionalNotes?: string;
    maxSuppliers?: number;
    autoSend?: boolean;
    customMessage?: string;
    selectedSuppliers?: SupplierResult[];
    lineId?: string;
}

export interface AutoSourceAndSendResponse {
    success: boolean;
    requestNumber?: string;
    lineId?: string;
    lineLabel?: string;
    waState?: string;
    dryRunMode?: boolean;
    paused?: boolean;
    totalSuppliersFound: number;
    eligibleMobileCount: number;
    queuedCount: number;
    dryRunCount: number;
    blockedCount: number;
    skippedCount: number;
    suppliers: SupplierResult[];
    dispatches: AutoSourceDispatchItem[];
    message: string;
    error?: string;
}

/**
 * Search suppliers and internet portals with Gemini AI Search Grounding
 */
export const searchSuppliersWithAi = async (params: {
    item: {
        itemName: string;
        specifications?: string;
        itemCode?: string;
        quantity?: number;
        unit?: string;
        category?: string;
    };
    items?: any[];
    additionalNotes?: string;
    customKey?: string;
    excludeSuppliers?: string[];
    isDeepSearch?: boolean;
    customSearchQuery?: string;
}): Promise<AiPurchaseSearchResult> => {
    return await apiCall<AiPurchaseSearchResult>('/purchase/ai-search-suppliers', 'POST', params);
};

/**
 * Send RFQ / Proforma inquiry to supplier via dedicated Purchasing WhatsApp, Bale or Telegram
 */
export const sendRfqMessage = async (params: SendRfqParams): Promise<SendRfqResponse> => {
    return await apiCall<SendRfqResponse>('/purchase/send-rfq-message', 'POST', params);
};

/**
 * Automatically find suppliers for a purchase request and queue personalized RFQ messages
 * through the isolated Purchasing WhatsApp line with anti-ban protection.
 */
export const autoSourceAndSendRfq = async (params: AutoSourceAndSendParams): Promise<AutoSourceAndSendResponse> => {
    return await apiCall<AutoSourceAndSendResponse>('/purchase/auto-source-and-send', 'POST', params, 0);
};

export interface PurchaseAiInquiryHealth {
    success: boolean;
    autoConfig: {
        enabledOnCreate: boolean;
        autoSendWhatsApp: boolean;
        maxSuppliers: number;
        crawlWebsites: boolean;
        excludeAggregators: boolean;
        preferredLineId?: string;
    };
    nationalInternetGuard: {
        nationalInternetMode: boolean;
        circuitOpen: boolean;
        retryAfterSec: number;
        consecutiveFailures?: number;
        lastFailureReason?: string | null;
    };
    whatsapp: {
        connected: boolean;
        paused: boolean;
        dryRunMode: boolean;
    };
}

export const getPurchaseAiInquiryHealth = async (): Promise<PurchaseAiInquiryHealth> => {
    return await apiCall<PurchaseAiInquiryHealth>('/purchase/ai-inquiry-health', 'GET', undefined, 0);
};

export const triggerPurchaseAutoInquiry = async (
    requestId: string,
    options?: { maxSuppliers?: number; lineId?: string }
): Promise<{ success: boolean; offline?: boolean; inquiry?: any; request?: any; error?: string }> => {
    return await apiCall(`/purchase-requests/${encodeURIComponent(requestId)}/auto-ai-inquiry`, 'POST', options || {}, 0);
};

export interface SendToGeminiAgentResponse {
    success: boolean;
    autoExecuted?: boolean;
    offline?: boolean;
    busy?: boolean;
    missingApiKey?: boolean;
    agentReport?: string;
    toolSteps?: Array<{ tool: string; ok: boolean; summary: string; at: string }>;
    geminiPrompt: string;
    geminiUrl: string;
    lineId?: string;
    lineLabel?: string;
    request?: any;
    error?: string;
}

export const sendPurchaseRequestToGeminiAgent = async (
    requestId: string,
    options?: { lineId?: string; autoExecute?: boolean }
): Promise<SendToGeminiAgentResponse> => {
    return await apiCall<SendToGeminiAgentResponse>(
        `/purchase-requests/${encodeURIComponent(requestId)}/send-to-gemini-agent`,
        'POST',
        options || { autoExecute: true },
        0
    );
};


