import {
    ClearanceData,
    ShippingDeposit,
    ShippingDepositRefund,
    ShippingGuaranteeCheque,
    TradeRecord,
} from '../types';

/**
 * محاسبه هزینه واقعی قابل احتساب در قیمت تمام‌شده و محاسبه نهایی برای مرحله ترخیصیه و قبض انبار.
 * - پرداخت‌های عادی ترخیصیه همیشه لحاظ می‌شوند (مگر اینکه صراحتاً به عنوان سپرده با تیک غیرفعال ثبت شده باشند).
 * - سپرده‌های کشتیرانی فقط زمانی لحاظ می‌شوند که includeInFinalCost === true باشد (پیش‌فرض false).
 * - چک‌های ضمانت کشتیرانی هرگز وارد قیمت تمام‌شده نمی‌شوند.
 */
export const computeClearanceStageCostRial = (clearanceData?: ClearanceData | null): number => {
    if (!clearanceData) return 0;

    const paymentsTotal = (clearanceData.payments || []).reduce((sum, p) => {
        if (!p) return sum;
        if (p.isDeposit && p.includeInFinalCost !== true) return sum;
        return sum + (Number(p.amount) || 0);
    }, 0);

    const includedDepositsTotal = (clearanceData.deposits || []).reduce((sum, d) => {
        if (!d || d.includeInFinalCost !== true) return sum;
        return sum + (Number(d.amount) || 0);
    }, 0);

    return paymentsTotal + includedDepositsTotal;
};

/**
 * نرمال‌سازی تاریخ فارسی/لاتین به عدد قابل مقایسه YYYYMMDD برای مرتب‌سازی کاردکس
 */
export const parseSortableDate = (dateStr?: string, fallbackTimestamp?: number): number => {
    if (dateStr && typeof dateStr === 'string') {
        const clean = dateStr
            .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
            .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
            .trim();
        const parts = clean.split(/[\/\-]/).map((p) => parseInt(p, 10));
        if (parts.length === 3 && !parts.some(Number.isNaN)) {
            return parts[0] * 10000 + parts[1] * 100 + parts[2];
        }
    }
    return fallbackTimestamp ? Math.floor(fallbackTimestamp / 1000) : 0;
};

export interface FlattenedShippingDeposit {
    id: string;
    sourceType: 'deposit' | 'payment';
    recordId: string;
    fileNumber: string;
    goodsName: string;
    company: string;
    isArchived: boolean;
    shippingCompany: string;
    amount: number;
    date: string;
    bank: string;
    part: string;
    description: string;
    includeInFinalCost: boolean;
    refunds: ShippingDepositRefund[];
    refundedTotal: number;
    remainingBalance: number;
    createdAt: number;
    rawDeposit?: ShippingDeposit;
}

export interface ShippingCompanySummary {
    shippingCompany: string;
    depositCount: number;
    refundCount: number;
    totalPaid: number;
    totalRefunded: number;
    remainingBalance: number;
    includedInCostCount: number;
    activeChequeCount: number;
    activeChequeAmount: number;
    returnedChequeCount: number;
    returnedChequeAmount: number;
}

export interface ShippingKardexRow {
    id: string;
    entryType: 'deposit' | 'refund';
    shippingCompany: string;
    recordId: string;
    depositId: string;
    fileNumber: string;
    goodsName: string;
    company: string;
    isArchived: boolean;
    date: string;
    bank: string;
    description: string;
    debit: number; // ورود سپرده (بدهکار کشتیرانی نزد ما)
    credit: number; // خروج / دریافت استرداد (بستانکار)
    runningBalance: number;
    includeInFinalCost?: boolean;
    refundId?: string;
    sortKey: number;
}

export interface FlattenedShippingCheque extends ShippingGuaranteeCheque {
    recordId: string;
    fileNumber: string;
    goodsName: string;
    company: string;
    isArchived: boolean;
}

export const normalizeShippingCompanyName = (name?: string): string => {
    const trimmed = (name || '').trim().replace(/\s+/g, ' ');
    return trimmed || 'نامشخص';
};

