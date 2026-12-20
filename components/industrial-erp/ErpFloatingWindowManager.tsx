import React, { useEffect, useRef } from 'react';
import { FileText, Maximize2, Minimize2, Minus, X } from 'lucide-react';
import { User } from '../../types';
import { IndustrialErpState } from './types';
import {
  ErpDocumentInspectorWindow,
  ErpDocumentWindowType,
  ErpOpenDocumentRequest
} from './ErpDocumentInspectorWindow';

export interface ErpFloatingWindowItem {
  windowId: string;
  docType: ErpDocumentWindowType;
  docId: string;
  title: string;
  docNumber: string;
  initialMode: 'view' | 'edit';
  windowState: 'normal' | 'minimized' | 'maximized';
  zIndex: number;
  x: number;
  y: number;
}

interface ErpFloatingWindowManagerProps {
  windows: ErpFloatingWindowItem[];
  onFocusWindow: (windowId: string) => void;
  onMinimizeWindow: (windowId: string) => void;
  onToggleMaximizeWindow: (windowId: string) => void;
  onRestoreWindow: (windowId: string) => void;
  onMoveWindow: (windowId: string, x: number, y: number) => void;
  onCloseWindow: (windowId: string) => void;
  erpState: IndustrialErpState;
  currentUser: User;
  canEditSyncedDocuments: boolean;
  canViewFinancialAmounts: boolean;
  persistErpState: (nextState: IndustrialErpState, successToast?: string) => Promise<void>;
  showToast: (type: 'success' | 'error', text: string) => void;
}

export const buildWindowId = (req: ErpOpenDocumentRequest) => `${req.docType}:${req.docId}`;

