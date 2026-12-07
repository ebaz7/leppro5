import { exportReportHtmlSmart, PdfOrientationSetting } from './pdfGenerator';
import { LotteryCampaign, LotteryProposalData, LotteryProposalGoal } from '../types';

const escapeHtml = (raw: unknown): string => {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

const formatFaNumber = (n: number): string => {
  if (!Number.isFinite(n)) return '۰';
  return Math.round(n).toLocaleString('fa-IR');
};

const formatFaToman = (n: number): string => {
  if (!Number.isFinite(n)) return '۰ تومان';
  return `${Math.round(n).toLocaleString('fa-IR')} تومان`;
};

const formatFaDate = (ts?: number | string): string => {
  try {
    const d = ts ? new Date(ts) : new Date();
    return d.toLocaleDateString('fa-IR', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  } catch {
    return '';
  }
};

const GOAL_CATEGORY_LABELS: Record<string, string> = {
  growth: 'رشد فروش',
  data: 'داده و کشف مشتری',
  cx: 'تجربه و رضایت (CX)',
  retention: 'وفاداری و کانال مستقیم',
  efficiency: 'بهره‌وری و ROI',
  custom: 'هدف اختصاصی'
};

const GOAL_PRIORITY_LABELS: Record<string, { label: string; bg: string; color: string }> = {
  high: { label: 'اولویت بالا', bg: '#fee2e2', color: '#991b1b' },
  medium: { label: 'اولویت متوسط', bg: '#fef3c7', color: '#92400e' },
  low: { label: 'اولویت تکمیلی', bg: '#e0f2fe', color: '#075985' }
};

const wrapStandaloneA4Html = (title: string, bodyHtml: string, orientation: 'portrait' | 'landscape' = 'portrait'): string => {
  const pageSize = orientation === 'landscape' ? 'A4 landscape' : 'A4 portrait';
  return `<!DOCTYPE html>
<html dir="rtl" lang="fa">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page {
      size: ${pageSize};
      margin: 10mm 11mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      direction: rtl;
      background: #ffffff !important;
      color: #0f172a !important;
      font-family: 'Vazirmatn', 'IRANSans', 'Tahoma', 'Segoe UI', sans-serif;
      font-size: 11px;
      line-height: 1.72;
    }
    .doc-wrap {
      width: 100%;
      max-width: ${orientation === 'landscape' ? '1060px' : '780px'};
      margin: 0 auto;
      background: #ffffff;
      color: #0f172a;
    }
    .doc-header {
      border-bottom: 2.5px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 14px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
    }
    .doc-eyebrow {
      font-size: 9.5px;
      font-weight: 800;
      color: #475569;
      letter-spacing: 0.2px;
      margin-bottom: 4px;
    }
    .doc-title {
      font-size: 17px;
      font-weight: 900;
      color: #0f172a;
      margin: 0;
      line-height: 1.4;
    }
    .doc-subtitle {
      font-size: 10.5px;
      color: #475569;
      margin-top: 3px;
    }
    .doc-meta-box {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 7px 10px;
      font-size: 9.5px;
      min-width: 175px;
      line-height: 1.65;
    }
    .doc-meta-row {
      display: flex;
      justify-content: space-between;
      gap: 8px;
    }
    .doc-meta-label { color: #64748b; font-weight: 600; }
    .doc-meta-val { color: #0f172a; font-weight: 800; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-bottom: 14px;
    }
    .kpi-grid-3 {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
      margin-bottom: 14px;
    }
    .kpi-card {
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 8px 10px;
      background: #f8fafc;
    }
    .kpi-card.accent-emerald { background: #ecfdf5; border-color: #6ee7b7; }
    .kpi-card.accent-rose { background: #fff1f2; border-color: #fda4af; }
    .kpi-card.accent-amber { background: #fffbeb; border-color: #fcd34d; }
    .kpi-card.accent-indigo { background: #eef2ff; border-color: #a5b4fc; }
    .kpi-label { font-size: 9px; font-weight: 700; color: #475569; }
    .kpi-val { font-size: 15px; font-weight: 900; color: #0f172a; margin-top: 2px; }
    .kpi-sub { font-size: 8.5px; color: #64748b; margin-top: 2px; }
    .section {
      margin-bottom: 13px;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .section.allow-break {
      page-break-inside: auto;
      break-inside: auto;
    }
    .section-title {
      font-size: 12px;
      font-weight: 900;
      color: #0f172a;
      background: #f1f5f9;
      border-right: 4px solid #1e293b;
      padding: 5px 9px;
      border-radius: 4px;
      margin: 0 0 8px 0;
    }
    .section-title.danger {
      background: #fff1f2;
      border-right-color: #be123c;
      color: #881337;
    }
    .section-title.amber {
      background: #fffbeb;
      border-right-color: #b45309;
      color: #78350f;
    }
    .section-title.indigo {
      background: #eef2ff;
      border-right-color: #4338ca;
      color: #312e81;
    }
    .box {
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 9px 11px;
      background: #ffffff;
    }
    .box-muted {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 9px 11px;
      background: #f8fafc;
    }
    .box-notes {
      border: 1.5px dashed #d97706;
      border-radius: 8px;
      padding: 9px 12px;
      background: #fffbeb;
      white-space: pre-wrap;
      font-size: 10.5px;
      line-height: 1.85;
    }
    .two-col {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 9.8px;
    }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; break-inside: avoid; }
    th {
      background: #1e293b;
      color: #ffffff;
      font-weight: 800;
      text-align: right;
      padding: 6px 7px;
      border: 1px solid #1e293b;
    }
    th.rose-head {
      background: #9f1239;
      border-color: #9f1239;
    }
    td {
      padding: 5.5px 7px;
      border: 1px solid #cbd5e1;
      vertical-align: top;
      color: #0f172a;
    }
    tbody tr:nth-child(even) td {
      background: #f8fafc;
    }
    .badge {
      display: inline-block;
      padding: 1.5px 6px;
      border-radius: 99px;
      font-size: 8.5px;
      font-weight: 800;
      white-space: nowrap;
    }
    .badge-rose { background: #ffe4e6; color: #9f1239; }
    .badge-amber { background: #fef3c7; color: #92400e; }
    .badge-emerald { background: #d1fae5; color: #065f46; }
    .badge-indigo { background: #e0e7ff; color: #3730a3; }
    .badge-slate { background: #e2e8f0; color: #334155; }
    .bar-track {
      width: 100%;
      height: 7px;
      background: #e2e8f0;
      border-radius: 99px;
      overflow: hidden;
      margin-top: 3px;
    }
    .bar-fill {
      height: 100%;
      border-radius: 99px;
    }
    .sig-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 10px;
      margin-top: 14px;
    }
    .sig-box {
      border: 1px solid #94a3b8;
      border-radius: 8px;
      padding: 8px 10px;
      min-height: 74px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .sig-title { font-size: 9.5px; font-weight: 800; color: #334155; }
    .sig-line { font-size: 8.5px; color: #64748b; border-top: 1px dashed #cbd5e1; padding-top: 4px; text-align: center; }
    .doc-footer {
      margin-top: 14px;
      padding-top: 6px;
      border-top: 1px solid #cbd5e1;
      display: flex;
      justify-content: space-between;
      font-size: 8.5px;
      color: #64748b;
    }
    ul.clean-list {
      margin: 0;
      padding-right: 16px;
    }
    ul.clean-list li {
      margin-bottom: 4px;
    }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
  </style>
</head>
<body>
  <div class="doc-wrap">
    ${bodyHtml}
  </div>
</body>
</html>`;
};

export interface LotteryProposalFinancialSnapshot {
  totalPrizeBudget: number;
  totalWinners: number;
  printBudget: number;
  totalCampaignCost: number;
  expectedParticipants: number;
  costPerVerifiedLead: number;
  expectedIncrementalOrders: number;
  expectedIncrementalMargin: number;
  netProfit: number;
  roiPct: number;
  paybackOrders: number;
}

export interface LotteryProposalBaselineSnapshot {
  totalCustomers: number;
  botMembers: number;
  totalFeedbacks: number;
  avgNps: number;
  avgCsat: number;
}

export const buildLotteryProposalPrintHtml = (params: {
  proposal: LotteryProposalData;
  campaignTitle: string;
  campaignPrefix?: string;
  registrationDeadlineLabel?: string;
  drawDateLabel?: string;
  financial: LotteryProposalFinancialSnapshot;
  baseline?: LotteryProposalBaselineSnapshot | null;
  hasBaleBot?: boolean;
  hasTelegramBot?: boolean;
}): string => {
  const {
    proposal,
    campaignTitle,
    campaignPrefix,
    registrationDeadlineLabel,
    drawDateLabel,
    financial,
    baseline,
    hasBaleBot,
    hasTelegramBot
  } = params;

  const goalsRows = (proposal.strategicGoals || [])
    .map((g: LotteryProposalGoal, idx: number) => {
      const catLabel = GOAL_CATEGORY_LABELS[g.category] || 'هدف تخصصی';
      const prio = GOAL_PRIORITY_LABELS[g.priority] || GOAL_PRIORITY_LABELS.medium;
      return `<tr>
        <td style="text-align:center;font-weight:800;width:24px;">${idx + 1}</td>
        <td>
          <div style="font-weight:800;color:#0f172a;">${escapeHtml(g.title)}</div>
          ${g.description ? `<div style="font-size:9px;color:#475569;margin-top:2px;">${escapeHtml(g.description)}</div>` : ''}
          <div style="margin-top:4px;">
            <span class="badge badge-slate">${escapeHtml(catLabel)}</span>
            <span class="badge" style="background:${prio.bg};color:${prio.color};margin-right:3px;">${escapeHtml(prio.label)}</span>
          </div>
        </td>
        <td style="width:140px;">
          <div style="font-weight:700;color:#1e293b;">${escapeHtml(g.kpiMetric)}</div>
          <div style="font-size:8.5px;color:#64748b;margin-top:2px;">سنجش: ${escapeHtml(g.measurementMethod)}</div>
        </td>
        <td style="width:125px;font-weight:800;color:#065f46;">${escapeHtml(g.targetValue)}</td>
        <td style="width:92px;color:#334155;">${escapeHtml(g.ownerUnit)}</td>
      </tr>`;
    })
    .join('');

  const prizeRows = (proposal.prizeBudgets || [])
    .map(p => {
      const rowTotal = (Number(p.winnerCount) || 0) * (Number(p.unitCostToman) || 0);
      return `<tr>
        <td style="text-align:center;font-weight:800;">رتبه ${p.rank}</td>
        <td style="font-weight:700;">${escapeHtml(p.title)}</td>
        <td style="text-align:center;font-weight:800;">${formatFaNumber(p.winnerCount)} نفر</td>
        <td style="text-align:left;">${formatFaToman(p.unitCostToman)}</td>
        <td style="text-align:left;font-weight:800;">${formatFaToman(rowTotal)}</td>
      </tr>`;
    })
    .join('');

  const stepRows = (proposal.operationalSteps || [])
    .map(s => `<tr>
      <td style="font-weight:800;white-space:nowrap;">${escapeHtml(s.phase)}</td>
      <td style="font-weight:700;">${escapeHtml(s.title)}</td>
      <td>${escapeHtml(s.owner)}</td>
      <td style="white-space:nowrap;">${escapeHtml(s.timing)}</td>
      <td>${escapeHtml(s.deliverable)}</td>
    </tr>`)
    .join('');

  const riskRows = (proposal.riskMitigations || [])
    .map(r => `<tr>
      <td style="font-weight:700;color:#9f1239;width:36%;">${escapeHtml(r.risk)}</td>
      <td style="color:#0f172a;">${escapeHtml(r.mitigation)}</td>
    </tr>`)
    .join('');

  const recsHtml = (proposal.managementRecommendations || [])
    .map(item => `<li>${escapeHtml(item)}</li>`)
    .join('');

  const notesBlock = proposal.freeformGoalNotes?.trim()
    ? `<div class="section">
        <div class="section-title amber">یادداشت‌های اختصاصی اهداف و نکات مدیریتی</div>
        <div class="box-notes">${escapeHtml(proposal.freeformGoalNotes)}</div>
      </div>`
    : '';

  const baselineStrip = baseline
    ? `<div class="section">
        <div class="section-title">وضعیت پایه فعلی CRM پیش از اجرای کمپین</div>
        <div class="kpi-grid">
          <div class="kpi-card"><div class="kpi-label">مشتریان ثبت‌شده CRM</div><div class="kpi-val">${formatFaNumber(baseline.totalCustomers)}</div></div>
          <div class="kpi-card"><div class="kpi-label">اعضای فعال ربات</div><div class="kpi-val">${formatFaNumber(baseline.botMembers)}</div></div>
          <div class="kpi-card"><div class="kpi-label">نظرسنجی‌های ثبت‌شده</div><div class="kpi-val">${formatFaNumber(baseline.totalFeedbacks)}</div></div>
          <div class="kpi-card"><div class="kpi-label">شاخص NPS / CSAT فعلی</div><div class="kpi-val">${baseline.avgNps} / ${baseline.avgCsat}</div></div>
        </div>
      </div>`
    : '';

  const bodyHtml = `
    <div class="doc-header">
      <div>
        <div class="doc-eyebrow">پروپوزال رسمی اجرایی و توجیه اقتصادی • سامانه یکپارچه ERP / CRM دلکام</div>
        <h1 class="doc-title">${escapeHtml(campaignTitle)}</h1>
        <div class="doc-subtitle">پیشنهاددهنده: ${escapeHtml(proposal.proposerName || 'واحد بازاریابی و CRM')} ${proposal.aiMeta?.generatedAt ? ' • تدوین و ساختاردهی با دستیار هوش مصنوعی مدیریت' : ''}</div>
      </div>
      <div class="doc-meta-box">
        <div class="doc-meta-row"><span class="doc-meta-label">تاریخ سند:</span><span class="doc-meta-val">${escapeHtml(formatFaDate())}</span></div>
        ${campaignPrefix ? `<div class="doc-meta-row"><span class="doc-meta-label">پیشوند کد QR:</span><span class="doc-meta-val mono">${escapeHtml(campaignPrefix)}</span></div>` : ''}
        ${registrationDeadlineLabel ? `<div class="doc-meta-row"><span class="doc-meta-label">مهلت ثبت کد:</span><span class="doc-meta-val">${escapeHtml(registrationDeadlineLabel)}</span></div>` : ''}
        ${drawDateLabel ? `<div class="doc-meta-row"><span class="doc-meta-label">زمان قرعه‌کشی:</span><span class="doc-meta-val">${escapeHtml(drawDateLabel)}</span></div>` : ''}
        <div class="doc-meta-row"><span class="doc-meta-label">کانال اجرا:</span><span class="doc-meta-val">${hasBaleBot && hasTelegramBot ? 'ربات بله و تلگرام' : hasBaleBot ? 'ربات بله' : hasTelegramBot ? 'ربات تلگرام' : 'بله / تلگرام / وب'}</span></div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card accent-amber">
        <div class="kpi-label">کل بودجه برآوردی طرح</div>
        <div class="kpi-val">${formatFaToman(financial.totalCampaignCost)}</div>
        <div class="kpi-sub">جوایز (${formatFaNumber(financial.totalWinners)} برنده) + چاپ</div>
      </div>
      <div class="kpi-card accent-indigo">
        <div class="kpi-label">مشارکت‌کنندگان احرازشده پیش‌بینی</div>
        <div class="kpi-val">${formatFaNumber(financial.expectedParticipants)} نفر</div>
        <div class="kpi-sub">از ${formatFaNumber(proposal.plannedCartons)} کارتن (${proposal.expectedScanRatePct}٪ اسکن)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">هزینه جذب هر مشتری (CPL)</div>
        <div class="kpi-val">${formatFaToman(financial.costPerVerifiedLead)}</div>
        <div class="kpi-sub">شامل نظرسنجی علمی + عضویت ربات</div>
      </div>
      <div class="kpi-card ${financial.roiPct >= 0 ? 'accent-emerald' : 'accent-rose'}">
        <div class="kpi-label">نرخ بازگشت سرمایه (ROI)</div>
        <div class="kpi-val">${financial.roiPct >= 0 ? '+' : ''}${formatFaNumber(financial.roiPct)}٪</div>
        <div class="kpi-sub">نقطه سربه‌سر: تنها ${formatFaNumber(financial.paybackOrders)} سفارش</div>
      </div>
    </div>

    <div class="section">
      <div class="section-title indigo">۱. خلاصه مدیریتی، بیان مسئله و مخاطب هدف</div>
      <div class="box" style="margin-bottom:7px;">
        <div style="font-weight:800;color:#1e293b;margin-bottom:3px;">خلاصه اجرایی طرح:</div>
        <div>${escapeHtml(proposal.executiveSummary)}</div>
      </div>
      <div class="two-col">
        <div class="box-muted">
          <div style="font-weight:800;color:#9f1239;margin-bottom:3px;">مسئله و ضرورت اجرا:</div>
          <div>${escapeHtml(proposal.problemStatement)}</div>
        </div>
        <div class="box-muted">
          <div style="font-weight:800;color:#1e3a8a;margin-bottom:3px;">مخاطبان و سگمنت هدف:</div>
          <div>${escapeHtml(proposal.targetAudience)}</div>
        </div>
      </div>
    </div>

    ${baselineStrip}

    <div class="section allow-break">
      <div class="section-title">۲. ماتریس اهداف تخصصی و شاخص‌های کلیدی عملکرد (SMART KPIs)</div>
      <table>
        <thead>
          <tr>
            <th style="width:24px;text-align:center;">#</th>
            <th>هدف راهبردی و شرح عملیاتی</th>
            <th>شاخص اندازه‌گیری (KPI)</th>
            <th>هدف کمی (Target)</th>
            <th>واحد مسئول</th>
          </tr>
        </thead>
        <tbody>
          ${goalsRows}
        </tbody>
      </table>
    </div>

    ${notesBlock}

    <div class="section allow-break">
      <div class="section-title">۳. ساختار جوایز و تحلیل توجیه اقتصادی (Budget & ROI)</div>
      <table>
        <thead>
          <tr>
            <th style="text-align:center;width:68px;">رتبه</th>
            <th>شرح جایزه</th>
            <th style="text-align:center;width:78px;">تعداد برنده</th>
            <th style="text-align:left;width:125px;">برآورد هر جایزه</th>
            <th style="text-align:left;width:130px;">جمع ردیف</th>
          </tr>
        </thead>
        <tbody>
          ${prizeRows}
          <tr>
            <td colspan="4" style="font-weight:800;background:#f1f5f9;">هزینه چاپ و درج کارت/لیبل QR (${formatFaNumber(proposal.plannedCartons)} عدد × ${formatFaToman(proposal.printCostPerCardToman)})</td>
            <td style="text-align:left;font-weight:800;background:#f1f5f9;">${formatFaToman(financial.printBudget)}</td>
          </tr>
          <tr>
            <td colspan="4" style="font-weight:900;background:#fef3c7;color:#78350f;">جمع کل بودجه پیشنهادی طرح</td>
            <td style="text-align:left;font-weight:900;background:#fef3c7;color:#78350f;">${formatFaToman(financial.totalCampaignCost)}</td>
          </tr>
        </tbody>
      </table>
      ${proposal.roiNarrative ? `<div class="box-muted" style="margin-top:7px;"><strong>جمع‌بندی توجیه اقتصادی:</strong> ${escapeHtml(proposal.roiNarrative)}</div>` : ''}
    </div>

    <div class="section allow-break">
      <div class="section-title">۴. برنامه زمان‌بندی و فازبندی اجرا</div>
      <table>
        <thead>
          <tr>
            <th style="width:55px;">فاز</th>
            <th>شرح اقدام</th>
            <th style="width:120px;">مسئول اجرا</th>
            <th style="width:85px;">زمان‌بندی</th>
            <th>خروجی قابل تحویل</th>
          </tr>
        </thead>
        <tbody>
          ${stepRows}
        </tbody>
      </table>
    </div>

    <div class="section allow-break">
      <div class="section-title danger">۵. مدیریت ریسک و کنترل تقلب</div>
      <table>
        <thead>
          <tr>
            <th class="rose-head">ریسک احتمالی</th>
            <th class="rose-head">مکانیزم پیشگیری و کنترل سیستمی</th>
          </tr>
        </thead>
        <tbody>
          ${riskRows}
        </tbody>
      </table>
    </div>

    ${recsHtml ? `<div class="section">
      <div class="section-title indigo">۶. توصیه‌های تکمیلی به مدیریت ارشد</div>
      <div class="box"><ul class="clean-list">${recsHtml}</ul></div>
    </div>` : ''}

    <div class="section">
      <div class="section-title">۷. جدول بررسی و تصویب مدیریت</div>
      <div class="sig-grid">
        <div class="sig-box">
          <div class="sig-title">پیشنهاددهنده / واحد بازاریابی و CRM</div>
          <div class="sig-line">${escapeHtml(proposal.proposerName || 'واحد بازاریابی')} — امضاء و تاریخ</div>
        </div>
        <div class="sig-box">
          <div class="sig-title">واحد مالی و کنترل بودجه</div>
          <div class="sig-line">تایید بودجه و توجیه اقتصادی — امضاء</div>
        </div>
        <div class="sig-box">
          <div class="sig-title">تصویب نهایی مدیریت عامل</div>
          <div class="sig-line">موافقت / دستور اجرا — مهر و امضاء</div>
        </div>
      </div>
    </div>

    <div class="doc-footer">
      <span>تولید شده توسط ماژول استودیوی قرعه‌کشی و پروپوزال سامانه دلکام</span>
      <span>تاریخ چاپ: ${escapeHtml(formatFaDate())}</span>
    </div>
  `;

  return wrapStandaloneA4Html(`پروپوزال مدیریتی - ${campaignTitle}`, bodyHtml, 'portrait');
};

export interface ScientificSurveyReportData {
  feedback: {
    id: string;
    customerName: string;
    customerPhone: string;
    permitNumber?: string;
    npsScore: number;
    csatAvg: number;
    ratings?: Record<string, number>;
    comment?: string;
    source?: string;
    createdAt: number;
  };
  diagnosis: {
    compositeCxIndex: number;
    npsClass: string;
    npsClassLabel: string;
    severity: string;
    severityLabel: string;
    primaryReason: string;
    secondaryReasons: string[];
    dimensionBreakdown: Array<{
      key: string;
      label: string;
      score: number;
      statusLabel: string;
      gapFromTarget?: number;
      impactOnNps?: string;
    }>;
    recommendedActions?: string[];
    actionPlan?: Array<{ title: string; owner?: string; sla?: string; details?: string }>;
    narrativeSummary?: string;
    scientificNotes?: string[];
  };
  customer?: {
    name?: string;
    phone?: string;
    tier?: string;
    totalPermits?: number;
    loyaltyPoints?: number;
  } | null;
  recoveryTicket?: {
    id: string;
    title: string;
    status: string;
    priority: string;
    createdAt?: number;
  } | null;
}

export const buildScientificSurveyReportPrintHtml = (report: ScientificSurveyReportData): string => {
  const { feedback, diagnosis, customer, recoveryTicket } = report;
  const isCritical = diagnosis.severity === 'critical' || diagnosis.severity === 'high' || feedback.npsScore <= 6 || feedback.csatAvg <= 3;

  const dimRows = (diagnosis.dimensionBreakdown || [])
    .map(d => {
      const pct = Math.min(100, Math.max(0, (Number(d.score || 0) / 5) * 100));
      const barColor = d.score >= 4 ? '#10b981' : d.score >= 3 ? '#f59e0b' : '#e11d48';
      return `<tr>
        <td style="font-weight:800;">${escapeHtml(d.label)}</td>
        <td style="text-align:center;font-weight:900;width:72px;">${d.score} از ۵</td>
        <td style="width:155px;">
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${barColor};"></div></div>
        </td>
        <td style="width:120px;font-weight:700;color:${barColor};">${escapeHtml(d.statusLabel)}</td>
      </tr>`;
    })
    .join('');

  const secondaryHtml = (diagnosis.secondaryReasons || [])
    .map(r => `<li>${escapeHtml(r)}</li>`)
    .join('');

  const actionItems = (diagnosis.actionPlan && diagnosis.actionPlan.length > 0)
    ? diagnosis.actionPlan.map(a => `<li><strong>${escapeHtml(a.title)}</strong>${a.owner ? ` (${escapeHtml(a.owner)})` : ''}${a.sla ? ` — مهلت: ${escapeHtml(a.sla)}` : ''}${a.details ? `<div style="color:#475569;font-size:9.5px;">${escapeHtml(a.details)}</div>` : ''}</li>`).join('')
    : (diagnosis.recommendedActions || []).map(a => `<li>${escapeHtml(a)}</li>`).join('');

  const bodyHtml = `
    <div class="doc-header">
      <div>
        <div class="doc-eyebrow">گزارش علمی عارضه‌یابی تجربه مشتری (VoC / Root-Cause Diagnosis)</div>
        <h1 class="doc-title">${isCritical ? 'گزارش تخصصی نارضایتی و ریشه‌یابی مشتری' : 'گزارش تحلیل علمی نظرسنجی مشتری'}</h1>
        <div class="doc-subtitle">مشتری: ${escapeHtml(feedback.customerName || customer?.name || 'مشتری ثبت‌شده')} ${feedback.permitNumber ? ` • شماره حواله: ${escapeHtml(feedback.permitNumber)}` : ''}</div>
      </div>
      <div class="doc-meta-box">
        <div class="doc-meta-row"><span class="doc-meta-label">تاریخ ثبت نظر:</span><span class="doc-meta-val">${escapeHtml(formatFaDate(feedback.createdAt))}</span></div>
        <div class="doc-meta-row"><span class="doc-meta-label">تلفن مشتری:</span><span class="doc-meta-val mono">${escapeHtml(feedback.customerPhone || customer?.phone || '-')}</span></div>
        <div class="doc-meta-row"><span class="doc-meta-label">وضعیت شدت:</span><span class="doc-meta-val" style="color:${isCritical ? '#be123c' : '#065f46'};">${escapeHtml(diagnosis.severityLabel)}</span></div>
        <div class="doc-meta-row"><span class="doc-meta-label">کانال ثبت:</span><span class="doc-meta-val">${escapeHtml(feedback.source || 'ربات مشتریان')}</span></div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card ${feedback.npsScore <= 6 ? 'accent-rose' : feedback.npsScore >= 9 ? 'accent-emerald' : 'accent-amber'}">
        <div class="kpi-label">امتیاز وفاداری (NPS)</div>
        <div class="kpi-val">${feedback.npsScore} / ۱۰</div>
        <div class="kpi-sub">${escapeHtml(diagnosis.npsClassLabel)}</div>
      </div>
      <div class="kpi-card ${feedback.csatAvg <= 3 ? 'accent-rose' : 'accent-emerald'}">
        <div class="kpi-label">میانگین رضایت (CSAT)</div>
        <div class="kpi-val">${feedback.csatAvg} / ۵</div>
        <div class="kpi-sub">میانگین ۵ شاخص عملیاتی</div>
      </div>
      <div class="kpi-card accent-indigo">
        <div class="kpi-label">شاخص ترکیبی تجربه (CX)</div>
        <div class="kpi-val">${diagnosis.compositeCxIndex} / ۱۰۰</div>
        <div class="kpi-sub">وزن‌دهی علمی NPS + CSAT</div>
      </div>
      <div class="kpi-card ${recoveryTicket ? 'accent-amber' : ''}">
        <div class="kpi-label">وضعیت تیکت دلجویی</div>
        <div class="kpi-val" style="font-size:12px;">${recoveryTicket ? escapeHtml(recoveryTicket.status) : (isCritical ? 'نیاز به پیگیری فوری' : 'عدم نیاز به تیکت')}</div>
        <div class="kpi-sub">${recoveryTicket ? escapeHtml(recoveryTicket.title) : 'پایش خودکار سیستم'}</div>
      </div>
    </div>

    <div class="section">
      <div class="section-title ${isCritical ? 'danger' : 'indigo'}">۱. علت ریشه‌ای تشخیص داده‌شده (Root Cause Analysis)</div>
      <div class="box">
        <div style="font-weight:900;font-size:12px;color:${isCritical ? '#9f1239' : '#0f172a'};margin-bottom:5px;">علت اصلی: ${escapeHtml(diagnosis.primaryReason)}</div>
        ${diagnosis.narrativeSummary ? `<div style="margin-bottom:6px;color:#334155;">${escapeHtml(diagnosis.narrativeSummary)}</div>` : ''}
        ${secondaryHtml ? `<div style="font-weight:800;font-size:10px;margin-top:6px;">عوامل فرعی و هم‌بسته:</div><ul class="clean-list">${secondaryHtml}</ul>` : ''}
      </div>
    </div>

    <div class="section">
      <div class="section-title">۲. ریزامتیاز ابعاد پنج‌گانه کیفیت و خدمات</div>
      <table>
        <thead>
          <tr>
            <th>شاخص ارزیابی</th>
            <th style="text-align:center;">امتیاز</th>
            <th>نمودار تحقق</th>
            <th>ارزیابی علمی</th>
          </tr>
        </thead>
        <tbody>
          ${dimRows}
        </tbody>
      </table>
    </div>

    <div class="section">
      <div class="section-title amber">۳. متن دقیق بازخورد و شکایت/پیشنهاد مشتری</div>
      <div class="box-notes">${feedback.comment?.trim() ? escapeHtml(feedback.comment) : 'مشتری توضیح متنی اضافی ثبت نکرده و صرفاً امتیازهای شاخص‌ها را تکمیل نموده است.'}</div>
    </div>

    ${actionItems ? `<div class="section">
      <div class="section-title indigo">۴. برنامه اقدام اصلاحی و دلجویی پیشنهادی (Corrective Action Plan)</div>
      <div class="box"><ul class="clean-list">${actionItems}</ul></div>
    </div>` : ''}

    <div class="section">
      <div class="sig-grid">
        <div class="sig-box"><div class="sig-title">کارشناس CRM / پیگیری مشتری</div><div class="sig-line">نتیجه تماس و تاریخ</div></div>
        <div class="sig-box"><div class="sig-title">مدیر فروش / کنترل کیفیت</div><div class="sig-line">تایید اقدام اصلاحی</div></div>
        <div class="sig-box"><div class="sig-title">استحضار مدیریت عامل</div><div class="sig-line">امضاء و دستور پیگیری</div></div>
      </div>
    </div>

    <div class="doc-footer">
      <span>گزارش علمی نظرسنجی و ریشه‌یابی نارضایتی • سامانه دلکام</span>
      <span>تاریخ تهیه گزارش: ${escapeHtml(formatFaDate())}</span>
    </div>
  `;

  return wrapStandaloneA4Html(
    `${isCritical ? 'گزارش نارضایتی مشتری' : 'تحلیل علمی نظرسنجی'} - ${feedback.customerName || feedback.id}`,
    bodyHtml,
    'portrait'
  );
};

export interface MarketingAnalyticsPrintData {
  summary: {
    totalCustomers: number;
    botMembers: number;
    totalFeedbacks: number;
    avgNps: number;
    avgCsat: number;
    npsScore: number;
    promoters: number;
    passives: number;
    detractors: number;
    promoterPct: number;
    detractorPct: number;
    autoRecoveryTickets: number;
    totalLoyaltyPoints: number;
    totalLotteryParticipants?: number;
  };
  ratingsBreakdown: Array<{ key: string; label: string; avg: number; count: number }>;
  scientificOverview?: {
    avgCompositeCx?: number;
    criticalCount?: number;
    highRiskCount?: number;
    topDissatisfactionDrivers?: Array<{ reason: string; count: number; pct: number }>;
  };
  productDemand?: Array<{ product: string; count: number }>;
  recentFeedbacks: Array<{
    id: string;
    customerName: string;
    customerPhone: string;
    permitNumber?: string;
    npsScore: number;
    csatAvg: number;
    comment?: string;
    source?: string;
    createdAt: number;
    diagnosis?: {
      compositeCxIndex?: number;
      severity?: string;
      severityLabel?: string;
      primaryReason?: string;
      npsClassLabel?: string;
    };
  }>;
}

export const isDissatisfiedFeedback = (fb: {
  npsScore: number;
  csatAvg: number;
  diagnosis?: { severity?: string };
}): boolean => {
  return (
    Number(fb.npsScore) <= 6 ||
    Number(fb.csatAvg) <= 3.2 ||
    fb.diagnosis?.severity === 'critical' ||
    fb.diagnosis?.severity === 'high'
  );
};

export const buildMarketingAnalyticsPrintHtml = (
  data: MarketingAnalyticsPrintData,
  options: { mode: 'full' | 'dissatisfaction'; filtersLabel?: string } = { mode: 'full' }
): string => {
  const isDissatOnly = options.mode === 'dissatisfaction';
  const allFeedbacks = data.recentFeedbacks || [];
  const dissatisfiedList = allFeedbacks.filter(isDissatisfiedFeedback);
  const rowsToDisplay = isDissatOnly ? dissatisfiedList : allFeedbacks;

  const avgDissatNps = dissatisfiedList.length > 0
    ? (dissatisfiedList.reduce((s, f) => s + Number(f.npsScore || 0), 0) / dissatisfiedList.length).toFixed(1)
    : '۰';
  const avgDissatCsat = dissatisfiedList.length > 0
    ? (dissatisfiedList.reduce((s, f) => s + Number(f.csatAvg || 0), 0) / dissatisfiedList.length).toFixed(2)
    : '۰';

  const dimRows = (data.ratingsBreakdown || [])
    .map(r => {
      const pct = Math.min(100, Math.max(0, (Number(r.avg || 0) / 5) * 100));
      const color = r.avg >= 4 ? '#10b981' : r.avg >= 3 ? '#f59e0b' : '#e11d48';
      return `<tr>
        <td style="font-weight:800;">${escapeHtml(r.label)}</td>
        <td style="text-align:center;font-weight:900;">${r.avg} از ۵</td>
        <td style="text-align:center;">${formatFaNumber(r.count)} نظر</td>
        <td style="width:165px;"><div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${color};"></div></div></td>
      </tr>`;
    })
    .join('');

  const driverRows = (data.scientificOverview?.topDissatisfactionDrivers || [])
    .map((d, idx) => `<tr>
      <td style="text-align:center;font-weight:800;width:28px;">${idx + 1}</td>
      <td style="font-weight:700;color:#881337;">${escapeHtml(d.reason)}</td>
      <td style="text-align:center;font-weight:800;width:75px;">${formatFaNumber(d.count)} مورد</td>
      <td style="text-align:center;font-weight:800;width:70px;">${d.pct}٪</td>
    </tr>`)
    .join('');

  const feedbackRows = rowsToDisplay
    .map((fb, idx) => {
      const bad = isDissatisfiedFeedback(fb);
      const badgeClass = fb.npsScore >= 9 ? 'badge-emerald' : fb.npsScore >= 7 ? 'badge-amber' : 'badge-rose';
      return `<tr>
        <td style="text-align:center;font-weight:700;width:24px;">${idx + 1}</td>
        <td style="width:125px;">
          <div style="font-weight:800;">${escapeHtml(fb.customerName || 'مشتری')}</div>
          <div class="mono" style="font-size:8.5px;color:#475569;">${escapeHtml(fb.customerPhone || '-')}</div>
          ${fb.permitNumber ? `<div style="font-size:8.5px;color:#334155;">حواله: ${escapeHtml(fb.permitNumber)}</div>` : ''}
        </td>
        <td style="text-align:center;width:78px;">
          <span class="badge ${badgeClass}">NPS ${fb.npsScore}/10</span>
          <div style="font-size:8.5px;margin-top:2px;font-weight:700;">CSAT ${fb.csatAvg}/5</div>
          ${fb.diagnosis?.compositeCxIndex !== undefined ? `<div style="font-size:8px;color:#4338ca;font-weight:700;">CX ${fb.diagnosis.compositeCxIndex}</div>` : ''}
        </td>
        <td style="width:165px;">
          <div style="font-weight:700;color:${bad ? '#9f1239' : '#0f172a'};">${escapeHtml(fb.diagnosis?.primaryReason || (bad ? 'نارضایتی نیازمند بررسی' : 'رضایت مطلوب'))}</div>
          ${fb.diagnosis?.severityLabel ? `<div style="font-size:8.5px;color:#64748b;">وضعیت: ${escapeHtml(fb.diagnosis.severityLabel)}</div>` : ''}
        </td>
        <td>
          <div>${fb.comment?.trim() ? escapeHtml(fb.comment) : '<span style="color:#94a3b8;">بدون شرح متنی</span>'}</div>
          <div style="font-size:8px;color:#64748b;margin-top:2px;">تاریخ: ${escapeHtml(formatFaDate(fb.createdAt))}</div>
        </td>
      </tr>`;
    })
    .join('');

  const productDemandRows = !isDissatOnly && (data.productDemand || []).length > 0
    ? `<div class="section">
        <div class="section-title indigo">تقاضای ثبت‌شده مشتریان برای سایر محصولات (فرصت فروش متقابل)</div>
        <table>
          <thead><tr><th>محصول مورد علاقه</th><th style="text-align:center;width:110px;">تعداد متقاضی</th></tr></thead>
          <tbody>
            ${(data.productDemand || []).slice(0, 8).map(p => `<tr><td style="font-weight:700;">${escapeHtml(p.product)}</td><td style="text-align:center;font-weight:800;">${formatFaNumber(p.count)} مشتری</td></tr>`).join('')}
          </tbody>
        </table>
      </div>`
    : '';

  const bodyHtml = `
    <div class="doc-header">
      <div>
        <div class="doc-eyebrow">${isDissatOnly ? 'گزارش تخصصی پایش و ریشه‌یابی نارضایتی مشتریان (Detractors Report)' : 'گزارش جامع تحلیلی نظرسنجی و صدای مشتری (VoC / NPS / CSAT)'}</div>
        <h1 class="doc-title">${isDissatOnly ? 'گزارش رسمی نارضایتی مشتریان و علل ریشه‌ای' : 'گزارش مدیریتی نظرسنجی، رضایت مشتریان و بازار'}</h1>
        <div class="doc-subtitle">${options.filtersLabel ? `فیلتر اعمال‌شده: ${escapeHtml(options.filtersLabel)}` : 'شامل کلیه نظرسنجی‌های ثبت‌شده در ربات مشتریان و قرعه‌کشی'}</div>
      </div>
      <div class="doc-meta-box">
        <div class="doc-meta-row"><span class="doc-meta-label">تاریخ گزارش:</span><span class="doc-meta-val">${escapeHtml(formatFaDate())}</span></div>
        <div class="doc-meta-row"><span class="doc-meta-label">کل نظرات ثبت‌شده:</span><span class="doc-meta-val">${formatFaNumber(data.summary.totalFeedbacks)} نظر</span></div>
        <div class="doc-meta-row"><span class="doc-meta-label">مشتریان ناراضی:</span><span class="doc-meta-val" style="color:#be123c;">${formatFaNumber(data.summary.detractors)} نفر (${data.summary.detractorPct}٪)</span></div>
        <div class="doc-meta-row"><span class="doc-meta-label">تیکت‌های دلجویی خودکار:</span><span class="doc-meta-val">${formatFaNumber(data.summary.autoRecoveryTickets)} مورد</span></div>
      </div>
    </div>

    ${isDissatOnly ? `
      <div class="kpi-grid">
        <div class="kpi-card accent-rose">
          <div class="kpi-label">موارد نارضایتی در این گزارش</div>
          <div class="kpi-val">${formatFaNumber(dissatisfiedList.length)} مورد</div>
          <div class="kpi-sub">NPS ≤ 6 یا CSAT پایین</div>
        </div>
        <div class="kpi-card accent-rose">
          <div class="kpi-label">سهم کل ناراضیان (Detractors)</div>
          <div class="kpi-val">${data.summary.detractorPct}٪</div>
          <div class="kpi-sub">${formatFaNumber(data.summary.detractors)} از ${formatFaNumber(data.summary.totalFeedbacks)} نظر</div>
        </div>
        <div class="kpi-card accent-amber">
          <div class="kpi-label">میانگین NPS / CSAT ناراضیان</div>
          <div class="kpi-val">${avgDissatNps} / ${avgDissatCsat}</div>
          <div class="kpi-sub">در مقایسه با میانگین کل ${data.summary.avgNps}</div>
        </div>
        <div class="kpi-card accent-indigo">
          <div class="kpi-label">تیکت‌های دلجویی ایجادشده</div>
          <div class="kpi-val">${formatFaNumber(data.summary.autoRecoveryTickets)} مورد</div>
          <div class="kpi-sub">پیگیری زیر ۲۴ ساعت</div>
        </div>
      </div>
    ` : `
      <div class="kpi-grid">
        <div class="kpi-card accent-emerald">
          <div class="kpi-label">شاخص خالص مروجان (NPS)</div>
          <div class="kpi-val">${data.summary.npsScore}</div>
          <div class="kpi-sub">مروجان: ${data.summary.promoterPct}٪ | ناراضیان: ${data.summary.detractorPct}٪</div>
        </div>
        <div class="kpi-card accent-indigo">
          <div class="kpi-label">میانگین رضایت (CSAT)</div>
          <div class="kpi-val">${data.summary.avgCsat} / ۵</div>
          <div class="kpi-sub">از مجموع ${formatFaNumber(data.summary.totalFeedbacks)} نظرسنجی</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">مشتریان و اعضای ربات</div>
          <div class="kpi-val">${formatFaNumber(data.summary.botMembers)} / ${formatFaNumber(data.summary.totalCustomers)}</div>
          <div class="kpi-sub">مشارکت قرعه‌کشی: ${formatFaNumber(data.summary.totalLotteryParticipants || 0)}</div>
        </div>
        <div class="kpi-card accent-rose">
          <div class="kpi-label">نارضایتی و تیکت دلجویی</div>
          <div class="kpi-val">${formatFaNumber(data.summary.detractors)} نفر</div>
          <div class="kpi-sub">${formatFaNumber(data.summary.autoRecoveryTickets)} تیکت پیگیری خودکار</div>
        </div>
      </div>
    `}

    ${driverRows ? `<div class="section">
      <div class="section-title danger">۱. رتبه‌بندی مهم‌ترین علل نارضایتی مشتریان (گلوگاه‌های اصلی)</div>
      <table>
        <thead>
          <tr>
            <th class="rose-head" style="text-align:center;">#</th>
            <th class="rose-head">علت ریشه‌ای و گلوگاه شناسایی‌شده</th>
            <th class="rose-head" style="text-align:center;">فراوانی</th>
            <th class="rose-head" style="text-align:center;">سهم</th>
          </tr>
        </thead>
        <tbody>${driverRows}</tbody>
      </table>
    </div>` : ''}

    <div class="section">
      <div class="section-title">${driverRows ? '۲.' : '۱.'} ارزیابی میانگین ابعاد پنج‌گانه کیفیت و خدمات</div>
      <table>
        <thead>
          <tr>
            <th>بعد ارزیابی</th>
            <th style="text-align:center;">میانگین امتیاز</th>
            <th style="text-align:center;">تعداد ارزیابی</th>
            <th>نمودار تحقق</th>
          </tr>
        </thead>
        <tbody>${dimRows || '<tr><td colspan="4" style="text-align:center;color:#64748b;">داده‌ای ثبت نشده است.</td></tr>'}</tbody>
      </table>
    </div>

    ${productDemandRows}

    <div class="section allow-break">
      <div class="section-title ${isDissatOnly ? 'danger' : 'indigo'}">${isDissatOnly ? 'فهرست تفصیلی مشتریان ناراضی و شرح شکایات/علل' : 'فهرست تفصیلی نظرسنجی‌های ثبت‌شده'} (${formatFaNumber(rowsToDisplay.length)} مورد)</div>
      <table>
        <thead>
          <tr>
            <th class="${isDissatOnly ? 'rose-head' : ''}" style="text-align:center;width:24px;">#</th>
            <th class="${isDissatOnly ? 'rose-head' : ''}">مشخصات مشتری و حواله</th>
            <th class="${isDissatOnly ? 'rose-head' : ''}" style="text-align:center;">امتیازها</th>
            <th class="${isDissatOnly ? 'rose-head' : ''}">علت ریشه‌ای تشخیص‌شده</th>
            <th class="${isDissatOnly ? 'rose-head' : ''}">متن نظر مشتری</th>
          </tr>
        </thead>
        <tbody>
          ${feedbackRows || `<tr><td colspan="5" style="text-align:center;padding:16px;color:#64748b;">${isDissatOnly ? 'خوشبختانه در بازه انتخابی هیچ مشتری ناراضی ثبت نشده است.' : 'نظرسنجی ثبت‌شده‌ای وجود ندارد.'}</td></tr>`}
        </tbody>
      </table>
    </div>

    <div class="doc-footer">
      <span>گزارش هوشمند باشگاه مشتریان و پایش رضایت • سامانه دلکام</span>
      <span>تاریخ چاپ: ${escapeHtml(formatFaDate())}</span>
    </div>
  `;

  return wrapStandaloneA4Html(
    isDissatOnly ? 'گزارش تخصصی نارضایتی مشتریان' : 'گزارش جامع نظرسنجی مشتریان',
    bodyHtml,
    'portrait'
  );
};

export const printCrmHtmlReport = async (
  html: string,
  fileName: string,
  orientation: PdfOrientationSetting = 'portrait'
): Promise<void> => {
  await exportReportHtmlSmart(html, fileName, orientation, { downloadPdf: false });
};

export const exportCrmPdfReport = async (
  html: string,
  fileName: string,
  orientation: PdfOrientationSetting = 'portrait'
): Promise<void> => {
  await exportReportHtmlSmart(html, fileName, orientation, { downloadPdf: true });
};
