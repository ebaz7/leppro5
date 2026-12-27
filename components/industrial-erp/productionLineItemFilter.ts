// Pure mapping & filtering utility aligning each Sayan/Delkam production line
// strictly with its real Sayan commodity group prefix (verified against live LepanBaft IND_TBL_032/033).
import type { ErpItem, ErpProductionLine } from './types';
import { normalizeFaSearch } from './erpCodeUtils';

export interface SayanLineGroupRule {
  key: string;
  prefixes: string[];
  shortLabel: string;
  label: string;
  isGenericFallback: boolean;
}

/**
 * Verified live LepanBaft Sayan production line -> commodity group prefix4 mapping:
 * - 11 (خط تولید POY / SY-POY)            -> 0102
 * - 12 (خط تولید پلی استر DTY / SY-DTY)   -> 0103
 * - 13 (خط تولید شوایتر / SY-SCH)         -> 0405
 * - 14 (خط تولید اسپاندکس کاور / SY-SPX)  -> 0401
 * - 15 (خط تولید ساپورت / SY-SUP)         -> 0403
 * - 16 (خط تولید کش / SY-KSH)             -> 0402
 * - 17 (خط تولید POY مصرف)                -> 0102
 * - 18 (خط تولید پلی استر مصرفی)          -> 0103
 */
export const SAYAN_PRODUCTION_GROUP_LABELS: Record<string, string> = {
  '0102': 'POY',
  '0103': 'DTY / پلی‌استر',
  '0401': 'اسپاندکس (کاور)',
  '0402': 'کش',
  '0403': 'اسپاندکس جوشی (ساپورت)',
  '0405': 'پلی‌استر شوایتر'
};

export const ALL_SAYAN_PRODUCTION_PREFIXES = ['0102', '0103', '0401', '0402', '0403', '0405'];

const SPECIFIC_LINE_RULES: Array<{
  key: string;
  prefixes: string[];
  shortLabel: string;
  label: string;
  exactCodes: string[];
  exactIds: string[];
  exactRefPrefixes: string[];
  namePattern: RegExp;
}> = [
  // Support (0403) MUST precede Spandex Cover (0401) because its Persian name contains "اسپاندکس"
  {
    key: 'SUPPORT',
    prefixes: ['0403'],
    shortLabel: 'گروه 0403 (ساپورت)',
    label: 'گروه 0403 — اسپاندکس جوشی (ساپورت)',
    exactCodes: ['SY-SUP', '15'],
    exactIds: ['pl_sayan_sup'],
    exactRefPrefixes: ['SUP'],
    namePattern: /(ساپورت|جوشي|جوشی|support|\b0403\b)/i
  },
  {
    key: 'SPANDEX',
    prefixes: ['0401'],
    shortLabel: 'گروه 0401 (اسپاندکس کاور)',
    label: 'گروه 0401 — اسپاندکس (کاور)',
    exactCodes: ['SY-SPX', '14'],
    exactIds: ['pl_sayan_spx'],
    exactRefPrefixes: ['SPX'],
    namePattern: /(اسپاندکس|اسپندکس|کاور|spandex|cover|\b0401\b)/i
  },
  {
    key: 'ELASTIC',
    prefixes: ['0402'],
    shortLabel: 'گروه 0402 (کش)',
    label: 'گروه 0402 — کش',
    exactCodes: ['SY-KSH', '16'],
    exactIds: ['pl_sayan_ksh'],
    exactRefPrefixes: ['KSH'],
    namePattern: /(^|[\s()\-_])(کش|قيطان|قیطان|elastic)([\s()\-_]|$)|\b0402\b/i
  },
  {
    key: 'SCHWEITER',
    prefixes: ['0405'],
    shortLabel: 'گروه 0405 (شوایتر)',
    label: 'گروه 0405 — پلی‌استر شوایتر',
    exactCodes: ['SY-SCH', '13'],
    exactIds: ['pl_sayan_sch'],
    exactRefPrefixes: ['SCH'],
    namePattern: /(شوايتر|شوایتر|شوایت|schweiter|\b0405\b)/i
  },
  {
    key: 'DTY',
    prefixes: ['0103'],
    shortLabel: 'گروه 0103 (DTY / پلی‌استر)',
    label: 'گروه 0103 — DTY / پلی‌استر',
    exactCodes: ['SY-DTY', '12', '18'],
    exactIds: ['pl_sayan_dty'],
    exactRefPrefixes: ['DTY'],
    namePattern: /(\bdty\b|پلی\s*استر|تکسچر|textur|\b0103\b)/i
  },
  {
    key: 'POY',
    prefixes: ['0102'],
    shortLabel: 'گروه 0102 (POY)',
    label: 'گروه 0102 — POY',
    exactCodes: ['SY-POY', '11', '17'],
    exactIds: ['pl_sayan_poy'],
    exactRefPrefixes: ['POY'],
    namePattern: /(\bpoy\b|پی\s*او\s*وای|\b0102\b)/i
  }
];

