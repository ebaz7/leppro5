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
}

export interface SendRfqParams {
    platform: 'whatsapp' | 'bale' | 'telegram';
    target: string;
    message: string;
    supplierName?: string;
    requestNumber?: string;
}

export interface SendRfqResponse {
    success: boolean;
    sent: boolean;
    queued?: boolean;
    dryRun?: boolean;
    via?: 'purchase_whatsapp' | 'direct_link' | 'bale_bot' | 'telegram_bot' | string;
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
}

export interface AutoSourceAndSendResponse {
    success: boolean;
    requestNumber?: string;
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