export const collectKnownShippingCompanies = (records: TradeRecord[]): string[] => {
    const set = new Set<string>();
    (records || []).forEach((rec) => {
        (rec.shippingDocuments || []).forEach((doc) => {
            const name = (doc.shippingCompany || '').trim();
            if (name) set.add(name);
        });
        (rec.clearanceData?.deposits || []).forEach((d) => {
            const name = (d.shippingCompany || '').trim();
            if (name) set.add(name);
        });
        (rec.clearanceData?.payments || []).forEach((p) => {
            const name = (p.shippingCompany || '').trim();
            if (name) set.add(name);
        });
        (rec.clearanceData?.guaranteeCheques || []).forEach((c) => {
            const name = (c.shippingCompany || '').trim();
            if (name) set.add(name);
        });
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'fa'));
};

export const extractShippingDeposits = (records: TradeRecord[]): FlattenedShippingDeposit[] => {
    const list: FlattenedShippingDeposit[] = [];

    (records || []).forEach((rec) => {
        const deposits = rec.clearanceData?.deposits || [];
        deposits.forEach((d) => {
            const refunds = Array.isArray(d.refunds) ? d.refunds : [];
            const refundedTotal = refunds.reduce((s, rf) => s + (Number(rf.amount) || 0), 0);
            const amount = Number(d.amount) || 0;
            list.push({
                id: d.id,
                sourceType: 'deposit',
                recordId: rec.id,
                fileNumber: rec.fileNumber || rec.registrationNumber || '---',
                goodsName: rec.goodsName || '---',
                company: rec.company || '---',
                isArchived: Boolean(rec.isArchived),
                shippingCompany: normalizeShippingCompanyName(d.shippingCompany),
                amount,
                date: d.date || '',
                bank: d.bank || '',
                part: d.part || '',
                description: d.description || '',
                includeInFinalCost: d.includeInFinalCost === true,
                refunds,
                refundedTotal,
                remainingBalance: amount - refundedTotal,
                createdAt: d.createdAt || 0,
                rawDeposit: d,
            });
        });

        // پشتیبانی از ردیف‌های پرداخت ترخیصیه که به عنوان سپرده علامت‌گذاری شده‌اند
        (rec.clearanceData?.payments || []).forEach((p) => {
            if (!p.isDeposit) return;
            const amount = Number(p.amount) || 0;
            list.push({
                id: p.id,
                sourceType: 'payment',
                recordId: rec.id,
                fileNumber: rec.fileNumber || rec.registrationNumber || '---',
                goodsName: rec.goodsName || '---',
                company: rec.company || '---',
                isArchived: Boolean(rec.isArchived),
                shippingCompany: normalizeShippingCompanyName(p.shippingCompany),
                amount,
                date: p.date || '',
                bank: p.bank || p.payingBank || '',
                part: p.part || '',
                description: p.part || 'سپرده ثبت‌شده در بخش ترخیصیه',
                includeInFinalCost: p.includeInFinalCost === true,
                refunds: [],
                refundedTotal: 0,
                remainingBalance: amount,
                createdAt: 0,
            });
        });
    });

    return list;
};

export const extractShippingGuaranteeCheques = (records: TradeRecord[]): FlattenedShippingCheque[] => {
    const list: FlattenedShippingCheque[] = [];
    (records || []).forEach((rec) => {
        const cheques = rec.clearanceData?.guaranteeCheques || [];
        cheques.forEach((c) => {
            list.push({
                ...c,
                shippingCompany: normalizeShippingCompanyName(c.shippingCompany),
                amount: Number(c.amount) || 0,
                isReturned: Boolean(c.isReturned),
                recordId: rec.id,
                fileNumber: rec.fileNumber || rec.registrationNumber || '---',
                goodsName: rec.goodsName || '---',
                company: rec.company || '---',
                isArchived: Boolean(rec.isArchived),
            });
        });
    });
    return list;
};