export const GENERIC_PRODUCTION_LINE_RULE: SayanLineGroupRule = {
  key: 'ALL_PRODUCTION',
  prefixes: ALL_SAYAN_PRODUCTION_PREFIXES,
  shortLabel: '۶ گروه تولیدی سایان',
  label: 'همه گروه‌های تولیدی سایان (0102, 0103, 0401, 0402, 0403, 0405)',
  isGenericFallback: true
};

/**
 * Extracts normalized 4-digit Sayan commodity group prefix from item code or groupCode.
 * Preserves leading zeros (e.g. "0401001..." -> "0401", "0810021..." -> "0810").
 */
export function getItemSayanGroupPrefix4(
  item: Pick<ErpItem, 'code' | 'groupCode'> | null | undefined
): string {
  if (!item) return '';
  const codeNorm = normalizeFaSearch(item.code || '').replace(/\s+/g, '');
  if (/^\d{4,}/.test(codeNorm)) {
    return codeNorm.slice(0, 4);
  }
  const groupNorm = normalizeFaSearch(item.groupCode || '').replace(/\s+/g, '');
  if (/^\d{4,}/.test(groupNorm)) {
    return groupNorm.slice(0, 4);
  }
  return '';
}

/**
 * Resolves the exact Sayan commodity group rule for a production line.
 */
export function resolveLineItemGroupRule(
  line: Partial<ErpProductionLine> | null | undefined
): SayanLineGroupRule {
  if (!line) return GENERIC_PRODUCTION_LINE_RULE;

  const idNorm = String(line.id || '').trim().toLowerCase();
  const codeUpper = normalizeFaSearch(line.code || '').toUpperCase().replace(/\s+/g, '');
  const refUpper = normalizeFaSearch(line.referencePrefix || '').toUpperCase().replace(/\s+/g, '');
  const nameNorm = normalizeFaSearch(`${line.name || ''} ${line.machineType || ''}`);

  // 1) Exact identifier match (most reliable)
  for (const rule of SPECIFIC_LINE_RULES) {
    if (
      rule.exactIds.includes(idNorm) ||
      rule.exactCodes.includes(codeUpper) ||
      (refUpper && rule.exactRefPrefixes.includes(refUpper))
    ) {
      return {
        key: rule.key,
        prefixes: rule.prefixes,
        shortLabel: rule.shortLabel,
        label: rule.label,
        isGenericFallback: false
      };
    }
  }

  // 2) Normalized Persian/English line name match (Support before Spandex)
  for (const rule of SPECIFIC_LINE_RULES) {
    if (rule.namePattern.test(nameNorm)) {
      return {
        key: rule.key,
        prefixes: rule.prefixes,
        shortLabel: rule.shortLabel,
        label: rule.label,
        isGenericFallback: false
      };
    }
  }

  return GENERIC_PRODUCTION_LINE_RULE;
}

/**
 * Returns true if the item belongs to the given Sayan/Delkam production line's allowed group(s).
 * Strictly excludes non-production prefixes (08xx stationery/admin, 07xx assets, 06xx civil,
 * 03xx spare parts, 02xx packaging, 05xx waste, 0105 subcontracted Lycra, etc.).
 */
export function isItemAllowedForProductionLine(
  item: ErpItem | null | undefined,
  line: Partial<ErpProductionLine> | null | undefined,
  options?: { allowAllProductionGroups?: boolean }
): boolean {
  if (!item || item.isActive === false) return false;

  const prefix4 = getItemSayanGroupPrefix4(item);
  const rule = options?.allowAllProductionGroups
    ? GENERIC_PRODUCTION_LINE_RULE
    : resolveLineItemGroupRule(line);

  // If item has a 4-digit Sayan group prefix (or came from Sayan), enforce strict prefix allowlist
  if (prefix4) {
    return rule.prefixes.includes(prefix4);
  }

  // Non-Sayan manual items without numeric 4-digit code:
  // allow only finished yarn items when showing all production groups / generic line
  if (item.sayanOrigin) return false;
  return rule.isGenericFallback && item.category === 'FINISHED_YARN';
}

/**
 * Filters active items strictly to the selected production line's Sayan commodity group.
 */
export function filterItemsForProductionLine(
  items: ErpItem[] = [],
  line: Partial<ErpProductionLine> | null | undefined,
  options?: { allowAllProductionGroups?: boolean }
): ErpItem[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const rule = options?.allowAllProductionGroups
    ? GENERIC_PRODUCTION_LINE_RULE
    : resolveLineItemGroupRule(line);
  const prefixSet = new Set(rule.prefixes);

  const out: ErpItem[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it || it.isActive === false) continue;
    const prefix4 = getItemSayanGroupPrefix4(it);
    if (prefix4) {
      if (prefixSet.has(prefix4)) {
        out.push(it);
      }
      continue;
    }
    if (!it.sayanOrigin && rule.isGenericFallback && it.category === 'FINISHED_YARN') {
      out.push(it);
    }
  }
  return out;
}
