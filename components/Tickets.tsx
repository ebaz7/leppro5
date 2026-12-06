import React, { useState, useEffect, useCallback, useRef } from 'react';
import { CustomerTicket } from '../types';
import {
  Send,
  Search,
  UserIcon,
  RefreshCw,
  ArrowRight,
  MessageSquare,
  AlertTriangle,
  CheckCircle2,
  Star,
  Phone,
  FileText
} from 'lucide-react';
import { apiCall } from '../services/apiService';

type TicketFilterMode = 'all' | 'open' | 'auto_recovery' | 'closed';

const RECOVERY_OUTCOMES = [
  'تماس تلفنی برقرار شد',
  'تخفیف / جبران خسارت',
  'جایگزینی محموله',
  'حل و رضایت جلب شد'
];

export const Tickets: React.FC = () => {
  const [tickets, setTickets] = useState<CustomerTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<TicketFilterMode>('all');
  const [selectedTicket, setSelectedTicket] = useState<CustomerTicket | null>(null);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [savingOutcome, setSavingOutcome] = useState(false);
  const [recoveryOutcomeInput, setRecoveryOutcomeInput] = useState('');
  const [recoveryNoteInput, setRecoveryNoteInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const pendingTicketIdRef = useRef<string | null>(null);

  const sortTicketsNewest = (list: CustomerTicket[]) =>
    [...list].sort((a, b) => {
      // Prioritize open URGENT auto-recovery tickets at the top, then newest update
      const aUrgent = a.status === 'OPEN' && (a.priority === 'URGENT' || a.source === 'survey_auto_recovery') ? 1 : 0;
      const bUrgent = b.status === 'OPEN' && (b.priority === 'URGENT' || b.source === 'survey_auto_recovery') ? 1 : 0;
      if (aUrgent !== bUrgent) return bUrgent - aUrgent;
      return Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0);
    });

  const applyTicketSelection = useCallback((list: CustomerTicket[], targetId: string | null) => {
    if (!targetId) return;
    const match = list.find(t => String(t.id) === String(targetId));
    if (match) {
      setSelectedTicket(match);
      setRecoveryOutcomeInput(match.recoveryOutcome || '');
      setRecoveryNoteInput(match.recoveryNote || '');
      pendingTicketIdRef.current = null;
      try { sessionStorage.removeItem('pending_ticket_deep_link'); } catch {}
    }
  }, []);

  const fetchTickets = useCallback(async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const d = await apiCall<CustomerTicket[]>('/tickets');
      const sorted = sortTicketsNewest(Array.isArray(d) ? d : []);
      setTickets(sorted);
      setErrorMsg(null);
      setSelectedTicket(prev => {
        if (pendingTicketIdRef.current) {
          const deepMatch = sorted.find(t => String(t.id) === String(pendingTicketIdRef.current));
          if (deepMatch) {
            pendingTicketIdRef.current = null;
            try { sessionStorage.removeItem('pending_ticket_deep_link'); } catch {}
            return deepMatch;
          }
        }
        if (!prev) return null;
        return sorted.find(t => t.id === prev.id) || prev;
      });
    } catch {
      setErrorMsg('خطا در دریافت تیکت‌ها از سرور.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (selectedTicket) {
      setRecoveryOutcomeInput(selectedTicket.recoveryOutcome || '');
      setRecoveryNoteInput(selectedTicket.recoveryNote || '');
    }
  }, [selectedTicket?.id, selectedTicket?.recoveryOutcome, selectedTicket?.recoveryNote]);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('pending_ticket_deep_link');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.ticketId) pendingTicketIdRef.current = String(parsed.ticketId);
      }
    } catch {}

    fetchTickets();

    const interval = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        fetchTickets(true);
      }
    }, 15000);

    const handleTicketUpdated = () => {
      fetchTickets(true);
    };

    const handleRealtimeNotif = (e: any) => {
      const d = e?.detail || {};
      if (
        String(d.type || '').includes('ticket') ||
        String(d.url || '').includes('ticket') ||
        String(d.title || '').includes('تیکت')
      ) {
        fetchTickets(true);
      }
    };

    const handleOpenTicketDeepLink = (e: any) => {
      const tid = e?.detail?.ticketId ? String(e.detail.ticketId) : null;
      if (!tid) return;
      pendingTicketIdRef.current = tid;
      setTickets(prev => {
        applyTicketSelection(prev, tid);
        return prev;
      });
      fetchTickets(true);
    };

    window.addEventListener('TICKET_UPDATED_REALTIME', handleTicketUpdated);
    window.addEventListener('REALTIME_NOTIFICATION_RECEIVED', handleRealtimeNotif);
    window.addEventListener('OPEN_TICKET_RECORD', handleOpenTicketDeepLink);

    return () => {
      clearInterval(interval);
      window.removeEventListener('TICKET_UPDATED_REALTIME', handleTicketUpdated);
      window.removeEventListener('REALTIME_NOTIFICATION_RECEIVED', handleRealtimeNotif);
      window.removeEventListener('OPEN_TICKET_RECORD', handleOpenTicketDeepLink);
    };
  }, [fetchTickets, applyTicketSelection]);

  const handleReply = async () => {
    if (!replyText.trim() || !selectedTicket || sending) return;
    setSending(true);
    setErrorMsg(null);
    try {
      const data = await apiCall<CustomerTicket>(`/tickets/${selectedTicket.id}/reply`, 'POST', {
        text: replyText,
        senderName: 'پشتیبانی فروش'
      });
      setSelectedTicket(data);
      setTickets(prev => sortTicketsNewest(prev.map(t => t.id === data.id ? data : t)));
      setReplyText('');
    } catch {
      setErrorMsg('خطا در ارسال پاسخ تیکت.');
    } finally {
      setSending(false);
    }
  };

  const handleStatus = async (id: string, status: 'OPEN' | 'CLOSED') => {
    try {
      const payload: Record<string, any> = { status };
      if (selectedTicket?.id === id && (recoveryOutcomeInput || recoveryNoteInput)) {
        payload.recoveryOutcome = recoveryOutcomeInput;
        payload.recoveryNote = recoveryNoteInput;
      }
      const data = await apiCall<CustomerTicket>(`/tickets/${id}/status`, 'PUT', payload);
      setTickets(prev => sortTicketsNewest(prev.map(t => t.id === data.id ? data : t)));
      if (selectedTicket?.id === data.id) setSelectedTicket(data);
    } catch {
      setErrorMsg('خطا در تغییر وضعیت تیکت.');
    }
  };

  const handleSaveRecoveryOutcome = async () => {
    if (!selectedTicket || savingOutcome) return;
    setSavingOutcome(true);
    setErrorMsg(null);
    try {
      const data = await apiCall<CustomerTicket>(`/tickets/${selectedTicket.id}/status`, 'PUT', {
        status: selectedTicket.status,
        recoveryOutcome: recoveryOutcomeInput,
        recoveryNote: recoveryNoteInput
      });
      setTickets(prev => sortTicketsNewest(prev.map(t => t.id === data.id ? data : t)));
      setSelectedTicket(data);
    } catch {
      setErrorMsg('خطا در ثبت نتیجه پیگیری بازیابی.');
    } finally {
      setSavingOutcome(false);
    }
  };

  const counts = {
    all: tickets.length,
    open: tickets.filter(t => t.status === 'OPEN').length,
    autoRecovery: tickets.filter(t => t.source === 'survey_auto_recovery' || t.priority === 'URGENT').length,
    closed: tickets.filter(t => t.status === 'CLOSED').length
  };

  const filtered = tickets.filter(t => {
    if (filterMode === 'open' && t.status !== 'OPEN') return false;
    if (filterMode === 'closed' && t.status !== 'CLOSED') return false;
    if (filterMode === 'auto_recovery' && t.source !== 'survey_auto_recovery' && t.priority !== 'URGENT') return false;

    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      String(t.id || '').toLowerCase().includes(q) ||
      String(t.customerName || '').toLowerCase().includes(q) ||
      String(t.customerMobile || '').toLowerCase().includes(q) ||
      String(t.permitNumber || '').toLowerCase().includes(q) ||
      String(t.chatId || '').toLowerCase().includes(q)
    );
  });

  const isRecoveryTicket = (t: CustomerTicket) =>
    t.source === 'survey_auto_recovery' || t.priority === 'URGENT';

  return (
    <div className="space-y-4">
      {/* Header & Filter Strip */}
      <div className="glass-panel p-4 rounded-xl border border-gray-200 dark:border-gray-800 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400">
              <MessageSquare size={20} />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black text-gray-800 dark:text-gray-100">
                مدیریت تیکت‌ها و بازیابی رضایت مشتریان
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                {counts.open} تیکت باز از {counts.all} تیکت &nbsp;|&nbsp; {counts.autoRecovery} مورد بازیابی فوری
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative flex-1 sm:w-64">
              <input
                type="text"
                placeholder="جستجوی کد، نام، موبایل، حواله..."
                className="w-full min-h-[42px] pl-8 pr-3 text-xs sm:text-sm border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-100 rounded-lg p-2 outline-none focus:border-blue-500"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
              <Search className="absolute left-2.5 top-3 text-gray-400" size={16} />
            </div>
            <button
              type="button"
              onClick={() => fetchTickets()}
              disabled={refreshing}
              className="min-h-[42px] min-w-[42px] p-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition cursor-pointer disabled:opacity-50 flex items-center justify-center"
              title="بروزرسانی تیکت‌ها"
            >
              <RefreshCw size={17} className={refreshing ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {/* Segmented Filter */}
        <div className="flex flex-wrap gap-1.5 pt-1">
          {(
            [
              { id: 'all', label: 'همه', count: counts.all },
              { id: 'open', label: 'باز', count: counts.open },
              { id: 'auto_recovery', label: 'بازیابی خودکار ناراضی‌ها', count: counts.autoRecovery },
              { id: 'closed', label: 'بسته', count: counts.closed }
            ] as const
          ).map(tab => {
            const active = filterMode === tab.id;
            const isRecovery = tab.id === 'auto_recovery';
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  active
                    ? isRecovery
                      ? 'bg-rose-600 border-rose-600 text-white'
                      : 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800'
                }`}
              >
                {isRecovery && <AlertTriangle size={13} />}
                <span>{tab.label}</span>
                <span className={`font-mono text-[11px] tabular-nums ${active ? 'opacity-90' : 'text-gray-400'}`}>
                  ({tab.count})
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {errorMsg && (
        <div className="px-4 py-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/50 text-red-700 dark:text-red-300 text-xs font-bold flex items-center justify-between">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="px-2">✕</button>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Ticket List */}
        <div className={`glass-panel p-2 rounded-xl border border-gray-200 dark:border-gray-800 h-[560px] md:h-[620px] overflow-y-auto space-y-2 ${selectedTicket ? 'hidden md:block' : 'block'}`}>
          {loading ? <div className="p-4 text-center text-sm text-gray-500">در حال بارگذاری...</div> : null}
          {!loading && filtered.length === 0 ? (
            <div className="p-6 text-center text-sm text-gray-400">تیکتی با این فیلتر یافت نشد.</div>
          ) : null}
          {filtered.map(t => {
            const urgent = isRecoveryTicket(t);
            const isSelected = selectedTicket?.id === t.id;
            return (
              <div
                key={t.id}
                onClick={(e) => {
                  const cur = e.currentTarget;
                  setTimeout(() => cur.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50);
                  setSelectedTicket(t);
                }}
                className={`p-3 rounded-lg cursor-pointer transition flex flex-col gap-1.5 border border-r-4 ${
                  isSelected
                    ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 border-r-blue-600'
                    : urgent && t.status === 'OPEN'
                    ? 'bg-rose-50/60 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900/60 border-r-rose-600 hover:bg-rose-50'
                    : 'bg-gray-50 dark:bg-gray-900/40 border-gray-200/70 dark:border-gray-800 text-gray-800 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800/50 border-r-gray-300 dark:border-r-gray-700'
                }`}
              >
                <div className="flex justify-between items-center gap-1.5 text-xs">
                  <span className="font-mono font-bold text-gray-700 dark:text-gray-200 tabular-nums">
                    #{t.id}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {urgent && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300">
                        بازیابی فوری
                      </span>
                    )}
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      t.status === 'OPEN'
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'bg-gray-200 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
                    }`}>
                      {t.status === 'OPEN' ? 'باز' : 'بسته'}
                    </span>
                  </div>
                </div>
                <div className="text-xs font-bold text-gray-900 dark:text-gray-100 flex items-center justify-between gap-2">
                  <span className="truncate">{t.customerName || 'مشتری نامشخص'}</span>
                  {t.npsScore !== undefined && (
                    <span className="font-mono text-[10px] text-rose-600 dark:text-rose-400 tabular-nums shrink-0">
                      NPS: {t.npsScore}/10
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                  {t.messages[t.messages.length - 1]?.text}
                </div>
              </div>
            );
          })}
        </div>

        {/* Conversation & Recovery Detail */}
        <div className={`glass-panel rounded-xl border border-gray-200 dark:border-gray-800 md:col-span-2 flex-col h-[560px] md:h-[620px] overflow-hidden ${selectedTicket ? 'flex' : 'hidden md:flex'}`}>
          {selectedTicket ? (
            <>
              <div className="bg-gray-50 dark:bg-gray-900/70 p-3.5 sm:p-4 border-b border-gray-200 dark:border-gray-800 space-y-3">
                <div className="flex flex-wrap justify-between items-center gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedTicket(null)}
                      className="md:hidden min-h-[38px] min-w-[38px] p-1.5 rounded-lg bg-gray-200 dark:bg-gray-800 text-gray-700 dark:text-gray-200 flex items-center justify-center"
                      title="بازگشت به لیست"
                    >
                      <ArrowRight size={16} />
                    </button>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-bold text-gray-800 dark:text-gray-100 font-mono tabular-nums">
                          تیکت #{selectedTicket.id}
                        </h3>
                        {isRecoveryTicket(selectedTicket) && (
                          <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                            بازیابی خودکار نظرسنجی
                          </span>
                        )}
                        {selectedTicket.ticketRating && (
                          <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 flex items-center gap-1 font-mono tabular-nums">
                            <Star size={11} className="fill-current" />
                            <span>امتیاز مشتری: {selectedTicket.ticketRating}/5</span>
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-gray-500 dark:text-gray-400 flex flex-wrap items-center gap-2 mt-0.5">
                        <span>{selectedTicket.customerName}</span>
                        <span>• {selectedTicket.platform}</span>
                        {selectedTicket.customerMobile && (
                          <span className="font-mono flex items-center gap-1">
                            <Phone size={11} />
                            {selectedTicket.customerMobile}
                          </span>
                        )}
                        {selectedTicket.permitNumber && (
                          <span className="font-mono flex items-center gap-1 text-blue-600 dark:text-blue-400">
                            <FileText size={11} />
                            حواله #{selectedTicket.permitNumber}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    {selectedTicket.status === 'OPEN' ? (
                      <button
                        onClick={() => handleStatus(selectedTicket.id, 'CLOSED')}
                        className="min-h-[38px] px-3 py-1.5 bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 rounded-lg text-xs font-bold hover:bg-red-200 transition cursor-pointer"
                      >
                        بستن تیکت (ارسال نظرسنجی ۱ لمسی)
                      </button>
                    ) : (
                      <button
                        onClick={() => handleStatus(selectedTicket.id, 'OPEN')}
                        className="min-h-[38px] px-3 py-1.5 bg-green-100 dark:bg-green-950/60 text-green-700 dark:text-green-300 rounded-lg text-xs font-bold hover:bg-green-200 transition cursor-pointer"
                      >
                        باز کردن تیکت
                      </button>
                    )}
                  </div>
                </div>

                {/* Recovery Outcome Toolbar for Auto-Recovery / Urgent Tickets */}
                {(isRecoveryTicket(selectedTicket) || selectedTicket.recoveryOutcome) && (
                  <div className="bg-white dark:bg-gray-950 border border-rose-200 dark:border-rose-900/50 rounded-xl p-2.5 flex flex-col lg:flex-row items-stretch lg:items-center gap-2">
                    <div className="flex items-center gap-2 flex-1">
                      <select
                        value={recoveryOutcomeInput}
                        onChange={(e) => setRecoveryOutcomeInput(e.target.value)}
                        className="min-h-[38px] px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 text-xs font-bold text-gray-800 dark:text-gray-100 outline-none"
                      >
                        <option value="">نتیجه اقدام بازیابی...</option>
                        {RECOVERY_OUTCOMES.map(o => (
                          <option key={o} value={o}>{o}</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={recoveryNoteInput}
                        onChange={(e) => setRecoveryNoteInput(e.target.value)}
                        placeholder="شرح کوتاه پیگیری / توافق با مشتری..."
                        className="flex-1 min-h-[38px] px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 text-xs text-gray-800 dark:text-gray-100 outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleSaveRecoveryOutcome}
                      disabled={savingOutcome}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      <CheckCircle2 size={14} />
                      <span>{savingOutcome ? 'در حال ثبت...' : 'ثبت نتیجه بازیابی'}</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="flex-1 p-4 overflow-y-auto space-y-4">
                {selectedTicket.messages.map(m => (
                  <div key={m.id} className={`flex ${m.sender === 'admin' ? 'justify-start' : 'justify-end'}`}>
                    <div className={`max-w-[85%] md:max-w-[75%] p-3 rounded-xl border ${m.sender === 'admin' ? 'bg-blue-600 border-transparent rounded-tr-none text-white' : 'bg-gray-100 dark:bg-gray-800 border-gray-200/70 dark:border-white/10 rounded-tl-none text-gray-800 dark:text-gray-100'}`}>
                      <div className={`text-[10px] font-bold mb-1 ${m.sender === 'admin' ? 'text-blue-100' : 'text-gray-500 dark:text-gray-400'}`}>
                        {m.sender === 'admin' ? 'شما (پشتیبانی)' : 'مشتری / گزارش خودکار'}
                      </div>
                      <div className="text-sm whitespace-pre-wrap leading-relaxed space-y-1">{m.text}</div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="p-3 md:p-4 border-t border-gray-200 dark:border-gray-800 glass-panel flex gap-2">
                <textarea
                  value={replyText}
                  onChange={e => setReplyText(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleReply();
                    }
                  }}
                  placeholder={selectedTicket.chatId ? 'پاسخ مستقیماً به ربات مشتری ارسال می‌شود...' : 'ثبت یادداشت پیگیری (مشتری شناسه ربات ندارد)...'}
                  className="flex-1 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-100 rounded-lg p-2.5 text-sm max-h-32 min-h-12 focus:ring-2 ring-blue-100 dark:ring-blue-900 outline-none transition"
                />
                <button
                  onClick={handleReply}
                  className="min-w-[46px] px-4 bg-blue-600 text-white rounded-lg font-bold hover:bg-blue-700 flex items-center justify-center transition disabled:opacity-50 cursor-pointer"
                  disabled={!replyText.trim() || selectedTicket.status === 'CLOSED' || sending}
                >
                  <Send size={20} className="transform rotate-180" />
                </button>
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center flex-col text-gray-400">
              <UserIcon size={48} className="mb-4 opacity-50" />
              <p>یک تیکت را برای مشاهده انتخاب کنید</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