export const buildShippingCompanySummaries = (
    deposits: FlattenedShippingDeposit[],
    cheques: FlattenedShippingCheque[]
): ShippingCompanySummary[] => {
    const map = new Map<string, ShippingCompanySummary>();

    const ensure = (companyName: string): ShippingCompanySummary => {
        const key = normalizeShippingCompanyName(companyName);
        if (!map.has(key)) {
            map.set(key, {
                shippingCompany: key,
                depositCount: 0,
                refundCount: 0,
                totalPaid: 0,
                totalRefunded: 0,
                remainingBalance: 0,
                includedInCostCount: 0,
                activeChequeCount: 0,
                activeChequeAmount: 0,
                returnedChequeCount: 0,
                returnedChequeAmount: 0,
            });
        }
        return map.get(key)!;
    };

    deposits.forEach((d) => {
        const summary = ensure(d.shippingCompany);
        summary.depositCount += 1;
        summary.totalPaid += d.amount;
        summary.totalRefunded += d.refundedTotal;
        summary.remainingBalance += d.remainingBalance;
        summary.refundCount += d.refunds.length;
        if (d.includeInFinalCost) summary.includedInCostCount += 1;
    });

    cheques.forEach((c) => {
        const summary = ensure(c.shippingCompany);
        if (c.isReturned) {
            summary.returnedChequeCount += 1;
            summary.returnedChequeAmount += c.amount;
        } else {
            summary.activeChequeCount += 1;
            summary.activeChequeAmount += c.amount;
        }
    });

    return Array.from(map.values()).sort((a, b) => {
        if (b.remainingBalance !== a.remainingBalance) return b.remainingBalance - a.remainingBalance;
        return b.activeChequeAmount - a.activeChequeAmount;
    });
};

export const buildShippingKardex = (
    deposits: FlattenedShippingDeposit[],
    shippingCompanyFilter?: string
): ShippingKardexRow[] => {
    const filtered = shippingCompanyFilter
        ? deposits.filter((d) => d.shippingCompany === shippingCompanyFilter)
        : deposits;

    const rawRows: Omit<ShippingKardexRow, 'runningBalance'>[] = [];

    filtered.forEach((d) => {
        rawRows.push({
            id: `dep_${d.recordId}_${d.id}`,
            entryType: 'deposit',
            shippingCompany: d.shippingCompany,
            recordId: d.recordId,
            depositId: d.id,
            fileNumber: d.fileNumber,
            goodsName: d.goodsName,
            company: d.company,
            isArchived: d.isArchived,
            date: d.date,
            bank: d.bank,
            description: [d.part, d.description].filter(Boolean).join(' - ') || 'پرداخت سپرده ترخیصیه و قبض انبار',
            debit: d.amount,
            credit: 0,
            includeInFinalCost: d.includeInFinalCost,
            sortKey: parseSortableDate(d.date, d.createdAt),
        });

        d.refunds.forEach((rf) => {
            rawRows.push({
                id: `ref_${d.recordId}_${d.id}_${rf.id}`,
                entryType: 'refund',
                shippingCompany: d.shippingCompany,
                recordId: d.recordId,
                depositId: d.id,
                fileNumber: d.fileNumber,
                goodsName: d.goodsName,
                company: d.company,
                isArchived: d.isArchived,
                date: rf.date,
                bank: rf.bank,
                description: rf.description || 'استرداد / دریافت سپرده از کشتیرانی',
                debit: 0,
                credit: Number(rf.amount) || 0,
                refundId: rf.id,
                sortKey: parseSortableDate(rf.date, rf.createdAt),
            });
        });
    });

    // مرتب‌سازی صعودی زمانی برای محاسبه دقیق مانده در گردش (کاردکس)
    rawRows.sort((a, b) => {
        if (a.sortKey !== b.sortKey) return a.sortKey - b.sortKey;
        if (a.entryType !== b.entryType) return a.entryType === 'deposit' ? -1 : 1;
        return a.id.localeCompare(b.id);
    });

    // محاسبه مانده به تفکیک هر شرکت کشتیرانی (اگر فیلتر شرکت انتخاب شده باشد خودش تک‌شرکتی است؛
    // اگر همه شرکت‌ها انتخاب شده باشد نیز مانده لحظه‌ای هر شرکت جداگانه نگه داشته می‌شود تا جمع کل کاردکس هم دقیق باشد)
    const companyBalances = new Map<string, number>();

    return rawRows.map((row) => {
        const prev = companyBalances.get(row.shippingCompany) || 0;
        const next = prev + row.debit - row.credit;
        companyBalances.set(row.shippingCompany, next);
        return {
            ...row,
            runningBalance: next,
        };
    });
};
