import { apiCall } from './apiService';

const CHUNK_LOADERS: Record<string, () => Promise<unknown>> = {
  manage: () => import('../components/ManageOrders'),
  'manage-orders': () => import('../components/ManageOrders'),
  create: () => import('../components/CreateOrder'),
  sales: () => import('../components/SalesCRMModule'),
  sayan: () => import('../components/SayanReports'),
  'sayan-operations': () => import('../components/SayanRegistrationsModule'),
  'industrial-erp': () => import('../components/IndustrialAccountingErpModule'),
  warehouse: () => import('../components/WarehouseModule'),
  trade: () => import('../components/TradeModule'),
  balances: () => import('../components/CustomerBalanceModule'),
  products: () => import('../components/ProductsModule'),
  tickets: () => import('../components/Tickets'),
  purchase: () => import('../components/PurchaseModule'),
  security: () => import('../components/SecurityModule'),
  meetings: () => import('../components/MeetingModule'),
  secretariat: () => import('../components/SecretariatModule'),
  knowledge: () => import('../components/KnowledgeBaseModule'),
  ccti: () => import('../components/CctiConverter'),
  users: () => import('../components/ManageUsers'),
  settings: () => import('../components/Settings'),
  performance: () => import('../components/InvisiblePerformanceCenter')
};

const ROUTE_DATA_WARMERS: Record<string, () => void> = {
  sales: () => { void apiCall('/sales-contacts', { method: 'GET', cache: true, retries: 0 }).catch(() => {}); },
  products: () => { void apiCall('/products', { method: 'GET', cache: true, retries: 0 }).catch(() => {}); },
  warehouse: () => { void apiCall('/warehouse/items', { method: 'GET', cache: true, retries: 0 }).catch(() => {}); },
  users: () => { void apiCall('/users', { method: 'GET', cache: true, retries: 0 }).catch(() => {}); },
  settings: () => { void apiCall('/settings', { method: 'GET', cache: true, retries: 0 }).catch(() => {}); }
};

const prefetchedChunks = new Set<string>();
const warmedDataAt = new Map<string, number>();

export function prefetchRouteChunk(routeId: string): boolean {
  const key = String(routeId || '').trim();
  if (!key || prefetchedChunks.has(key)) return false;
  const loader = CHUNK_LOADERS[key];
  if (!loader) return false;
  prefetchedChunks.add(key);
  void loader().catch(() => { prefetchedChunks.delete(key); });
  return true;
}

export function prefetchRouteData(routeId: string): void {
  const key = String(routeId || '').trim();
  const warmer = ROUTE_DATA_WARMERS[key];
  if (!warmer) return;
  const now = Date.now();
  if (now - (warmedDataAt.get(key) || 0) < 30_000) return;
  warmedDataAt.set(key, now);
  warmer();
}

export function prefetchRoute(routeId: string): void {
  prefetchRouteChunk(routeId);
  prefetchRouteData(routeId);
}

export function scheduleIdlePrefetch(routeIds: string[] = ['manage', 'sales', 'sayan', 'industrial-erp', 'warehouse', 'performance']): void {
  if (typeof window === 'undefined') return;
  const runNext = (index: number) => {
    if (index >= routeIds.length) return;
    const task = () => { prefetchRouteChunk(routeIds[index]); window.setTimeout(() => runNext(index + 1), 650); };
    if (typeof (window as any).requestIdleCallback === 'function') (window as any).requestIdleCallback(task, { timeout: 4000 });
    else window.setTimeout(task, 1200);
  };
  window.setTimeout(() => runNext(0), 2000);
}

export function getPrefetchStats() {
  return { prefetchedCount: prefetchedChunks.size, prefetchedRoutes: Array.from(prefetchedChunks), dataWarmedCount: warmedDataAt.size };
}
