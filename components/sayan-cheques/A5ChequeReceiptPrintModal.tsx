import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { 
    Printer, 
    X, 
    Download, 
    FileText, 
    CheckCircle2, 
    Copy, 
    Check, 
    Building2, 
    User, 
    Calendar, 
    CreditCard, 
    MessageSquare, 
    Paperclip,
    Image as ImageIcon,
    Eye
} from 'lucide-react';
import * as jalaali from 'jalaali-js';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';
import { formatChequeAmountInWords } from '../../utils/persianNumberToWords';
import { shareElementToChat, openSendToChat } from '../../services/chatShareService';
import { resolveImageUrl } from '../../services/apiService';
import { saveBlobAndOpenFile } from '../../services/fileService';
import { sanitizeClonedDocumentForPrint } from '../../utils/printIsolation';

export interface A5ChequeData {
    id?: string | number;
    receiptNo?: string | number;
    poshtNomreh?: string;
    docNo?: string | number;
    archiveCode?: string | number;
    sayanDocNo?: string | number;
    sayanArchiveCode?: string | number;
    status?: string;
    source?: string;
    personCode?: string;
    personName?: string;
    companyId?: string;
    companyName?: string;
    registrationTargetMode?: 'sayan' | 'dalkam' | 'both' | string;
    dalkamRegistered?: boolean;
    dalkamCompanyName?: string;
    dalkamVoucherNo?: number | string;
    cashboxCode?: string;
    cashboxTitle?: string;
    fiscalYear?: string;
    totalAmount: number;
    docDateShamsi?: string;
    docDate?: string;
    createdAt?: string;
    description?: string;
    createdByName?: string;
    accountingReview?: {
        approved?: boolean;
        byName?: string;
        date?: string;
        note?: string;
    };
    ceoApproval?: {
        approved?: boolean;
        byName?: string;
        date?: string;
    };
    cancellationInfo?: {
        id?: string;
        name?: string;
        role?: string;
        reason?: string;
        cancelledAt?: string;
    } | null;
    cheques: Array<{
        chequeNumber: string;
        sayadId?: string;
        amount: number | string;
        dueDate: string;
        bankName: string;
        branch?: string;
        accountNo?: string;
        inNameOf?: string;
        description?: string;
        rowSeq?: number;
        registrationType?: 'company' | 'person' | 'unregistered' | '';
        registeredPersonName?: string;
        isCustomerSelfIssuer?: boolean;
    }>;
    attachments?: Array<{
        id?: string;
        fileName: string;
        fileType?: string;
        fileSize?: number;
        fileData?: string;
        url?: string;
    }>;
}

interface Props {
    isOpen?: boolean;
    receipt: A5ChequeData | null;
    onClose: () => void;
    onRegisterNewNext?: () => void;
}

const toPersianDigits = (num: string | number | undefined | null): string => {
    if (num === undefined || num === null || num === '') return '';
    return String(num).replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[parseInt(d, 10)]);
};

const toShamsiStr = (dateStr?: string): string => {
    if (!dateStr) return '';
    try {
        if (/^\d{4}\/\d{2}\/\d{2}$/.test(dateStr)) return dateStr;
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return dateStr;
        const j = jalaali.toJalaali(d.getFullYear(), d.getMonth() + 1, d.getDate());
        const mm = String(j.jm).padStart(2, '0');
        const dd = String(j.jd).padStart(2, '0');
        return `${j.jy}/${mm}/${dd}`;
    } catch {
        return dateStr || '';
    }
};

/**
 * Resolve font URL safely across Web (https://), Electron (file://), and Tauri.
 */
function resolvePrintFontUrl(relPath: string): string {
    try {
        if (typeof window !== 'undefined' && window.location?.href) {
            const cleaned = relPath.replace(/^\.?\//, '');
            if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
                return new URL(`/${cleaned}`, window.location.origin).href;
            }
            return new URL(cleaned, window.location.href).href;
        }
    } catch {}
    return relPath;
}

const escapeHtml = (val: unknown): string => {
    if (val === undefined || val === null) return '';
    return String(val)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
};

const getSayadiRegistrationInfo = (ch: A5ChequeData['cheques'][number]) => {
    const rt = ch?.registrationType || '';
    const regName = (ch?.registeredPersonName || '').trim();
    if (rt === 'company') {
        return {
            label: 'ثبت شده به نام شرکت',
            shortLabel: 'به نام شرکت',
            badgeBg: '#ecfdf5',
            badgeBorder: '#047857',
            badgeText: '#065f46',
        };
    }
    if (rt === 'person') {
        return {
            label: regName ? `ثبت به نام: ${regName}` : 'ثبت به نام شخص',
            shortLabel: regName ? `به نام ${regName}` : 'به نام شخص',
            badgeBg: '#eef2ff',
            badgeBorder: '#4338ca',
            badgeText: '#312e81',
        };
    }
    if (rt === 'unregistered') {
        return {
            label: 'ثبت نشده در صیاد',
            shortLabel: 'ثبت نشده در صیاد',
            badgeBg: '#fff1f2',
            badgeBorder: '#be123c',
            badgeText: '#9f1239',
        };
    }
    return {
        label: 'وضعیت صیاد نامشخص',
        shortLabel: 'تعیین نشده',
        badgeBg: '#f8fafc',
        badgeBorder: '#64748b',
        badgeText: '#334155',
    };
};

const getIssuerRelationLabel = (ch: A5ChequeData['cheques'][number], _personName?: string): string => {
    if (ch?.isCustomerSelfIssuer === true) return 'خود مشتری';
    if (ch?.isCustomerSelfIssuer === false) return 'شخص ثالث';
    return '';
};

const getSayanStatusInfo = (receipt: A5ChequeData) => {
    const docNo = receipt.docNo || receipt.sayanDocNo;
    const archiveCode = receipt.archiveCode || receipt.sayanArchiveCode;
    const isSanadOne = String(docNo || '') === '1' || String(archiveCode || '') === '1';

    if (receipt.status === 'CANCELLED') {
        return {
            isRegistered: false,
            label: 'ابطال شده (بایگانی)',
            shortLabel: 'ابطال شده',
            subDetail: receipt.cancellationInfo?.reason || 'حفظ شماره رسید در توالی',
            bg: '#fff1f2',
            border: '#be123c',
            text: '#9f1239',
        };
    }

    if (isSanadOne) {
        return {
            isRegistered: false,
            label: 'ثبت نشده (نیاز به ثبت مجدد در سایان)',
            shortLabel: 'نیازمند ثبت مجدد',
            subDetail: 'سند ۱ نامعتبر',
            bg: '#fffbeb',
            border: '#b45309',
            text: '#78350f',
        };
    }
    if (receipt.status === 'REGISTERED_IN_SAYAN' || receipt.source === 'SAYAN_DB') {
        const docText = docNo ? `سند ${toPersianDigits(docNo)}` : '';
        const archText = archiveCode ? `بایگانی ${toPersianDigits(archiveCode)}` : '';
        const detail = [docText, archText].filter(Boolean).join(' • ');
        return {
            isRegistered: true,
            label: 'ثبت شده در سایان',
            shortLabel: 'ثبت شده در سایان',
            subDetail: detail || 'سند تایید و بایگانی شده',
            bg: '#ecfdf5',
            border: '#047857',
            text: '#065f46',
        };
    }
    if (receipt.status === 'PROCESSING_SAYAN') {
        return {
            isRegistered: false,
            label: 'در حال ثبت در سایان',
            shortLabel: 'در حال ثبت سایان',
            subDetail: 'در صف ارسال سرور',
            bg: '#eef2ff',
            border: '#4338ca',
            text: '#312e81',
        };
    }
    if (receipt.status === 'PENDING_CEO') {
        return {
            isRegistered: false,
            label: 'ثبت نشده در سایان (تایید حسابداری / آماده ثبت)',
            shortLabel: 'ثبت نشده (آماده ثبت)',
            subDetail: 'در انتظار تایید و ثبت نهایی',
            bg: '#fffbeb',
            border: '#b45309',
            text: '#78350f',
        };
    }
    if (receipt.status === 'REJECTED') {
        return {
            isRegistered: false,
            label: 'ثبت نشده در سایان (عودت / عدم تایید)',
            shortLabel: 'عدم تایید',
            subDetail: 'عودت داده شده',
            bg: '#fff1f2',
            border: '#be123c',
            text: '#9f1239',
        };
    }
    return {
        isRegistered: false,
        label: 'ثبت نشده در سایان (منتظر بررسی حسابداری)',
        shortLabel: 'ثبت نشده (منتظر حسابداری)',
        subDetail: 'پیش‌نویس کارتابل',
        bg: '#fff1f2',
        border: '#be123c',
        text: '#9f1239',
    };
};

/**
 * Builds standalone, isolated pure-white A5 Landscape HTML for direct printing.
 * This completely prevents dark mode, gray overlays, parent container backgrounds,
 * and Windows Chromium GDI double-rotation caused by conflicting CSS @page landscape locks.
 */
