import React, { useState, useEffect, useMemo, useRef, useDeferredValue } from 'react';
import { Search, ChevronDown, Check, X, Package, Hash } from 'lucide-react';
import type { ErpItem } from './types';
import { normalizeFaSearch, tokenizeFaSearch } from './erpCodeUtils';

const GUID_NAME_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const MAX_VISIBLE_OPTIONS_DESKTOP = 100;
const MAX_VISIBLE_OPTIONS_MOBILE = 40;

// Shared WeakMap caches across all mounted SearchableItemPicker instances:
// 1) O(1) lookup by ID when closed (zero normalization cost on mount!)
// 2) Lazy search index built ONCE per items array reference and ONLY when a picker is opened
const PICKER_ITEM_BY_ID_CACHE = new WeakMap<ErpItem[], Map<string, ErpItem>>();
const PICKER_INDEXED_CACHE = new WeakMap<ErpItem[], Array<{ item: ErpItem; haystack: string }>>();
const PICKER_CLEAN_LIST_CACHE = new WeakMap<ErpItem[], ErpItem[]>();

const getItemByIdMap = (items: ErpItem[]): Map<string, ErpItem> => {
  const cached = PICKER_ITEM_BY_ID_CACHE.get(items);
  if (cached) return cached;
  const map = new Map<string, ErpItem>();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it?.id) map.set(it.id, it);
  }
  PICKER_ITEM_BY_ID_CACHE.set(items, map);
  return map;
};

const getCleanItemsOnly = (items: ErpItem[]): ErpItem[] => {
  const cached = PICKER_CLEAN_LIST_CACHE.get(items);
  if (cached) return cached;
  const out: ErpItem[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it || !it.id) continue;
    const nameStr = String(it.name || '').trim();
    const codeStr = String(it.code || '').trim();
    if (!nameStr && !codeStr) continue;
    if (GUID_NAME_REGEX.test(nameStr)) continue;
    out.push(it);
  }
  PICKER_CLEAN_LIST_CACHE.set(items, out);
  return out;
};

const getCleanIndexedItems = (items: ErpItem[]): Array<{ item: ErpItem; haystack: string }> => {
  const cached = PICKER_INDEXED_CACHE.get(items);
  if (cached) return cached;
  const clean = getCleanItemsOnly(items);
  const out: Array<{ item: ErpItem; haystack: string }> = new Array(clean.length);
  for (let i = 0; i < clean.length; i++) {
    const it = clean[i];
    out[i] = {
      item: it,
      haystack: normalizeFaSearch(
        `${it.code || ''} ${it.name || ''} ${it.groupName || ''} ${it.referenceCode || ''} ${it.barcode || ''} ${it.yarnCount || ''} ${it.colorName || ''} ${it.grade || ''}`
      )
    };
  }
  PICKER_INDEXED_CACHE.set(items, out);
  return out;
};

export interface SearchableItemPickerProps {
  items: ErpItem[];
  value: string;
  onChange: (itemId: string) => void;
  placeholder?: string;
  includeAllOption?: boolean;
  allOptionLabel?: string;
  warehouseId?: string;
  showStockBadge?: boolean;
  disabled?: boolean;
  className?: string;
  getItemExtraLabel?: (item: ErpItem) => string | undefined;
}