export const ErpFloatingWindowManager: React.FC<ErpFloatingWindowManagerProps> = ({
  windows,
  onFocusWindow,
  onMinimizeWindow,
  onToggleMaximizeWindow,
  onRestoreWindow,
  onMoveWindow,
  onCloseWindow,
  erpState,
  currentUser,
  canEditSyncedDocuments,
  canViewFinancialAmounts,
  persistErpState,
  showToast
}) => {
  const dragRef = useRef<{
    windowId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!dragRef.current) return;
      const { windowId, startClientX, startClientY, origX, origY } = dragRef.current;
      const maxX = Math.max(0, window.innerWidth - 360);
      const maxY = Math.max(0, window.innerHeight - 120);
      const nextX = Math.max(12, Math.min(maxX, origX + (e.clientX - startClientX)));
      const nextY = Math.max(12, Math.min(maxY, origY + (e.clientY - startClientY)));
      onMoveWindow(windowId, nextX, nextY);
    };
    const handleMouseUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [onMoveWindow]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const visible = windows.filter(w => w.windowState !== 'minimized');
      if (visible.length === 0) return;
      const top = visible.reduce((a, b) => (a.zIndex >= b.zIndex ? a : b));
      onCloseWindow(top.windowId);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [windows, onCloseWindow]);

  if (windows.length === 0) return null;

  const visibleWindows = windows.filter(w => w.windowState !== 'minimized');
  const minimizedWindows = windows.filter(w => w.windowState === 'minimized');

  return (
    <>
      {visibleWindows.map(win => {
        const isMax = win.windowState === 'maximized';
        return (
          <div
            key={win.windowId}
            onMouseDown={() => onFocusWindow(win.windowId)}
            style={{
              zIndex: win.zIndex,
              ...(isMax
                ? {}
                : {
                    left: `${win.x}px`,
                    top: `${win.y}px`
                  })
            }}
            className={`fixed flex flex-col bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 shadow-2xl overflow-hidden transition-[width,height] duration-150 ${
              isMax
                ? 'inset-2 sm:inset-3 rounded-xl'
                : 'inset-0 sm:inset-auto sm:w-[min(920px,calc(100vw-32px))] sm:h-[min(680px,calc(100vh-80px))] sm:rounded-xl'
            }`}
          >
            {/* Window Title Bar (Draggable on Desktop Web, 44px Touch Header on Mobile/Android) */}
            <div
              onMouseDown={e => {
                if (isMax || window.innerWidth < 640) return;
                if ((e.target as HTMLElement).closest('button')) return;
                dragRef.current = {
                  windowId: win.windowId,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origX: win.x,
                  origY: win.y
                };
              }}
              onDoubleClick={() => {
                if (window.innerWidth >= 640) onToggleMaximizeWindow(win.windowId);
              }}
              className={`min-h-[44px] sm:min-h-[40px] px-3 bg-slate-900 text-white flex items-center justify-between gap-2 shrink-0 select-none ${
                !isMax ? 'sm:cursor-move' : ''
              }`}
              dir="rtl"
            >
              <div className="flex items-center gap-2 min-w-0">
                <FileText size={14} className="text-indigo-300 shrink-0" />
                <span className="text-xs font-black truncate">{win.title}</span>
                {win.docNumber && (
                  <span className="text-[11px] font-mono tabular-nums text-slate-300 shrink-0">
                    #{win.docNumber}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onMinimizeWindow(win.windowId)}
                  className="hidden sm:flex w-7 h-7 rounded-md hover:bg-slate-700 text-slate-300 hover:text-white items-center justify-center cursor-pointer"
                  title="کوچک کردن (Minimize)"
                >
                  <Minus size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => onToggleMaximizeWindow(win.windowId)}
                  className="hidden sm:flex w-7 h-7 rounded-md hover:bg-slate-700 text-slate-300 hover:text-white items-center justify-center cursor-pointer"
                  title={isMax ? 'بازگردانی اندازه (Restore)' : 'تمام‌صفحه (Maximize)'}
                >
                  {isMax ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                </button>
                <button
                  type="button"
                  onClick={() => onCloseWindow(win.windowId)}
                  className="min-w-[36px] min-h-[36px] sm:min-w-[28px] sm:min-h-[28px] sm:w-7 sm:h-7 rounded-md hover:bg-rose-600 text-slate-200 hover:text-white flex items-center justify-center cursor-pointer"
                  title="بستن پنجره (Esc)"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Window Body */}
            <div className="flex-1 min-h-0 overflow-hidden">
              <ErpDocumentInspectorWindow
                docType={win.docType}
                docId={win.docId}
                erpState={erpState}
                currentUser={currentUser}
                canEditSyncedDocuments={canEditSyncedDocuments}
                canViewFinancialAmounts={canViewFinancialAmounts}
                initialMode={win.initialMode}
                persistErpState={persistErpState}
                showToast={showToast}
                onClose={() => onCloseWindow(win.windowId)}
              />
            </div>
          </div>
        );
      })}

      {/* Bottom Minimized Dock Bar (Desktop & Tablet) */}
      {minimizedWindows.length > 0 && (
        <div
          dir="rtl"
          className="fixed bottom-3 right-3 left-3 sm:left-auto sm:max-w-[75vw] z-[95] flex items-center gap-1.5 overflow-x-auto bg-slate-900/95 backdrop-blur border border-slate-700 rounded-xl px-2 py-1.5 shadow-2xl"
        >
          <span className="text-[10px] font-bold text-slate-400 px-1.5 shrink-0">پنجره‌های کوچک‌شده:</span>
          {minimizedWindows.map(win => (
            <div
              key={win.windowId}
              className="flex items-center gap-1 bg-slate-800 hover:bg-slate-700 text-white rounded-lg border border-slate-700 shrink-0 transition-colors"
            >
              <button
                type="button"
                onClick={() => onRestoreWindow(win.windowId)}
                className="px-2.5 py-1.5 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                title="باز کردن مجدد پنجره"
              >
                <FileText size={12} className="text-indigo-300" />
                <span className="max-w-[160px] truncate">{win.title}</span>
                {win.docNumber && <span className="font-mono text-slate-300">#{win.docNumber}</span>}
              </button>
              <button
                type="button"
                onClick={() => onCloseWindow(win.windowId)}
                className="pl-1.5 pr-1 py-1.5 text-slate-400 hover:text-rose-400 cursor-pointer"
                title="بستن"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
};