function buildA5ChequePrintHtml(
    receipt: A5ChequeData,
    printTarget: 'all' | 'receipt' | 'attachments',
    options: { omitCssPageSizeLock?: boolean } = {}
): string {
    const totalAmount = Number(receipt.totalAmount) || 0;
    const amountInWords = formatChequeAmountInWords(totalAmount);
    const receiptDate = receipt.docDateShamsi || toShamsiStr(receipt.docDate || receipt.createdAt) || toShamsiStr(new Date().toISOString());
    const attachments = Array.isArray(receipt.attachments) ? receipt.attachments : [];
    const hasAttachments = attachments.length > 0;
    const omitCssPageSizeLock = Boolean(options.omitCssPageSizeLock);
    const fontRegUrl = resolvePrintFontUrl('./fonts/Vazirmatn-Regular.woff2');
    const fontBoldUrl = resolvePrintFontUrl('./fonts/Vazirmatn-Bold.woff2');
    const fontExtraBoldUrl = resolvePrintFontUrl('./fonts/Vazirmatn-ExtraBold.woff2');
    const fontBlackUrl = resolvePrintFontUrl('./fonts/Vazirmatn-Black.woff2');
    const sayanStatus = getSayanStatusInfo(receipt);
    const sayanDocNo = receipt.docNo || receipt.sayanDocNo;
    const sayanArchiveCode = receipt.archiveCode || receipt.sayanArchiveCode;

    const includeReceipt = printTarget === 'all' || printTarget === 'receipt';
    const includeAttachments = hasAttachments && (printTarget === 'all' || printTarget === 'attachments');

    let pagesHtml = '';

    // PAGE 1: A5 Landscape Receipt
    if (includeReceipt) {
        const rowsHtml = receipt.cheques && receipt.cheques.length > 0 ? receipt.cheques.map((ch, idx) => {
            const sayadiInfo = getSayadiRegistrationInfo(ch);
            const issuerRel = getIssuerRelationLabel(ch, receipt.personName);
            const bankParts = [ch.bankName || '-', ch.branch ? `شعبه ${ch.branch}` : ''].filter(Boolean).join(' / ');
            const sayadDigits = String(ch.sayadId || '').trim();
            return `
            <tr style="border-bottom: 1px solid #64748b; background-color: #ffffff; color: #0f172a;">
                <td style="padding: 3px 3px; border-left: 1px solid #64748b; text-align: center; font-weight: 900; font-family: monospace; font-size: 10px; color: #0f172a;">
                    ${toPersianDigits(ch.rowSeq || (idx + 1))}
                </td>
                <td style="padding: 3px 5px; border-left: 1px solid #64748b; text-align: right; color: #0f172a;">
                    <div style="direction: ltr; text-align: right; font-weight: 900; font-family: monospace; font-size: 11px; color: #0f172a;">${escapeHtml(toPersianDigits(ch.chequeNumber || '-'))}</div>
                    <div style="direction: ltr; text-align: right; font-family: monospace; font-size: 9px; font-weight: 700; color: ${sayadDigits ? '#1e3a8a' : '#9f1239'}; margin-top: 1px;">
                        ${sayadDigits ? `صیاد: ${escapeHtml(toPersianDigits(sayadDigits))}` : 'بدون شناسه صیاد'}
                    </div>
                </td>
                <td style="padding: 3px 4px; border-left: 1px solid #64748b; text-align: center; font-weight: 800; font-family: monospace; font-size: 10.5px; color: #0f172a;">
                    ${escapeHtml(toPersianDigits(toShamsiStr(ch.dueDate)))}
                </td>
                <td style="padding: 3px 5px; border-left: 1px solid #64748b; text-align: left; direction: ltr; font-weight: 900; font-family: monospace; font-size: 11px; color: #0f172a;">
                    ${escapeHtml(toPersianDigits(Number(ch.amount || 0).toLocaleString('fa-IR')))}
                </td>
                <td style="padding: 3px 4px; border-left: 1px solid #64748b; text-align: center; font-weight: 800; font-size: 10px; color: #0f172a;">
                    <div>${escapeHtml(bankParts)}</div>
                    ${ch.accountNo ? `<div style="font-family: monospace; font-size: 8.5px; color: #334155;">حساب: ${escapeHtml(toPersianDigits(ch.accountNo))}</div>` : ''}
                </td>
                <td style="padding: 3px 5px; border-left: 1px solid #64748b; text-align: right; font-size: 10px; color: #0f172a;">
                    <div style="font-weight: 700; color: #0f172a;">${escapeHtml(ch.inNameOf || receipt.personName || '-')}</div>
                    ${issuerRel ? `<div style="font-size: 8.5px; font-weight: 800; color: #0f766e; margin-top: 1px;">نسبت: ${escapeHtml(issuerRel)}</div>` : ''}
                </td>
                <td style="padding: 3px 5px; border-left: 1px solid #64748b; text-align: right; font-size: 9.5px; color: #0f172a;">
                    <span style="display: inline-block; padding: 1px 4px; border: 1px solid ${sayadiInfo.badgeBorder}; border-radius: 4px; background: ${sayadiInfo.badgeBg}; color: ${sayadiInfo.badgeText}; font-weight: 800;">
                        ${escapeHtml(sayadiInfo.label)}
                    </span>
                </td>
                <td style="padding: 3px 5px; text-align: right; font-size: 9.5px; color: #0f172a;">
                    ${escapeHtml(ch.description || '-')}
                </td>
            </tr>
        `;
        }).join('') : `
            <tr style="border-bottom: 1px solid #64748b; background-color: #ffffff; color: #64748b;">
                <td colspan="8" style="padding: 10px; text-align: center; font-size: 11px; font-weight: bold;">
                    ${receipt.status === 'CANCELLED' ? `رسید ابطال شده بدون ردیف چک${receipt.cancellationInfo?.reason ? ` — ${escapeHtml(receipt.cancellationInfo.reason)}` : ''}` : 'بدون ردیف چک'}
                </td>
            </tr>
        `;

        pagesHtml += `
        <div class="print-page a5-landscape">
            <!-- Header Section -->
            <div style="border-bottom: 2px solid #000000; padding-bottom: 4px;">
                <table style="width: 100%; border-collapse: collapse; border: none;">
                    <tr>
                        <td style="width: 33%; text-align: right; vertical-align: top; border: none; padding: 0;">
                            <div style="font-size: 15px; font-weight: 900; color: #000000; line-height: 1.2;">${escapeHtml(receipt.dalkamCompanyName || receipt.companyName || 'شرکت لپان بافت')}</div>
                            <div style="font-size: 10.5px; font-weight: bold; color: #334155; margin-top: 1px;">سیستم مدیریت مالی و خزانه‌داری</div>
                            <div style="font-size: 9.5px; color: #475569;">واحد اعتبارات و دریافت اسناد تجاری</div>
                        </td>
                        <td style="width: 34%; text-align: center; vertical-align: top; border: none; padding: 0;">
                            <div style="display: inline-block; padding: 3px 14px; border: 2px solid #000000; border-radius: 8px; background-color: #f1f5f9;">
                                <div style="font-size: 13.5px; font-weight: 900; color: #000000;">رسید دریافت چک</div>
                            </div>
                            <div style="margin-top: 3px;">
                                <span style="display: inline-block; padding: 1.5px 8px; border: 1.5px solid ${receipt.status === 'REGISTERED_IN_DALKAM' ? '#0d9488' : sayanStatus.border}; border-radius: 6px; background: ${receipt.status === 'REGISTERED_IN_DALKAM' ? '#f0fdfa' : sayanStatus.bg}; color: ${receipt.status === 'REGISTERED_IN_DALKAM' ? '#115e59' : sayanStatus.text}; font-size: 9.5px; font-weight: 900;">
                                    ${receipt.status === 'CANCELLED'
                                        ? `وضعیت رسید: ${escapeHtml(sayanStatus.label)}`
                                        : receipt.status === 'REGISTERED_IN_DALKAM'
                                            ? `ثبت در دلکام (سند #${escapeHtml(toPersianDigits(receipt.dalkamVoucherNo || '-'))})`
                                            : receipt.dalkamRegistered
                                                ? `${escapeHtml(sayanStatus.label)} • دلکام (#${escapeHtml(toPersianDigits(receipt.dalkamVoucherNo || '-'))})`
                                                : `وضعیت سایان: ${escapeHtml(sayanStatus.label)}`}
                                </span>
                            </div>
                        </td>
                        <td style="width: 33%; text-align: left; vertical-align: top; border: none; padding: 0; font-family: monospace; font-size: 10.5px;">
                            <div style="margin-bottom: 1.5px;"><span style="font-family: inherit; font-size: 10px; color: #475569;">شماره رسید: </span><strong style="font-size: 12.5px; font-weight: 900; background: #f1f5f9; padding: 1px 4px; border: 1px solid #cbd5e1; border-radius: 4px;">#${escapeHtml(toPersianDigits(receipt.receiptNo || receipt.id))}</strong></div>
                            <div style="margin-bottom: 1.5px;"><span style="font-family: inherit; font-size: 10px; color: #475569;">شماره پشت‌نمره: </span><strong style="font-size: 11.5px; font-weight: 900;">${escapeHtml(toPersianDigits(receipt.poshtNomreh || '-'))}</strong></div>
                            <div style="margin-bottom: 1.5px;"><span style="font-family: inherit; font-size: 10px; color: #475569;">تاریخ صدور: </span><strong style="font-size: 11px; font-weight: 900;">${escapeHtml(toPersianDigits(receiptDate))}</strong> <span style="font-family: inherit; font-size: 9.5px; color: #64748b;">(سال مالی: ${escapeHtml(toPersianDigits(receipt.fiscalYear || '۱۴۰۵'))})</span></div>
                            ${sayanDocNo || sayanArchiveCode ? `<div><span style="font-family: inherit; font-size: 9.5px; color: #475569;">سند/بایگانی سایان: </span><strong style="font-size: 10.5px;">${escapeHtml(toPersianDigits(sayanDocNo || '-'))} / ${escapeHtml(toPersianDigits(sayanArchiveCode || '-'))}</strong></div>` : ''}
                        </td>
                    </tr>
                </table>

                <div style="margin-top: 4px; padding-top: 4px; border-top: 1px dashed #94a3b8; display: flex; justify-content: space-between; font-size: 11px; gap: 8px;">
                    <div style="flex: 1;">
                        <span style="color: #334155; font-weight: 900; font-size: 11px;">دریافت شد از: </span>
                        <strong style="font-size: 13.5px; font-weight: 900; color: #000000; letter-spacing: -0.2px;">${escapeHtml(receipt.personName || 'شخص نامشخص')}</strong>
                        <span style="font-family: monospace; font-size: 10px; font-weight: bold; color: #1e293b; background: #e2e8f0; padding: 1px 5px; border-radius: 4px; border: 1px solid #94a3b8; margin-right: 4px;">(کد: ${escapeHtml(toPersianDigits(receipt.personCode))})</span>
                    </div>
                    <div>
                        <span style="color: #475569; font-weight: bold;">صندوق: </span>
                        <strong style="color: #000000;">${escapeHtml(receipt.cashboxTitle || (receipt.cashboxCode === '11001' ? 'صندوق دفتر مرکزی' : `صندوق کد ${toPersianDigits(receipt.cashboxCode)}`))}</strong>
                    </div>
                    <div>
                        <span style="color: #475569; font-weight: bold;">بابت: </span>
                        <span style="color: #000000; font-weight: 600;">${escapeHtml(receipt.description || 'تسویه حساب و واریز اسناد دریافتنی')}</span>
                    </div>
                </div>
            </div>

            <!-- Table of Cheques -->
            <div style="flex: 1; margin: 4px 0; display: flex; flex-direction: column; justify-content: center;">
                <table style="width: 100%; border-collapse: collapse; border: 1.5px solid #000000; text-align: right; background-color: #ffffff; color: #0f172a;">
                    <thead>
                        <tr style="background-color: #f1f5f9; border-bottom: 1.5px solid #000000; font-size: 10px; font-weight: 900; color: #000000;">
                            <th style="padding: 3px 3px; border-left: 1px solid #000000; text-align: center; width: 26px;">ردیف</th>
                            <th style="padding: 3px 5px; border-left: 1px solid #000000; text-align: right; width: 118px;">شماره چک / شناسه صیاد</th>
                            <th style="padding: 3px 4px; border-left: 1px solid #000000; text-align: center; width: 66px;">سررسید</th>
                            <th style="padding: 3px 5px; border-left: 1px solid #000000; text-align: left; width: 88px;">مبلغ (ریال)</th>
                            <th style="padding: 3px 4px; border-left: 1px solid #000000; text-align: center; width: 78px;">بانک / حساب</th>
                            <th style="padding: 3px 5px; border-left: 1px solid #000000; text-align: right;">صاحب چک / نسبت</th>
                            <th style="padding: 3px 5px; border-left: 1px solid #000000; text-align: right; width: 118px;">وضعیت ثبت صیادی</th>
                            <th style="padding: 3px 5px; text-align: right;">شرح / پشت‌نمره</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rowsHtml}
                    </tbody>
                </table>
            </div>

            <!-- Financial Totals -->
            <div style="border: 1.5px solid #000000; border-radius: 6px; padding: 4px 8px; background-color: #f8fafc; font-size: 11.5px;">
                <table style="width: 100%; border-collapse: collapse; border: none;">
                    <tr>
                        <td style="text-align: right; border: none; padding: 0;">
                            <span style="font-weight: bold; color: #334155;">جمع کل مبالغ: </span>
                            <strong style="font-family: monospace; font-size: 14px; font-weight: 900; color: #000000;">${toPersianDigits(totalAmount.toLocaleString('fa-IR'))} ریال</strong>
                            <span style="font-family: monospace; font-size: 11px; font-weight: 900; background: #ffffff; padding: 1px 6px; border: 1px solid #cbd5e1; border-radius: 4px; margin-right: 6px;">(${toPersianDigits(Math.floor(totalAmount / 10).toLocaleString('fa-IR'))} تومان)</span>
                        </td>
                        <td style="text-align: left; border: none; padding: 0;">
                            <span style="color: #475569; font-weight: bold;">تعداد چک: </span>
                            <strong style="font-family: monospace; font-size: 13px; font-weight: 900;">${toPersianDigits(receipt.cheques.length)} فقره</strong>
                        </td>
                    </tr>
                </table>
                <div style="margin-top: 3px; padding-top: 3px; border-top: 1px solid #e2e8f0; font-size: 11px;">
                    <span style="font-weight: bold; color: #334155;">مبلغ به حروف: </span>
                    <strong style="color: #000000;">${amountInWords.rialWords} (${amountInWords.tomanWords})</strong>
                </div>
                <div style="font-size: 9px; color: #64748b; margin-top: 2px;">
                    * اسناد و چک‌های فوق‌الذکر جهت واریز به حساب و طی تشریفات بانکی دریافت گردید. تسویه نهایی منوط به وصول قطعی وجه در سررسیدهای مقرر در سامانه صیاد خواهد بود.
                </div>
            </div>

            <!-- Signatures Section -->
            <div style="margin-top: 5px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px;">
                <div style="border: 1px solid #000000; border-radius: 6px; padding: 4px 6px; height: 32px; display: flex; align-items: center; justify-content: space-between; background: #ffffff;">
                    <span style="font-size: 10px; font-weight: 900; color: #000000;">ثبت‌کننده:</span>
                    <span style="font-size: 10px; font-weight: bold; font-family: monospace; color: #000000; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 90px;">${receipt.createdByName || 'کاربر ثبت'}</span>
                </div>
                <div style="border: 1px solid #000000; border-radius: 6px; padding: 4px 6px; height: 32px; display: flex; align-items: center; justify-content: space-between; background: #ffffff;">
                    <span style="font-size: 10px; font-weight: 900; color: #000000;">واحد فروش:</span>
                    <span style="font-size: 10px; font-weight: bold; color: #334155;">تایید و تحویل</span>
                </div>
                <div style="border: 1px solid #000000; border-radius: 6px; padding: 4px 6px; height: 32px; display: flex; align-items: center; justify-content: space-between; background: #ffffff;">
                    <span style="font-size: 9.5px; font-weight: 900; color: #000000;">سرپرست مالی / مدیر مالی:</span>
                    <span style="font-size: 10px; font-weight: bold; color: #334155;">تایید شد</span>
                </div>
                <div style="border: 1px solid #000000; border-radius: 6px; padding: 4px 6px; height: 32px; display: flex; align-items: center; justify-content: space-between; background: #ffffff;">
                    <span style="font-size: 10px; font-weight: 900; color: #000000;">مدیرعامل:</span>
                    <span style="font-size: 10px; font-weight: bold; color: #334155;">مهر و امضا</span>
                </div>
            </div>

            <!-- Footer Bar -->
            <div style="margin-top: 3px; padding-top: 2px; border-top: 1px solid #e2e8f0; display: flex; justify-content: space-between; font-size: 8px; font-family: monospace; color: #64748b;">
                <span>سامانه هوشمند خزانه‌داری و چک لپان بافت</span>
                <span>شناسه سند: ${receipt.id || receipt.receiptNo}</span>
                <span>زمان چاپ: ${toPersianDigits(new Date().toLocaleTimeString('fa-IR'))}</span>
            </div>
        </div>
        `;
    }

    // PAGES 2+: Attached Images
    if (includeAttachments) {
        attachments.forEach((att, idx) => {
            const isImg = att.fileType?.startsWith('image/') || att.fileData?.startsWith('data:image');
            const src = resolveImageUrl(att.fileData || att.url || (att.fileName ? `/uploads/${att.fileName}` : ''));

            pagesHtml += `
            <div class="print-page a5-landscape">
                <!-- Attachment Header -->
                <div style="border-bottom: 2px solid #000000; padding-bottom: 4px;">
                    <table style="width: 100%; border-collapse: collapse; border: none;">
                        <tr>
                            <td style="width: 35%; text-align: right; vertical-align: top; border: none; padding: 0;">
                                <div style="font-size: 14px; font-weight: 900; color: #000000;">${escapeHtml(receipt.dalkamCompanyName || receipt.companyName || 'شرکت لپان بافت')}</div>
                                <div style="font-size: 10.5px; font-weight: bold; color: #334155; margin-top: 1px;">
                                    پیوست سند دریافت چک • برگه ${toPersianDigits(idx + 1)} از ${toPersianDigits(attachments.length)}
                                </div>
                            </td>
                            <td style="width: 30%; text-align: center; vertical-align: top; border: none; padding: 0;">
                                <div style="display: inline-block; padding: 2px 10px; border: 1px solid #000000; border-radius: 6px; background-color: #f1f5f9; font-size: 11px; font-weight: 900;">
                                    تصویر و مدارک پیوست چک
                                </div>
                            </td>
                            <td style="width: 35%; text-align: left; vertical-align: top; border: none; padding: 0; font-family: monospace; font-size: 10.5px;">
                                <div><span style="font-family: inherit; color: #475569;">پیوست رسید: </span><strong style="font-weight: 900;">#${toPersianDigits(receipt.receiptNo || receipt.id)}</strong></div>
                                <div><span style="font-family: inherit; color: #475569;">پشت‌نمره: </span><strong style="font-weight: 900;">${toPersianDigits(receipt.poshtNomreh || '-')}</strong></div>
                                <div><span style="font-family: inherit; color: #475569;">تاریخ: </span><strong>${toPersianDigits(receiptDate)}</strong></div>
                            </td>
                        </tr>
                    </table>

                    <div style="margin-top: 4px; padding-top: 3px; border-top: 1px dashed #cbd5e1; display: flex; justify-content: space-between; font-size: 10.5px; color: #334155;">
                        <div>
                            <span style="font-weight: bold; color: #475569;">طرف‌حساب: </span>
                            <strong style="color: #000000;">${receipt.personName} (کد ${toPersianDigits(receipt.personCode)})</strong>
                        </div>
                        <div style="font-family: monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 250px;">
                            <span style="font-family: inherit; font-weight: bold; color: #475569;">نام فایل: </span>
                            <strong>${att.fileName}</strong>
                        </div>
                        <div>
                            <span style="font-weight: bold; color: #475569;">مبلغ رسید: </span>
                            <strong style="font-family: monospace; color: #047857;">${toPersianDigits(totalAmount.toLocaleString('fa-IR'))} ریال</strong>
                        </div>
                    </div>
                </div>

                <!-- Attachment Image View -->
                <div style="flex: 1; margin: 6px 0; display: flex; align-items: center; justify-content: center; overflow: hidden; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 6px; padding: 4px;">
                    ${isImg && src ? `
                        <img src="${src}" alt="${att.fileName}" style="max-height: 105mm; max-width: 100%; object-fit: contain; margin: 0 auto; display: block;" />
                    ` : `
                        <div style="text-align: center; padding: 20px; color: #334155;">
                            <div style="font-size: 14px; font-weight: 900; margin-bottom: 5px;">${att.fileName}</div>
                            <div style="font-size: 11px; font-family: monospace; color: #64748b;">فرمت: ${att.fileType || 'سند پیوست'} • حجم: ${att.fileSize ? `${Math.round(att.fileSize / 1024)} KB` : '-'}</div>
                        </div>
                    `}
                </div>

                <!-- Attachment Footer -->
                <div style="border-top: 1px solid #e2e8f0; padding-top: 2px; display: flex; justify-content: space-between; font-size: 8.5px; font-family: monospace; color: #64748b;">
                    <span>سامانه هوشمند خزانه‌داری و چک لپان بافت</span>
                    <span>ضمیمه رسمی سند حسابداری</span>
                    <span>چاپ: ${toPersianDigits(receiptDate)} - ${toPersianDigits(new Date().toLocaleTimeString('fa-IR'))}</span>
                </div>
            </div>
            `;
        });
    }

    const totalPages = (includeReceipt ? 1 : 0) + (includeAttachments ? attachments.length : 0);

    return `
    <!DOCTYPE html>
    <html lang="fa" dir="rtl">
    <head>
        <meta charset="UTF-8">
        <title>رسید دریافت چک #${receipt.receiptNo || receipt.id} - لپان بافت</title>
        <style>
            @font-face {
                font-family: 'Vazirmatn';
                src: url('${fontRegUrl}') format('woff2');
                font-weight: 400;
                font-style: normal;
            }
            @font-face {
                font-family: 'Vazirmatn';
                src: url('${fontBoldUrl}') format('woff2');
                font-weight: 700;
                font-style: normal;
            }
            @font-face {
                font-family: 'Vazirmatn';
                src: url('${fontExtraBoldUrl}') format('woff2');
                font-weight: 800;
                font-style: normal;
            }
            @font-face {
                font-family: 'Vazirmatn';
                src: url('${fontBlackUrl}') format('woff2');
                font-weight: 900;
                font-style: normal;
            }
            @page {
                ${omitCssPageSizeLock ? '' : 'size: 210mm 148mm;'}
                margin: 0mm;
            }
            * {
                box-sizing: border-box;
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
            }
            html, body {
                margin: 0;
                padding: 0;
                width: 210mm;
                background-color: #ffffff !important;
                background: #ffffff !important;
                color: #000000 !important;
                font-family: "Vazirmatn", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Tahoma, sans-serif;
                direction: rtl;
                text-align: right;
            }
            .print-page {
                width: 198mm;
                height: 134mm;
                max-height: 134mm;
                margin: 3mm auto 0 auto;
                padding: 3mm 4.5mm;
                background-color: #ffffff !important;
                background: #ffffff !important;
                color: #000000 !important;
                border: 2px solid #000000;
                box-sizing: border-box;
                display: flex;
                flex-direction: column;
                justify-content: space-between;
                page-break-inside: avoid;
                break-inside: avoid;
                overflow: hidden;
            }
            .print-page:not(:last-child) {
                page-break-after: always;
                break-after: page;
            }
            .print-page:last-child {
                page-break-after: auto;
                break-after: auto;
            }
            @media print {
                html, body {
                    width: 210mm !important;
                    ${totalPages <= 1 ? 'height: 140mm !important; max-height: 140mm !important; overflow: hidden !important;' : 'height: auto !important;'}
                    margin: 0 !important;
                    padding: 0 !important;
                    background: #ffffff !important;
                    background-color: #ffffff !important;
                    color: #000000 !important;
                }
                #root, #root *, [class*="theme-"], [class*="bg-"], [class*="text-"], .dark, .dark * {
                    background: #ffffff !important;
                    background-color: #ffffff !important;
                    color: #000000 !important;
                    border-color: #000000 !important;
                    box-shadow: none !important;
                    filter: none !important;
                }
                .print-page {
                    width: 198mm !important;
                    height: 134mm !important;
                    max-height: 134mm !important;
                    margin: 3mm auto 0 auto !important;
                    padding: 3mm 4.5mm !important;
                    page-break-inside: avoid !important;
                    break-inside: avoid !important;
                    border: 1.5px solid #000000 !important;
                    background: #ffffff !important;
                    color: #000000 !important;
                }
                .print-page:not(:last-child) {
                    page-break-after: always !important;
                    break-after: page !important;
                }
                .print-page:last-child {
                    page-break-after: auto !important;
                    break-after: auto !important;
                }
            }
        </style>
    </head>
    <body>
        ${pagesHtml}
    </body>
    </html>
    `;
}

export const A5ChequeReceiptPrintModal: React.FC<Props> = ({
    isOpen = true,
    receipt,
    onClose,
    onRegisterNewNext
}) => {
    const [copied, setCopied] = React.useState(false);
    const [sharingToChat, setSharingToChat] = useState(false);
    const [printTarget, setPrintTarget] = useState<'all' | 'receipt' | 'attachments'>('all');
    const [isPrinting, setIsPrinting] = useState(false);

    const [downloadingPdf, setDownloadingPdf] = useState(false);

    if (!isOpen || !receipt) return null;

    const attachments = Array.isArray(receipt.attachments) ? receipt.attachments : [];
    const hasAttachments = attachments.length > 0;

    /**
     * Exact A5 Landscape Print:
     * 1. On Windows Electron (with native printHtml IPC): passes pageSize: 'A5', landscape: true,
     *    preferCSSPageSize: false directly to Windows GDI without CSS @page lock, eliminating double-rotation
     *    and respecting any user changes in the Windows Print Dialog.
     * 2. On Web / Tauri / older Electron: uses isolated hidden iframe with exact 210mm x 148mm layout
     *    (omitting conflicting CSS page locks on Electron so user printer settings are honored).
     */
    const handlePrintDirectly = async (target: 'all' | 'receipt' | 'attachments' = 'all') => {
        setIsPrinting(true);
        setPrintTarget(target);

        try {
            const electronApi = (window as any)?.electronAPI;
            const isElectronRuntime =
                Boolean(electronApi) ||
                (typeof navigator !== 'undefined' && /Electron/i.test(navigator.userAgent || ''));

            // Path 1: Native Electron printHtml (exact Windows A5 Landscape DEVMODE, zero double-rotation)
            if (electronApi && typeof electronApi.printHtml === 'function') {
                const nativeHtml = buildA5ChequePrintHtml(receipt, target, { omitCssPageSizeLock: true });
                const res = await electronApi.printHtml({
                    html: nativeHtml,
                    pageSize: 'A5',
                    landscape: true,
                    silent: false,
                    title: `رسید دریافت چک #${receipt.receiptNo || receipt.id}`
                });
                if (res && res.success) {
                    setIsPrinting(false);
                    return;
                }
                // If user explicitly cancelled Windows print dialog, do not open a second dialog
                if (res && /cancel/i.test(String(res.failureReason || ''))) {
                    setIsPrinting(false);
                    return;
                }
            }

            // Path 2: Isolated hidden iframe (on older Electron omit CSS @page size lock so Windows printer settings work!)
            const htmlContent = buildA5ChequePrintHtml(receipt, target, {
                omitCssPageSizeLock: isElectronRuntime
            });

            const existingIframe = document.getElementById('a5-cheque-print-iframe');
            if (existingIframe && existingIframe.parentNode) {
                existingIframe.parentNode.removeChild(existingIframe);
            }

            const iframe = document.createElement('iframe');
            iframe.id = 'a5-cheque-print-iframe';
            iframe.style.position = 'fixed';
            iframe.style.right = '0';
            iframe.style.bottom = '0';
            iframe.style.width = '210mm';
            iframe.style.height = '148mm';
            iframe.style.border = '0';
            iframe.style.opacity = '0';
            iframe.style.pointerEvents = 'none';
            iframe.style.zIndex = '-9999';
            document.body.appendChild(iframe);

            const frameWin = iframe.contentWindow;
            const frameDoc = frameWin?.document || iframe.contentDocument;
            if (!frameDoc || !frameWin) {
                if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
                window.print();
                setIsPrinting(false);
                return;
            }

            frameDoc.open();
            frameDoc.write(htmlContent);
            frameDoc.close();

            const cleanupIframe = () => {
                if (document.body.contains(iframe)) {
                    document.body.removeChild(iframe);
                }
            };

            let printTriggered = false;
            const triggerIframePrint = () => {
                if (printTriggered) return;
                printTriggered = true;
                try {
                    frameWin.onafterprint = () => {
                        setTimeout(cleanupIframe, 1000);
                    };
                    frameWin.focus();
                    frameWin.print();
                } catch (err) {
                    console.error('Iframe print error, falling back to window.print():', err);
                    window.print();
                } finally {
                    setIsPrinting(false);
                    setTimeout(cleanupIframe, 60000);
                }
            };

            // Wait for fonts & attachment images to finish loading before invoking print (capped at 1200ms)
            const waits: Promise<unknown>[] = [];
            try {
                const imgs = Array.from(frameDoc.querySelectorAll('img'));
                for (const img of imgs) {
                    if (!img.complete) {
                        waits.push(new Promise((res) => { img.onload = res; img.onerror = res; }));
                    }
                }
                if (frameDoc.fonts && frameDoc.fonts.ready) {
                    waits.push(frameDoc.fonts.ready.catch(() => {}));
                }
            } catch {}

            Promise.race([
                Promise.all(waits),
                new Promise((res) => setTimeout(res, 1200))
            ]).then(() => {
                setTimeout(triggerIframePrint, 80);
            });
        } catch (e) {
            console.error('Print build error:', e);
            window.print();
            setIsPrinting(false);
        }
    };

    /**
     * Generates a pixel-exact A5 Landscape PDF (210mm x 148mm) and opens/downloads it.
     * Guarantees 100% consistent A5 Landscape printing on any Windows printer driver and Android.
     */
    const handleDownloadExactA5Pdf = async () => {
        const el = document.getElementById('a5-cheque-receipt-preview-card');
        if (!el) return;
        setDownloadingPdf(true);
        try {
            const canvas = await html2canvas(el, {
                scale: 2.5,
                useCORS: true,
                allowTaint: true,
                backgroundColor: '#ffffff',
                logging: false,
                onclone: (doc: Document) => sanitizeClonedDocumentForPrint(doc, el)
            });
            const imgData = canvas.toDataURL('image/png');
            const pdf = new jsPDF({
                orientation: 'landscape',
                unit: 'mm',
                format: 'a5'
            });
            const pageW = pdf.internal.pageSize.getWidth(); // 210mm
            const pageH = pdf.internal.pageSize.getHeight(); // 148mm
            const margin = 4;
            const availW = pageW - margin * 2;
            const availH = pageH - margin * 2;
            const ratio = Math.min(availW / canvas.width, availH / canvas.height);
            const renderW = canvas.width * ratio;
            const renderH = canvas.height * ratio;
            const x = (pageW - renderW) / 2;
            const y = (pageH - renderH) / 2;
            pdf.addImage(imgData, 'PNG', x, y, renderW, renderH);
            const blob = pdf.output('blob');
            const fname = `Cheque_Receipt_A5_${receipt.receiptNo || receipt.id}.pdf`;
            await saveBlobAndOpenFile(blob, fname);
        } catch (err) {
            console.error('Exact A5 PDF export error:', err);
        } finally {
            setDownloadingPdf(false);
        }
    };

    const sayanStatusInfo = getSayanStatusInfo(receipt);
    const sayanDocNo = receipt.docNo || receipt.sayanDocNo;
    const sayanArchiveCode = receipt.archiveCode || receipt.sayanArchiveCode;

    const handleCopySummary = () => {
        if (!receipt) return;
        const chequeLines = (receipt.cheques || []).map((c, i) => {
            const sInfo = getSayadiRegistrationInfo(c);
            return `${i + 1}) چک ${c.chequeNumber} | صیاد: ${c.sayadId || '-'} | سررسید: ${toShamsiStr(c.dueDate)} | مبلغ: ${Number(c.amount || 0).toLocaleString('fa-IR')} ریال | ${c.bankName} | ${sInfo.label}`;
        }).join('\n');
        const text = `رسید دریافت چک #${receipt.receiptNo || receipt.id}\nشرکت لپان بافت\nوضعیت سایان: ${sayanStatusInfo.label}${sayanDocNo ? ` (سند ${sayanDocNo})` : ''}\nطرف حساب: ${receipt.personName} (کد: ${receipt.personCode})\nشماره پشت‌نمره: ${receipt.poshtNomreh || '-'}\nتعداد چک: ${receipt.cheques.length} فقره\nجمع کل: ${Number(receipt.totalAmount).toLocaleString('fa-IR')} ریال\n${chequeLines}\nبابت: ${receipt.description || '-'}`;
        navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    const handleShareToChat = async () => {
        if (!receipt) return;
        setSharingToChat(true);
        try {
            const el = document.getElementById('a5-cheque-receipt-preview-card');
            const summaryText = `📄 رسید دریافت چک #${receipt.receiptNo || receipt.id} - شرکت لپان بافت\n📌 وضعیت سایان: ${sayanStatusInfo.label}${sayanDocNo ? ` (سند ${sayanDocNo})` : ''}\n👤 طرف حساب: ${receipt.personName} (کد ${receipt.personCode})\n🏷️ شماره پشت‌نمره: ${receipt.poshtNomreh || '-'}\n💳 تعداد چک: ${receipt.cheques.length} فقره\n💰 جمع کل: ${Number(receipt.totalAmount).toLocaleString('fa-IR')} ریال\n📎 پیوست‌ها: ${attachments.length} فایل\n📝 بابت: ${receipt.description || '-'}`;
            if (el) {
                await shareElementToChat(
                    el,
                    `Cheque_Receipt_${receipt.receiptNo || receipt.id}.jpg`,
                    {
                        defaultMessage: summaryText,
                        title: 'ارسال رسید چک به گفتگو'
                    }
                );
            } else {
                openSendToChat({
                    defaultMessage: summaryText,
                    title: 'ارسال رسید چک به گفتگو'
                });
            }
        } catch (err) {
            console.error('Error sharing receipt to chat:', err);
            openSendToChat({
                defaultMessage: `📄 رسید دریافت چک #${receipt.receiptNo || receipt.id} - شرکت لپان بافت\n👤 طرف حساب: ${receipt.personName}\n💰 جمع کل: ${Number(receipt.totalAmount).toLocaleString('fa-IR')} ریال`,
                title: 'ارسال رسید چک به گفتگو'
            });
        } finally {
            setSharingToChat(false);
        }
    };

    const totalAmount = Number(receipt.totalAmount) || 0;
    const amountInWords = formatChequeAmountInWords(totalAmount);
    const receiptDate = receipt.docDateShamsi || toShamsiStr(receipt.docDate || receipt.createdAt) || toShamsiStr(new Date().toISOString());

    const modalContent = (
        <div 
            className="fixed inset-0 z-[100] flex items-center justify-center p-2 sm:p-4 md:p-6 bg-slate-950/85 backdrop-blur-sm overflow-hidden animate-fade-in select-text"
            dir="rtl"
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            {/* Global Print Fallback Styles */}
            <style>{`
                @media print {
                    @page {
                        size: A5 landscape;
                        margin: 2mm 3mm;
                    }
                    * {
                        -webkit-print-color-adjust: exact !important;
                        print-color-adjust: exact !important;
                    }
                    html, html.dark, body, body.dark, #root {
                        background: #ffffff !important;
                        background-color: #ffffff !important;
                        color: #000000 !important;
                        margin: 0 !important;
                        padding: 0 !important;
                    }
                    .no-print {
                        display: none !important;
                    }
                }
            `}</style>

            <div 
                className="relative w-full max-w-5xl bg-slate-900 border border-slate-700/80 rounded-3xl shadow-2xl overflow-hidden flex flex-col text-slate-100 max-h-[92vh] h-[92vh] sm:h-auto shrink-0"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Modal Top Control Bar */}
                <div className="no-print p-4 bg-slate-800/95 border-b border-slate-700 flex flex-wrap items-center justify-between gap-3 shrink-0">
                    <div className="flex items-center gap-2.5">
                        <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-lg shadow-emerald-600/30">
                            <CheckCircle2 className="w-5 h-5" />
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <h3 className="text-sm sm:text-base font-black text-white">
                                    رسید دریافت چک با موفقیت ثبت شد
                                </h3>
                                <span className="px-2 py-0.5 rounded-md bg-emerald-950 text-emerald-300 text-[11px] font-mono font-bold border border-emerald-800">
                                    رسید شماره #{toPersianDigits(receipt.receiptNo || receipt.id)}
                                </span>
                                {hasAttachments && (
                                    <span className="px-2 py-0.5 rounded-md bg-indigo-950 text-indigo-300 text-[11px] font-mono font-bold border border-indigo-800 flex items-center gap-1">
                                        <Paperclip className="w-3 h-3" />
                                        <span>{toPersianDigits(attachments.length)} پیوست</span>
                                    </span>
                                )}
                            </div>
                            <p className="text-xs text-slate-400">
                                شرکت لپان بافت • آماده چاپ شفاف و مستقیم A5 افقی
                            </p>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={handleCopySummary}
                            className="px-3 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-bold flex items-center gap-1.5 transition-colors"
                            title="کپی خلاصه رسید"
                        >
                            {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                            <span>{copied ? 'کپی شد' : 'کپی خلاصه'}</span>
                        </button>

                        <button
                            type="button"
                            data-cta-btn="true"
                            onClick={handleShareToChat}
                            disabled={sharingToChat}
                            className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black flex items-center gap-1.5 shadow-lg shadow-indigo-600/30 transition-all active:scale-95 disabled:opacity-50"
                            title="ارسال رسید به گفتگوی درون‌برنامه‌ای"
                        >
                            <MessageSquare className="w-4 h-4" />
                            <span>{sharingToChat ? 'در حال ارسال...' : 'ارسال به گفتگو'}</span>
                        </button>

                        {/* Print Group Buttons */}
                        {hasAttachments ? (
                            <div className="flex items-center bg-emerald-700 p-0.5 rounded-xl shadow-lg shadow-emerald-600/30">
                                <button
                                    type="button"
                                    data-cta-btn="true"
                                    onClick={() => handlePrintDirectly('all')}
                                    disabled={isPrinting}
                                    className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black flex items-center gap-1.5 transition-all active:scale-95"
                                    title="چاپ مستقیم و ایزوله رسید و فایل‌های پیوست"
                                >
                                    <Printer className="w-4 h-4" />
                                    <span>{isPrinting ? 'آماده‌سازی چاپ...' : 'چاپ کامل (رسید + پیوست‌ها)'}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handlePrintDirectly('receipt')}
                                    disabled={isPrinting}
                                    className="px-2.5 py-2 text-emerald-100 hover:text-white hover:bg-emerald-600/60 rounded-lg text-xs font-bold transition-colors"
                                    title="فقط چاپ برگه رسید"
                                >
                                    فقط رسید
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handlePrintDirectly('attachments')}
                                    disabled={isPrinting}
                                    className="px-2.5 py-2 text-emerald-100 hover:text-white hover:bg-emerald-600/60 rounded-lg text-xs font-bold transition-colors"
                                    title="فقط چاپ فایل‌های پیوست"
                                >
                                    فقط پیوست
                                </button>
                            </div>
                        ) : (
                            <button
                                type="button"
                                data-cta-btn="true"
                                onClick={() => handlePrintDirectly('all')}
                                disabled={isPrinting}
                                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black flex items-center gap-2 shadow-lg shadow-emerald-600/30 transition-all active:scale-95"
                            >
                                <Printer className="w-4 h-4" />
                                <span>{isPrinting ? 'آماده‌سازی چاپ...' : 'چاپ رسید (A5 افقی)'}</span>
                            </button>
                        )}

                        <button
                            type="button"
                            data-cta-btn="true"
                            onClick={handleDownloadExactA5Pdf}
                            disabled={downloadingPdf}
                            className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-black flex items-center gap-1.5 shadow-lg shadow-amber-600/30 transition-all active:scale-95 disabled:opacity-50"
                            title="تولید فایل PDF استاندارد A5 افقی (۲۱۰×۱۴۸ میلی‌متر) برای چاپ دقیق در ویندوز و موبایل"
                        >
                            <Download className="w-4 h-4" />
                            <span>{downloadingPdf ? 'در حال ساخت PDF...' : 'فایل PDF (A5 افقی)'}</span>
                        </button>

                        {onRegisterNewNext && (
                            <button
                                type="button"
                                data-cta-btn="true"
                                onClick={() => {
                                    onClose();
                                    onRegisterNewNext();
                                }}
                                className="px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition-colors"
                            >
                                ثبت رسید بعدی
                            </button>
                        )}

                        <button
                            type="button"
                            onClick={onClose}
                            className="p-2 rounded-xl bg-slate-700/80 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors"
                            title="بستن پنجره"
                        >
                            <X className="w-5 h-5" />
                        </button>
                    </div>
                </div>

                {/* Printable Visual Preview Area in Pure White */}
                <div className="flex-1 p-3 sm:p-6 bg-slate-950/60 overflow-y-auto space-y-6">
                    {/* PAGE 1 Preview Card */}
                    <div className="flex justify-center items-center">
                        <div
                            id="a5-cheque-receipt-preview-card"
                            data-print-sheet="true"
                            className="printable-content w-full max-w-[920px] aspect-[210/148] min-h-[560px] bg-white text-slate-900 rounded-xl shadow-2xl p-4 sm:p-5 border-2 border-slate-900 flex flex-col justify-between select-text"
                            style={{ backgroundColor: '#ffffff', color: '#0f172a' }}
                        >
                            {/* 1. Header Section */}
                            <div className="border-b-2 border-slate-900 pb-2">
                                <div className="flex items-start justify-between gap-2">
                                    {/* Company Logo & Identity */}
                                    <div className="text-right w-1/3">
                                        <h2 className="text-base sm:text-lg font-black text-slate-900 tracking-tight leading-tight">
                                            شرکت لپان بافت
                                        </h2>
                                        <p className="text-[11px] sm:text-xs text-slate-700 font-bold leading-tight mt-0.5">
                                            سیستم مدیریت مالی و خزانه‌داری
                                        </p>
                                        <p className="text-[10px] sm:text-[11px] text-slate-600 font-medium leading-tight">
                                            واحد اعتبارات و دریافت اسناد تجاری
                                        </p>
                                    </div>

                                    {/* Main Title Badge + Sayan Registration Status */}
                                    <div className="text-center w-1/3 flex flex-col items-center">
                                        <div className="px-4 py-1 rounded-xl border-2 border-slate-900 bg-slate-100 shadow-xs">
                                            <h1 className="text-sm sm:text-base font-black text-slate-900">
                                                رسید دریافت چک
                                            </h1>
                                        </div>
                                        <div
                                            className="mt-1.5 px-2.5 py-0.5 rounded-lg text-[10px] sm:text-[11px] font-black border"
                                            style={{
                                                backgroundColor: sayanStatusInfo.bg,
                                                borderColor: sayanStatusInfo.border,
                                                color: sayanStatusInfo.text,
                                            }}
                                        >
                                            {receipt.status === 'CANCELLED' ? 'وضعیت رسید: ابطال شده (بایگانی)' : `وضعیت سایان: ${sayanStatusInfo.label}`}
                                        </div>
                                    </div>

                                    {/* Tracking & Date Metadata */}
                                    <div className="text-left w-1/3 text-[11px] sm:text-xs font-mono space-y-0.5">
                                        <div className="flex justify-end items-center gap-1.5 font-bold">
                                            <span className="text-slate-700 font-sans text-[11px]">شماره رسید:</span>
                                            <span className="text-slate-900 font-black text-xs sm:text-sm font-mono px-1.5 py-0.2 rounded bg-slate-100 border border-slate-400">
                                                #{toPersianDigits(receipt.receiptNo || receipt.id)}
                                            </span>
                                        </div>
                                        <div className="flex justify-end items-center gap-1.5">
                                            <span className="text-slate-700 font-sans text-[11px] font-bold">شماره پشت‌نمره:</span>
                                            <span className="text-slate-900 font-black font-mono text-xs sm:text-[13px]">
                                                {toPersianDigits(receipt.poshtNomreh || '-')}
                                            </span>
                                        </div>
                                        <div className="flex justify-end items-center gap-1.5">
                                            <span className="text-slate-700 font-sans text-[11px] font-bold">تاریخ / سال مالی:</span>
                                            <span className="text-slate-900 font-black font-mono text-xs">
                                                {toPersianDigits(receiptDate)} ({toPersianDigits(receipt.fiscalYear || '۱۴۰۵')})
                                            </span>
                                        </div>
                                        {(sayanDocNo || sayanArchiveCode) && (
                                            <div className="flex justify-end items-center gap-1.5">
                                                <span className="text-slate-700 font-sans text-[10.5px] font-bold">سند / بایگانی سایان:</span>
                                                <span className="text-slate-900 font-black font-mono text-[11px]">
                                                    {toPersianDigits(sayanDocNo || '-')} / {toPersianDigits(sayanArchiveCode || '-')}
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* Party & Account Details Strip */}
                                <div className="mt-2 pt-1.5 border-t border-dashed border-slate-400 grid grid-cols-12 gap-1.5 text-xs sm:text-[13px]">
                                    <div className="col-span-12 sm:col-span-5 flex items-center gap-1.5">
                                        <span className="text-slate-800 text-xs shrink-0 font-black">دریافت شد از:</span>
                                        <span className="font-black text-slate-950 truncate text-sm sm:text-base tracking-tight">
                                            {receipt.personName || 'شخص نامشخص'}
                                        </span>
                                        <span className="text-slate-800 font-mono text-[11px] bg-slate-200/80 px-1.5 py-0.5 rounded border border-slate-400 shrink-0 font-black">
                                            (کد: {toPersianDigits(receipt.personCode)})
                                        </span>
                                    </div>

                                    <div className="col-span-6 sm:col-span-3 flex items-center gap-1.5">
                                        <span className="text-slate-700 text-xs shrink-0 font-bold">صندوق مقصد:</span>
                                        <span className="font-bold text-slate-900 text-xs sm:text-[12.5px] truncate">
                                            {receipt.cashboxTitle || (receipt.cashboxCode === '11001' ? 'صندوق دفتر مرکزی' : `صندوق کد ${toPersianDigits(receipt.cashboxCode)}`)}
                                        </span>
                                    </div>

                                    <div className="col-span-6 sm:col-span-4 flex items-center gap-1.5">
                                        <span className="text-slate-700 text-xs shrink-0 font-bold">بابت / شرح:</span>
                                        <span className="text-slate-900 font-medium truncate text-xs sm:text-[12px]" title={receipt.description}>
                                            {receipt.description || 'تسویه حساب و واریز اسناد دریافتنی'}
                                        </span>
                                    </div>
                                </div>
                            </div>

                            {/* 2. Detailed Table of Cheques */}
                            <div className="my-1.5 flex-1 flex flex-col justify-center overflow-x-auto">
                                <table
                                    className="w-full text-right border-2 border-slate-900 border-collapse bg-white"
                                    style={{ backgroundColor: '#ffffff', color: '#0f172a' }}
                                >
                                    <thead>
                                        <tr className="bg-slate-100 border-b-2 border-slate-900 text-[10.5px] sm:text-[11px] font-black text-slate-900" style={{ backgroundColor: '#f1f5f9', color: '#0f172a' }}>
                                            <th className="py-1.5 px-1 border-l border-slate-900 text-center w-7" style={{ color: '#0f172a' }}>ردیف</th>
                                            <th className="py-1.5 px-1.5 border-l border-slate-900 text-right" style={{ color: '#0f172a' }}>شماره چک / شناسه صیاد</th>
                                            <th className="py-1.5 px-1.5 border-l border-slate-900 text-center w-20" style={{ color: '#0f172a' }}>سررسید</th>
                                            <th className="py-1.5 px-1.5 border-l border-slate-900 text-left w-28" style={{ color: '#0f172a' }}>مبلغ (ریال)</th>
                                            <th className="py-1.5 px-1.5 border-l border-slate-900 text-center w-24" style={{ color: '#0f172a' }}>بانک / حساب</th>
                                            <th className="py-1.5 px-1.5 border-l border-slate-900 text-right" style={{ color: '#0f172a' }}>صاحب چک / نسبت</th>
                                            <th className="py-1.5 px-1.5 border-l border-slate-900 text-right w-32" style={{ color: '#0f172a' }}>وضعیت ثبت صیادی</th>
                                            <th className="py-1.5 px-1.5 text-right" style={{ color: '#0f172a' }}>شرح / پشت‌نمره</th>
                                        </tr>
                                    </thead>
                                    <tbody style={{ backgroundColor: '#ffffff', color: '#0f172a' }}>
                                        {(!receipt.cheques || receipt.cheques.length === 0) ? (
                                            <tr style={{ backgroundColor: '#ffffff', color: '#64748b' }}>
                                                <td colSpan={8} className="py-4 px-3 text-center text-xs font-bold">
                                                    {receipt.status === 'CANCELLED'
                                                        ? `رسید ابطال شده بدون ردیف چک${receipt.cancellationInfo?.reason ? ` — ${receipt.cancellationInfo.reason}` : ''}`
                                                        : 'بدون ردیف چک'}
                                                </td>
                                            </tr>
                                        ) : receipt.cheques.map((ch, idx) => {
                                            const sayadiInfo = getSayadiRegistrationInfo(ch);
                                            const issuerRel = getIssuerRelationLabel(ch, receipt.personName);
                                            const bankParts = [ch.bankName || '-', ch.branch ? `شعبه ${ch.branch}` : ''].filter(Boolean).join(' / ');
                                            const sayadDigits = String(ch.sayadId || '').trim();
                                            return (
                                                <tr
                                                    key={idx}
                                                    className="border-b border-slate-300 text-[11px] sm:text-xs"
                                                    style={{ backgroundColor: '#ffffff', color: '#0f172a' }}
                                                >
                                                    <td className="py-1.5 px-1 border-l border-slate-300 font-mono font-black text-center" style={{ color: '#0f172a', backgroundColor: '#ffffff' }}>
                                                        {toPersianDigits(ch.rowSeq || (idx + 1))}
                                                    </td>
                                                    <td className="py-1.5 px-1.5 border-l border-slate-300 text-right" style={{ color: '#0f172a', backgroundColor: '#ffffff' }}>
                                                        <div className="font-mono font-black dir-ltr text-right text-xs" style={{ color: '#0f172a' }}>
                                                            {toPersianDigits(ch.chequeNumber || '-')}
                                                        </div>
                                                        <div
                                                            className="font-mono text-[10px] font-bold dir-ltr text-right mt-0.5"
                                                            style={{ color: sayadDigits ? '#1e3a8a' : '#9f1239' }}
                                                        >
                                                            {sayadDigits ? `صیاد: ${toPersianDigits(sayadDigits)}` : 'بدون شناسه صیاد'}
                                                        </div>
                                                    </td>
                                                    <td className="py-1.5 px-1.5 border-l border-slate-300 font-mono font-bold text-center text-[11px]" style={{ color: '#0f172a', backgroundColor: '#ffffff' }}>
                                                        {toPersianDigits(toShamsiStr(ch.dueDate))}
                                                    </td>
                                                    <td className="py-1.5 px-1.5 border-l border-slate-300 font-mono font-black text-left dir-ltr text-xs" style={{ color: '#0f172a', backgroundColor: '#ffffff' }}>
                                                        {toPersianDigits(Number(ch.amount || 0).toLocaleString('fa-IR'))}
                                                    </td>
                                                    <td className="py-1.5 px-1.5 border-l border-slate-300 font-bold text-center text-[11px]" style={{ color: '#0f172a', backgroundColor: '#ffffff' }}>
                                                        <div>{bankParts}</div>
                                                        {ch.accountNo && (
                                                            <div className="font-mono text-[9.5px] font-normal mt-0.5" style={{ color: '#334155' }}>
                                                                حساب: {toPersianDigits(ch.accountNo)}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className="py-1.5 px-1.5 border-l border-slate-300 text-right max-w-[140px]" style={{ color: '#0f172a', backgroundColor: '#ffffff' }}>
                                                        <div className="font-bold truncate text-[11px]" style={{ color: '#0f172a' }}>
                                                            {ch.inNameOf || receipt.personName || '-'}
                                                        </div>
                                                        {issuerRel && (
                                                            <div className="text-[9.5px] font-black mt-0.5" style={{ color: '#0f766e' }}>
                                                                نسبت: {issuerRel}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className="py-1.5 px-1.5 border-l border-slate-300 text-right" style={{ color: '#0f172a', backgroundColor: '#ffffff' }}>
                                                        <span
                                                            className="inline-block px-1.5 py-0.5 rounded border text-[10px] font-black leading-tight"
                                                            style={{
                                                                backgroundColor: sayadiInfo.badgeBg,
                                                                borderColor: sayadiInfo.badgeBorder,
                                                                color: sayadiInfo.badgeText,
                                                            }}
                                                        >
                                                            {sayadiInfo.label}
                                                        </span>
                                                    </td>
                                                    <td className="py-1.5 px-1.5 font-medium text-right max-w-[120px] text-[10.5px]" style={{ color: '#0f172a', backgroundColor: '#ffffff' }}>
                                                        {ch.description || '-'}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>

                            {/* 3. Summary & Financial Totals */}
                            <div className="border-2 border-slate-900 rounded-lg p-2 bg-slate-50 space-y-1 text-xs sm:text-[13px]">
                                <div className="flex flex-wrap items-center justify-between gap-1.5">
                                    <div className="flex items-center gap-2">
                                        <span className="text-slate-800 font-bold text-xs sm:text-[13px]">جمع کل مبالغ:</span>
                                        <span className="font-mono font-black text-sm sm:text-base text-slate-900">
                                            {toPersianDigits(totalAmount.toLocaleString('fa-IR'))} ریال
                                        </span>
                                        <span className="text-xs font-mono font-black text-slate-900 bg-white px-2 py-0.5 rounded border border-slate-300">
                                            ({toPersianDigits(Math.floor(totalAmount / 10).toLocaleString('fa-IR'))} تومان)
                                        </span>
                                    </div>

                                    <div className="text-xs sm:text-[13px]">
                                        <span className="text-slate-700 font-bold">مجموع تعداد: </span>
                                        <span className="font-mono font-black text-slate-900">
                                            {toPersianDigits(receipt.cheques.length)} فقره
                                        </span>
                                    </div>
                                </div>

                                <div className="text-xs sm:text-[13px] pt-1 border-t border-slate-300 flex items-start gap-1.5">
                                    <span className="font-bold text-slate-800 shrink-0">مبلغ کل به حروف:</span>
                                    <span className="font-black text-slate-900 leading-tight">
                                        {amountInWords.rialWords} ({amountInWords.tomanWords})
                                    </span>
                                </div>

                                <p className="text-[9.5px] sm:text-[10px] text-slate-600 leading-tight font-medium">
                                    * اسناد و چک‌های فوق‌الذکر جهت واریز به حساب و طی تشریفات بانکی دریافت گردید. تسویه نهایی منوط به وصول قطعی وجه در سررسیدهای مقرر در سامانه صیاد خواهد بود.
                                </p>
                            </div>

                            {/* 4. Official Signatures */}
                            <div className="mt-1.5 pt-1 grid grid-cols-4 gap-2 text-center text-xs">
                                <div className="border-2 border-slate-900 rounded-lg p-1.5 flex items-center justify-between px-2 h-8 sm:h-9 bg-white text-slate-900">
                                    <span className="font-black text-slate-900 text-[11px] sm:text-xs leading-none shrink-0">
                                        ثبت‌کننده:
                                    </span>
                                    <span className="text-[10.5px] sm:text-[11.5px] text-slate-900 font-bold font-mono truncate max-w-[90px]">
                                        {receipt.createdByName || 'کاربر ثبت'}
                                    </span>
                                </div>

                                <div className="border-2 border-slate-900 rounded-lg p-1.5 flex items-center justify-between px-2 h-8 sm:h-9 bg-white text-slate-900">
                                    <span className="font-black text-slate-900 text-[11px] sm:text-xs leading-none shrink-0">
                                        واحد فروش:
                                    </span>
                                    <span className="text-[10.5px] sm:text-[11px] text-slate-800 font-bold">
                                        تایید و تحویل
                                    </span>
                                </div>

                                <div className="border-2 border-slate-900 rounded-lg p-1.5 flex items-center justify-between px-2 h-8 sm:h-9 bg-white text-slate-900">
                                    <span className="font-black text-slate-900 text-[10px] sm:text-[11px] leading-none shrink-0">
                                        سرپرست مالی / مدیر مالی:
                                    </span>
                                    <span className="text-[10.5px] sm:text-[11px] text-slate-800 font-bold">
                                        تایید شد
                                    </span>
                                </div>

                                <div className="border-2 border-slate-900 rounded-lg p-1.5 flex items-center justify-between px-2 h-8 sm:h-9 bg-white text-slate-900">
                                    <span className="font-black text-slate-900 text-[11px] sm:text-xs leading-none shrink-0">
                                        مدیرعامل:
                                    </span>
                                    <span className="text-[10.5px] sm:text-[11px] text-slate-800 font-bold">
                                        مهر و امضا
                                    </span>
                                </div>
                            </div>

                            {/* Footer */}
                            <div className="mt-0.5 pt-0.5 border-t border-slate-200 flex items-center justify-between text-[8px] text-slate-500 font-mono">
                                <span>سامانه هوشمند خزانه‌داری و چک لپان بافت</span>
                                <span>شناسه سند: {receipt.id || receipt.receiptNo}</span>
                                <span>زمان چاپ: {toPersianDigits(new Date().toLocaleTimeString('fa-IR'))}</span>
                            </div>
                        </div>
                    </div>

                    {/* Attached Images Preview */}
                    {hasAttachments && attachments.map((att, idx) => {
                        const isImg = att.fileType?.startsWith('image/') || att.fileData?.startsWith('data:image');
                        const src = resolveImageUrl(att.fileData || att.url || (att.fileName ? `/uploads/${att.fileName}` : ''));

                        return (
                            <div key={att.id || idx} className="flex justify-center items-center">
                                <div 
                                    className="printable-content w-full max-w-[920px] aspect-[210/148] min-h-[560px] bg-white text-slate-900 rounded-xl shadow-2xl p-4 sm:p-5 border-2 border-slate-900 flex flex-col justify-between select-text"
                                    style={{ backgroundColor: '#ffffff', color: '#0f172a' }}
                                >
                                    <div className="border-b-2 border-slate-900 pb-2">
                                        <div className="flex items-center justify-between">
                                            <div className="text-right">
                                                <h3 className="text-base font-black text-slate-900">
                                                    شرکت لپان بافت
                                                </h3>
                                                <p className="text-xs text-slate-700 font-bold mt-0.5">
                                                    پیوست رسمی سند دریافت چک • برگه {toPersianDigits(idx + 1)} از {toPersianDigits(attachments.length)}
                                                </p>
                                            </div>

                                            <div className="text-center">
                                                <span className="px-3 py-1 rounded-lg border border-slate-900 font-black text-xs bg-slate-100">
                                                    تصویر و مدارک پیوست چک
                                                </span>
                                            </div>

                                            <div className="text-left font-mono text-xs space-y-0.5">
                                                <div>
                                                    <span className="font-sans text-slate-700">پیوست رسید: </span>
                                                    <span className="font-black text-slate-900">#{toPersianDigits(receipt.receiptNo || receipt.id)}</span>
                                                </div>
                                                <div>
                                                    <span className="font-sans text-slate-700">پشت‌نمره: </span>
                                                    <span className="font-bold text-slate-900">{toPersianDigits(receipt.poshtNomreh || '-')}</span>
                                                </div>
                                                <div>
                                                    <span className="font-sans text-slate-700">تاریخ: </span>
                                                    <span className="font-bold text-slate-900">{toPersianDigits(receiptDate)}</span>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="mt-2 pt-1.5 border-t border-dashed border-slate-300 flex items-center justify-between text-xs text-slate-800">
                                            <div>
                                                <span className="font-bold text-slate-700">طرف‌حساب: </span>
                                                <span className="font-black text-slate-900">{receipt.personName} (کد {toPersianDigits(receipt.personCode)})</span>
                                            </div>
                                            <div className="truncate max-w-[300px]">
                                                <span className="font-bold text-slate-700">نام فایل: </span>
                                                <span className="font-mono font-bold text-slate-900">{att.fileName}</span>
                                            </div>
                                            <div>
                                                <span className="font-bold text-slate-700">مجموع رسید: </span>
                                                <span className="font-mono font-black text-emerald-700">{toPersianDigits(totalAmount.toLocaleString('fa-IR'))} ریال</span>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Image Display */}
                                    <div className="flex-1 my-2 flex items-center justify-center overflow-hidden bg-white border border-slate-300 rounded-lg p-2 min-h-[300px]">
                                        {isImg && src ? (
                                            <img
                                                src={src}
                                                alt={att.fileName}
                                                referrerPolicy="no-referrer"
                                                className="max-h-[320px] sm:max-h-[380px] max-w-full object-contain mx-auto rounded shadow-xs"
                                            />
                                        ) : (
                                            <div className="flex flex-col items-center justify-center p-6 text-slate-600 space-y-2">
                                                <FileText className="w-16 h-16 text-indigo-500" />
                                                <p className="font-bold text-sm text-slate-800">{att.fileName}</p>
                                                <p className="text-xs text-slate-500 font-mono">
                                                    فرمت فایل: {att.fileType || 'سند ضمیمه'} • حجم: {att.fileSize ? `${Math.round(att.fileSize / 1024)} KB` : '-'}
                                                </p>
                                            </div>
                                        )}
                                    </div>

                                    {/* Footer */}
                                    <div className="border-t border-slate-300 pt-1.5 flex items-center justify-between text-[9px] sm:text-[10px] text-slate-600 font-mono">
                                        <span>سامانه هوشمند خزانه‌داری و چک لپان بافت</span>
                                        <span>ضمیمه معتبر سند حسابداری و بایگانی</span>
                                        <span>چاپ: {toPersianDigits(receiptDate)} - {toPersianDigits(new Date().toLocaleTimeString('fa-IR'))}</span>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>

                {/* Bottom Bar */}
                <div className="no-print p-3 bg-slate-800/90 border-t border-slate-700/80 flex items-center justify-between text-xs text-slate-400 shrink-0">
                    <span className="flex items-center gap-1 text-[11px]">
                        <span>شرکت </span>
                        <strong className="text-white font-bold">لپان بافت</strong>
                        <span> • چاپ کاملاً شفاف و سفید روی ابعاد </span>
                        <strong className="text-white font-bold">A5 افقی (Landscape)</strong>
                    </span>

                    <button
                        type="button"
                        onClick={onClose}
                        className="px-4 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold transition-colors"
                    >
                        بستن
                    </button>
                </div>
            </div>
        </div>
    );

    return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
