import { useCallback, useEffect, useRef, useState } from 'react';
import { apiCall } from '../services/apiService';

export interface ErpPaginationMeta {
  total: number;
  limit: number;
  offset: number;
  page: number;
  totalPages: number;
  hasMore: boolean;
}

export interface UseErpServerPaginationOptions {
  companyId: string | null | undefined;
  endpoint: string; // e.g. '/erp/v2/live/vouchers' or '/erp/v2/vouchers'
  pageSize?: number; // Enforced max 50
  debounceMs?: number; // Default 300ms
  extraParams?: Record<string, string | number | undefined | null>;
  enabled?: boolean;
}

/**
 * Reusable high-speed Server-Side Pagination + 300ms Debounced Search + Virtual-Window Slice Hook
 * for Enterprise ERP Accounting Tables (never downloads entire 10-year tables into browser RAM).
 */
export function useErpServerPagination<T = any>({
  companyId,
  endpoint,
  pageSize = 50,
  debounceMs = 300,
  extraParams,
  enabled = true,
}: UseErpServerPaginationOptions) {
  const safeLimit = Math.max(1, Math.min(50, pageSize));
  const [items, setItems] = useState<T[]>([]);
  const [page, setPage] = useState<number>(1);
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [pagination, setPagination] = useState<ErpPaginationMeta>({
    total: 0,
    limit: safeLimit,
    offset: 0,
    page: 1,
    totalPages: 1,
    hasMore: false,
  });

  const requestSeqRef = useRef<number>(0);

  // 300ms debounced search
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, debounceMs);
    return () => window.clearTimeout(timer);
  }, [searchInput, debounceMs]);

  const extraParamsKey = JSON.stringify(extraParams || {});

  const fetchPage = useCallback(
    async (targetPage = page) => {
      if (!enabled || !companyId) return;
      const reqId = ++requestSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams();
        qs.set('companyId', companyId);
        qs.set('page', String(targetPage));
        qs.set('limit', String(safeLimit));
        if (debouncedSearch) qs.set('search', debouncedSearch);
        const parsedExtra = extraParamsKey ? JSON.parse(extraParamsKey) : {};
        for (const [k, v] of Object.entries(parsedExtra)) {
          if (v !== undefined && v !== null && v !== '') {
            qs.set(k, String(v));
          }
        }
        const sep = endpoint.includes('?') ? '&' : '?';
        const data = await apiCall<any>(`${endpoint}${sep}${qs.toString()}`, 'GET');
        if (reqId !== requestSeqRef.current) return;
        if (data && Array.isArray(data.items)) {
          setItems(data.items);
          if (data.pagination) {
            setPagination(data.pagination);
          }
        } else {
          setItems([]);
        }
      } catch (err: any) {
        if (reqId !== requestSeqRef.current) return;
        setError(err?.message || 'خطا در دریافت لیست صفحه‌بندی‌شده از سرور');
      } finally {
        if (reqId === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [enabled, companyId, endpoint, page, safeLimit, debouncedSearch, extraParamsKey]
  );

  useEffect(() => {
    void fetchPage(page);
  }, [fetchPage, page]);

  // Lightweight Virtual Scrolling Window calculator (zero external library bloat)
  const getVirtualWindow = useCallback(
    (scrollTop: number, containerHeight: number, rowHeight = 44, overscan = 6) => {
      const totalRows = items.length;
      const startIndex = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
      const visibleCount = Math.ceil(containerHeight / rowHeight) + overscan * 2;
      const endIndex = Math.min(totalRows, startIndex + visibleCount);
      return {
        startIndex,
        endIndex,
        visibleItems: items.slice(startIndex, endIndex),
        topSpacerHeight: startIndex * rowHeight,
        bottomSpacerHeight: Math.max(0, (totalRows - endIndex) * rowHeight),
        totalHeight: totalRows * rowHeight,
      };
    },
    [items]
  );

  return {
    items,
    pagination,
    page,
    setPage,
    searchInput,
    setSearchInput,
    loading,
    error,
    refresh: () => fetchPage(page),
    getVirtualWindow,
  };
}