export const SearchableItemPicker: React.FC<SearchableItemPickerProps> = ({
  items = [],
  value,
  onChange,
  placeholder = 'انتخاب کالا...',
  includeAllOption = false,
  allOptionLabel = 'همه کالاها',
  warehouseId,
  showStockBadge = true,
  disabled = false,
  className = '',
  getItemExtraLabel
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [highlightedIdx, setHighlightedIdx] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const desktopInputRef = useRef<HTMLInputElement>(null);
  const mobileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!search) {
      setDebouncedSearch('');
      return;
    }
    const id = window.setTimeout(() => setDebouncedSearch(search), 150);
    return () => window.clearTimeout(id);
  }, [search]);

  const deferredSearch = useDeferredValue(debouncedSearch);

  const selectedItem = useMemo(() => {
    if (!value || value === 'ALL' || !items || items.length === 0) return null;
    return getItemByIdMap(items).get(value) || null;
  }, [items, value]);

  const getScopedStock = (it: ErpItem): number => {
    if (warehouseId && warehouseId !== 'ALL') {
      const byWh = it.stockByWarehouse;
      if (byWh && Object.prototype.hasOwnProperty.call(byWh, warehouseId)) {
        return Number(byWh[warehouseId] || 0);
      }
      return it.warehouseId === warehouseId ? Number(it.stockQty || 0) : 0;
    }
    return Number(it.stockQty || 0);
  };

  const filteredItems = useMemo(() => {
    if (!isOpen || !items || items.length === 0) return [];
    const tokens = tokenizeFaSearch(deferredSearch);
    if (tokens.length === 0) return getCleanItemsOnly(items);
    const indexed = getCleanIndexedItems(items);
    const out: ErpItem[] = [];
    for (let j = 0; j < indexed.length; j++) {
      const entry = indexed[j];
      let ok = true;
      for (let i = 0; i < tokens.length; i++) {
        if (!entry.haystack.includes(tokens[i])) {
          ok = false;
          break;
        }
      }
      if (ok) out.push(entry.item);
    }
    return out;
  }, [items, deferredSearch, isOpen]);

  const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 768;
  const visibleItems = useMemo(
    () => filteredItems.slice(0, isMobileViewport ? MAX_VISIBLE_OPTIONS_MOBILE : MAX_VISIBLE_OPTIONS_DESKTOP),
    [filteredItems, isMobileViewport]
  );

  useEffect(() => {
    setHighlightedIdx(0);
  }, [debouncedSearch, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => {
      const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 768;
      if (isDesktop) {
        desktopInputRef.current?.focus();
      } else {
        mobileInputRef.current?.focus();
      }
    }, 30);
    return () => clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onDocClick = (ev: MouseEvent) => {
      const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 768;
      if (!isDesktop) return;
      if (containerRef.current && !containerRef.current.contains(ev.target as Node)) {
        setIsOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen]);

  const handleSelect = (itemId: string) => {
    onChange(itemId);
    setIsOpen(false);
    setSearch('');
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const totalCount = (includeAllOption ? 1 : 0) + visibleItems.length;
    if (totalCount === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIdx(prev => (prev + 1) % totalCount);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIdx(prev => (prev - 1 + totalCount) % totalCount);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (includeAllOption && highlightedIdx === 0) {
        handleSelect('ALL');
        return;
      }
      const itemIdx = includeAllOption ? highlightedIdx - 1 : highlightedIdx;
      const target = visibleItems[itemIdx];
      if (target) handleSelect(target.id);
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    }
  };

  const renderTriggerText = () => {
    if (includeAllOption && (!value || value === 'ALL')) {
      return <span className="truncate font-bold text-slate-700 dark:text-slate-200">{allOptionLabel}</span>;
    }
    if (!selectedItem) {
      return <span className="truncate text-slate-400 font-bold">{placeholder}</span>;
    }
    return (
      <span className="truncate flex items-center gap-1.5 min-w-0">
        {selectedItem.code && (
          <span className="font-mono text-[11px] font-black text-teal-700 dark:text-teal-300 shrink-0">
            {selectedItem.code}
          </span>
        )}
        <span className="truncate font-bold text-slate-800 dark:text-slate-100">{selectedItem.name}</span>
      </span>
    );
  };

  const renderOptionRow = (it: ErpItem, rowIndex: number, isMobile: boolean) => {
    const isSelected = value === it.id;
    const isHighlighted = !isMobile && highlightedIdx === rowIndex;
    const refBadge = it.referenceCode || it.barcode;
    const stockVal = getScopedStock(it);
    const extraLabel = getItemExtraLabel?.(it);

    return (
      <button
        key={it.id}
        type="button"
        onClick={() => handleSelect(it.id)}
        className={`w-full text-right flex items-center justify-between gap-2 px-3 cursor-pointer [content-visibility:auto] [contain-intrinsic-size:52px] ${
          isMobile ? 'min-h-[48px] py-2.5' : 'min-h-[38px] py-2'
        } ${
          isSelected
            ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-200'
            : isHighlighted
            ? 'bg-slate-100 dark:bg-slate-800'
            : 'hover:bg-slate-50 dark:hover:bg-slate-800/70'
        }`}
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-mono text-[11px] font-black px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-teal-700 dark:text-teal-300">
              {it.code}
            </span>
            <span className="font-bold text-xs text-slate-900 dark:text-slate-100 truncate">{it.name}</span>
          </div>
          <div className="flex items-center gap-2 flex-wrap text-[10px] text-slate-500 dark:text-slate-400">
            {it.groupName && <span className="truncate max-w-[160px]">{it.groupName}</span>}
            {refBadge && (
              <span className="inline-flex items-center gap-0.5 font-mono font-bold text-orange-600 dark:text-orange-400">
                <Hash size={10} />
                {refBadge}
              </span>
            )}
            {extraLabel && <span className="font-mono text-indigo-600 dark:text-indigo-300">{extraLabel}</span>}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {showStockBadge && (
            <span
              className={`font-mono text-[10px] font-black px-2 py-0.5 rounded-md ${
                stockVal > 0
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
              }`}
              dir="ltr"
            >
              {stockVal.toLocaleString()} {it.unit || 'Kg'}
            </span>
          )}
          {isSelected && <Check size={14} className="text-teal-600 shrink-0" />}
        </div>
      </button>
    );
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setIsOpen(prev => !prev)}
        className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs flex items-center justify-between gap-2 text-right hover:border-teal-400 focus:outline-none focus:ring-2 focus:ring-teal-500 disabled:opacity-50 cursor-pointer"
      >
        <div className="min-w-0 flex-1 flex items-center gap-1.5">
          <Package size={14} className="text-teal-600 shrink-0" />
          {renderTriggerText()}
        </div>
        <ChevronDown
          size={14}
          className={`text-slate-400 shrink-0 transition-transform ${isOpen ? 'rotate-180 text-teal-600' : ''}`}
        />
      </button>

      {/* Desktop Anchored Popover (>= md) */}
      {isOpen && (
        <div className="hidden md:flex flex-col absolute right-0 left-0 sm:min-w-[340px] mt-1.5 z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden">
          <div className="p-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60">
            <div className="relative">
              <Search size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                ref={desktopInputRef}
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="جستجوی نام، کد کالا، کد ارجاع یا گروه..."
                className="w-full min-h-[34px] pr-8 pl-7 py-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold focus:outline-none focus:border-teal-500"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 custom-scrollbar">
            {includeAllOption && (
              <button
                type="button"
                onClick={() => handleSelect('ALL')}
                className={`w-full min-h-[38px] px-3 py-2 text-right text-xs font-black flex items-center justify-between cursor-pointer ${
                  !value || value === 'ALL'
                    ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300'
                    : highlightedIdx === 0
                    ? 'bg-slate-100 dark:bg-slate-800'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/70'
                }`}
              >
                <span>{allOptionLabel}</span>
                {(!value || value === 'ALL') && <Check size={14} className="text-teal-600" />}
              </button>
            )}
            {visibleItems.map((it, idx) => renderOptionRow(it, includeAllOption ? idx + 1 : idx, false))}
            {visibleItems.length === 0 && (
              <div className="p-6 text-center text-xs font-bold text-slate-400">
                کالایی با این مشخصات یافت نشد.
              </div>
            )}
          </div>

          {filteredItems.length > MAX_VISIBLE_OPTIONS && (
            <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-800/70 border-t border-slate-100 dark:border-slate-800 text-[10px] font-bold text-slate-500 text-center">
              نمایش {MAX_VISIBLE_OPTIONS.toLocaleString('fa-IR')} مورد اول از {filteredItems.length.toLocaleString('fa-IR')} کالا — برای یافتن سریع‌تر نام یا کد را تایپ کنید
            </div>
          )}
        </div>
      )}

      {/* Mobile Web & Android Bottom-Sheet Modal (< md) */}
      {isOpen && (
        <div
          className="md:hidden fixed inset-0 z-[130] bg-black/60 backdrop-blur-xs flex flex-col justify-end"
          dir="rtl"
          onClick={() => setIsOpen(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-t-3xl border-t border-slate-200 dark:border-slate-800 shadow-2xl max-h-[85vh] flex flex-col overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <span className="font-black text-sm text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <Package size={16} className="text-teal-600" />
                <span>{placeholder}</span>
              </span>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="min-w-[36px] min-h-[36px] rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 flex items-center justify-center cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 shrink-0">
              <div className="relative">
                <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  ref={mobileInputRef}
                  type="text"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="جستجوی نام، کد کالا، کد ارجاع یا گروه..."
                  className="w-full min-h-[44px] pr-9 pl-9 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold focus:outline-none focus:border-teal-500"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 pb-6">
              {includeAllOption && (
                <button
                  type="button"
                  onClick={() => handleSelect('ALL')}
                  className={`w-full min-h-[46px] px-4 py-2.5 text-right text-xs font-black flex items-center justify-between cursor-pointer ${
                    !value || value === 'ALL'
                      ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <span>{allOptionLabel}</span>
                  {(!value || value === 'ALL') && <Check size={16} className="text-teal-600" />}
                </button>
              )}
              {visibleItems.map((it, idx) => renderOptionRow(it, includeAllOption ? idx + 1 : idx, true))}
              {visibleItems.length === 0 && (
                <div className="p-8 text-center text-xs font-bold text-slate-400">
                  کالایی با این مشخصات یافت نشد.
                </div>
              )}
            </div>

            {filteredItems.length > MAX_VISIBLE_OPTIONS && (
              <div className="px-4 py-2 bg-slate-50 dark:bg-slate-800 border-t border-slate-100 dark:border-slate-800 text-[11px] font-bold text-slate-500 text-center shrink-0">
                نمایش {MAX_VISIBLE_OPTIONS.toLocaleString('fa-IR')} مورد اول — برای یافتن سریع‌تر جستجو کنید
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
