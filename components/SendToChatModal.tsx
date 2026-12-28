import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, 
  Search, 
  Users, 
  User as UserIcon, 
  Send, 
  Paperclip, 
  CheckCircle, 
  Loader2, 
  MessageSquare, 
  Shield 
} from 'lucide-react';
import { generateUUID } from '../constants';
import { getUsers, getCurrentUser } from '../services/authService';
import { getGroups, sendMessage } from '../services/storageService';
import { getLocalData, LS_KEYS } from '../services/apiService';
import { ChatGroup, ChatMessage, User } from '../types';

interface SendToChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  attachment?: { fileName: string; url: string };
  attachmentPromise?: Promise<{ fileName: string; url: string } | null>;
  isGeneratingAttachment?: boolean;
  defaultMessage?: string;
  title?: string;
  onGoToChat?: (target: { type: 'private' | 'group' | 'task_group' | 'system', id: string }) => void;
}

export const SendToChatModal: React.FC<SendToChatModalProps> = ({
  isOpen,
  onClose,
  attachment: propAttachment,
  attachmentPromise,
  isGeneratingAttachment = false,
  defaultMessage = '',
  title = 'ارسال به گفتگوی سازمانی',
  onGoToChat
}) => {
  const [activeTab, setActiveTab] = useState<'all' | 'users' | 'groups'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [customMessage, setCustomMessage] = useState(defaultMessage);
  
  const [currentAttachment, setCurrentAttachment] = useState<{ fileName: string; url: string } | undefined>(propAttachment);
  const [isGenerating, setIsGenerating] = useState(isGeneratingAttachment);

  const currentUser = getCurrentUser();

  const [users, setUsers] = useState<User[]>(() => {
    try {
      const cached = getLocalData<User[]>(LS_KEYS.USERS, []);
      const curr = getCurrentUser();
      return Array.isArray(cached) ? cached.filter(u => u.username !== curr?.username) : [];
    } catch {
      return [];
    }
  });
  const filterAuthorizedGroups = (list: ChatGroup[], user: User | null): ChatGroup[] => {
    if (!Array.isArray(list) || !user?.username) return [];
    const uname = user.username.trim().toLowerCase();
    const isAdmin = String(user.role || '').toLowerCase() === 'admin';
    return list.filter(g => {
      if (!g || !g.id) return false;
      if (isAdmin) return true;
      const inMembers = Array.isArray(g.members) && g.members.some(m => String(m || '').trim().toLowerCase() === uname);
      const isCreator = String(g.createdBy || '').trim().toLowerCase() === uname;
      const inAdmins = Array.isArray((g as any).admins) && (g as any).admins.some((a: string) => String(a || '').trim().toLowerCase() === uname);
      return inMembers || isCreator || inAdmins;
    });
  };

  const [groups, setGroups] = useState<ChatGroup[]>(() => {
    try {
      const cached = getLocalData<ChatGroup[]>(LS_KEYS.GROUPS, []);
      return filterAuthorizedGroups(Array.isArray(cached) ? cached : [], getCurrentUser());
    } catch {
      return [];
    }
  });
  const [loading, setLoading] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [sentTargetIds, setSentTargetIds] = useState<Set<string>>(new Set());

  // Synchronize attachment props & promises
  useEffect(() => {
    if (!isOpen) return;

    setCurrentAttachment(propAttachment);
    setIsGenerating(isGeneratingAttachment && !propAttachment);

    if (attachmentPromise && !propAttachment) {
      attachmentPromise.then((att) => {
        if (att) {
          setCurrentAttachment(att);
        }
        setIsGenerating(false);
      }).catch(() => {
        setIsGenerating(false);
      });
    }

    const handleReady = (e: any) => {
      if (e?.detail?.attachment) {
        setCurrentAttachment(e.detail.attachment);
        setIsGenerating(false);
      }
    };
    const handleFailed = () => {
      setIsGenerating(false);
    };

    window.addEventListener('app_send_to_chat_attachment_ready', handleReady);
    window.addEventListener('app_send_to_chat_attachment_failed', handleFailed);

    return () => {
      window.removeEventListener('app_send_to_chat_attachment_ready', handleReady);
      window.removeEventListener('app_send_to_chat_attachment_failed', handleFailed);
    };
  }, [isOpen, propAttachment, attachmentPromise, isGeneratingAttachment]);

  useEffect(() => {
    if (!isOpen) return;
    
    const loadData = async () => {
      // Only show full loading spinner if we have zero cached contacts and groups
      if (users.length === 0 && groups.length === 0) {
        setLoading(true);
      }
      try {
        const [usersRes, groupsRes] = await Promise.allSettled([
          getUsers(),
          getGroups()
        ]);
        if (usersRes.status === 'fulfilled' && Array.isArray(usersRes.value)) {
          setUsers(usersRes.value.filter(u => u.username !== currentUser?.username));
        }
        if (groupsRes.status === 'fulfilled' && Array.isArray(groupsRes.value)) {
          setGroups(filterAuthorizedGroups(groupsRes.value, currentUser));
        }
      } catch (err) {
        console.error('Error loading contacts and groups:', err);
      } finally {
        setLoading(false);
      }
    };
    
    loadData();
    setCustomMessage(defaultMessage);
    setSentTargetIds(new Set());
    setSendingId(null);
  }, [isOpen, defaultMessage]);

  if (!isOpen) return null;

  const handleSend = async (target: { id: string; username?: string; isGroup: boolean }) => {
    if (!currentUser) return;
    
    const targetId = String(target.id || '').trim();
    const resolvedRecipient = target.isGroup ? '' : String(target.username || targetId).trim();
    if (target.isGroup && !targetId) {
      alert('شناسه گروه مقصد نامعتبر است.');
      return;
    }
    if (!target.isGroup && !resolvedRecipient) {
      alert('گیرنده پیام نامعتبر است.');
      return;
    }

    setSendingId(targetId);
    
    try {
      // If attachment is still generating in background, wait for it
      let finalAttachment = currentAttachment;
      if (!finalAttachment && attachmentPromise) {
        try {
          const res = await attachmentPromise;
          if (res) {
            finalAttachment = res;
            setCurrentAttachment(res);
          }
        } catch (attErr) {
          console.warn('Background attachment wait failed, sending text only:', attErr);
        }
      }

      const messageText = customMessage.trim() || (finalAttachment ? `فایل ارسالی: ${finalAttachment.fileName}` : 'سند ارسالی');
      
      const newMsg: ChatMessage = {
        id: generateUUID(),
        sender: currentUser.fullName,
        senderUsername: currentUser.username,
        role: currentUser.role || '',
        message: messageText,
        timestamp: Date.now(),
        recipient: target.isGroup ? undefined : resolvedRecipient,
        groupId: target.isGroup ? targetId : undefined,
        channelType: target.isGroup ? 'group' : 'private',
        attachment: finalAttachment ? { fileName: finalAttachment.fileName, url: finalAttachment.url } : undefined,
        readBy: [currentUser.username],
        isPending: false
      } as ChatMessage;

      const serverMessages = await sendMessage(newMsg);
      
      // Instantly update local cache and broadcast chat update event
      try {
        const msgsToSave = Array.isArray(serverMessages) && serverMessages.length > 0 ? serverMessages : (() => {
          const current = JSON.parse(localStorage.getItem('app_data_chat') || '[]');
          return [...current, newMsg];
        })();
        localStorage.setItem('app_data_chat', JSON.stringify(msgsToSave));
        window.dispatchEvent(new CustomEvent('chat_updated', { detail: { message: newMsg, allMessages: msgsToSave } }));
      } catch (e) {
        console.warn('Failed to update local chat cache:', e);
      }
      
      setSentTargetIds(prev => new Set(prev).add(targetId));
    } catch (err) {
      console.error('Failed to send message:', err);
      alert('خطا در ارسال پیام به گفتگو');
    } finally {
      setSendingId(null);
    }
  };

  const filteredUsers = users.filter(u => 
    u.fullName.toLowerCase().includes(searchQuery.toLowerCase()) || 
    u.username.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredGroups = groups.filter(g => 
    g.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const quickNotes = [
    'جهت استحضار و بررسی',
    'جهت اقدام مقتضی و پیگیری',
    'سند پیوست جهت تایید و امضاء'
  ];

  return createPortal(
    <div 
      className="fixed inset-0 z-[999999999] flex items-center justify-center p-2 sm:p-4 bg-slate-950/80 backdrop-blur-sm overflow-hidden select-text" 
      dir="rtl"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div 
        className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col h-[90vh] sm:h-[600px] max-h-[94vh] animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        
        {/* Header */}
        <div className="p-4 border-b border-gray-100 dark:border-zinc-800 flex justify-between items-center bg-gray-50 dark:bg-zinc-900/50">
          <div className="flex items-center gap-2">
            <MessageSquare className="text-blue-600 dark:text-blue-400" size={20} />
            <h3 className="font-bold text-gray-800 dark:text-gray-100">{title}</h3>
          </div>
          <button 
            onClick={onClose}
            className="p-1 hover:bg-gray-200 dark:hover:bg-zinc-800 rounded-full text-gray-500 hover:text-gray-700 transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Content Details */}
        <div className="p-4 bg-blue-50/50 dark:bg-blue-950/20 border-b border-gray-100 dark:border-zinc-800 space-y-3">
          {currentAttachment ? (
            <div className="flex items-center gap-2 text-xs text-blue-800 dark:text-blue-300 bg-blue-100/60 dark:bg-blue-900/40 p-2.5 rounded-xl border border-blue-200/60 transition-all">
              <Paperclip size={14} className="shrink-0 text-blue-600" />
              <span className="font-semibold text-right truncate flex-1">{currentAttachment.fileName}</span>
              <span className="text-[10px] bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 px-2 py-0.5 rounded-md font-bold shrink-0">
                سند آماده
              </span>
            </div>
          ) : isGenerating ? (
            <div className="flex items-center gap-2 text-xs text-amber-800 dark:text-amber-300 bg-amber-50/80 dark:bg-amber-950/30 p-2.5 rounded-xl border border-amber-200/60 transition-all">
              <Loader2 size={14} className="animate-spin shrink-0 text-amber-600" />
              <span className="text-right truncate flex-1 font-medium">در حال تولید و دریافت خروجی سند در پس‌زمینه...</span>
              <span className="text-[10px] bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 px-2 py-0.5 rounded-md font-bold shrink-0">
                پس‌زمینه
              </span>
            </div>
          ) : null}
          
          <div>
            <label className="text-[10px] font-bold text-gray-500 dark:text-gray-400 block mb-1">توضیح یا یادداشت پیام (اختیاری):</label>
            <textarea
              value={customMessage}
              onChange={(e) => setCustomMessage(e.target.value)}
              placeholder="یادداشتی همراه با این سند بنویسید..."
              className="w-full text-xs p-2.5 border border-gray-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-zinc-950 text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-1 focus:ring-blue-500 h-16 resize-none"
            />
            {/* Quick note suggestion chips */}
            <div className="flex flex-wrap gap-1.5 mt-1.5">
              {quickNotes.map((note, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setCustomMessage(note)}
                  className="text-[10px] bg-white dark:bg-zinc-800 hover:bg-blue-50 dark:hover:bg-blue-900/40 text-slate-600 dark:text-slate-300 hover:text-blue-600 border border-slate-200 dark:border-zinc-700 px-2 py-0.5 rounded-lg transition-colors cursor-pointer"
                >
                  {note}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Search & Tabs */}
        <div className="p-3 sm:p-4 border-b border-gray-100 dark:border-zinc-800 space-y-2.5">
          <div className="relative">
            <Search className="absolute right-3 top-2.5 text-gray-400" size={16} />
            <input
              type="text"
              placeholder="جستجو در نام مخاطب، آیدی یا گروه..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pr-9 pl-3 py-2 text-xs border border-gray-200 dark:border-zinc-800 rounded-xl bg-gray-50 dark:bg-zinc-950 text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>

          <div className="flex gap-1 bg-gray-100 dark:bg-zinc-950 p-1 rounded-xl">
            <button
              onClick={() => setActiveTab('all')}
              className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                activeTab === 'all' 
                  ? 'bg-white dark:bg-zinc-800 text-blue-600 dark:text-blue-400 shadow-sm' 
                  : 'text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
              }`}
            >
              <span>همه</span>
              <span className="text-[10px] bg-slate-200/70 dark:bg-zinc-700 px-1.5 py-0.2 rounded-full">
                {filteredUsers.length + filteredGroups.length}
              </span>
            </button>
            <button
              onClick={() => setActiveTab('users')}
              className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                activeTab === 'users' 
                  ? 'bg-white dark:bg-zinc-800 text-blue-600 dark:text-blue-400 shadow-sm' 
                  : 'text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
              }`}
            >
              <UserIcon size={13} />
              <span>افراد</span>
              <span className="text-[10px] bg-slate-200/70 dark:bg-zinc-700 px-1.5 py-0.2 rounded-full">
                {filteredUsers.length}
              </span>
            </button>
            <button
              onClick={() => setActiveTab('groups')}
              className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                activeTab === 'groups' 
                  ? 'bg-white dark:bg-zinc-800 text-blue-600 dark:text-blue-400 shadow-sm' 
                  : 'text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
              }`}
            >
              <Users size={13} />
              <span>گروه‌ها</span>
              <span className="text-[10px] bg-slate-200/70 dark:bg-zinc-700 px-1.5 py-0.2 rounded-full">
                {filteredGroups.length}
              </span>
            </button>
          </div>
        </div>

        {/* List of Targets */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1 custom-scrollbar">
          {loading ? (
            <div className="flex flex-col items-center justify-center h-full text-gray-400 gap-2">
              <Loader2 className="animate-spin text-blue-600" size={24} />
              <span className="text-xs">در حال بارگذاری مخاطبین و گروه‌ها...</span>
            </div>
          ) : (
            <>
              {/* Groups section when 'all' or 'groups' */}
              {(activeTab === 'all' || activeTab === 'groups') && filteredGroups.length > 0 && (
                <div className="space-y-1">
                  {activeTab === 'all' && (
                    <div className="px-3 py-1 text-[11px] font-black text-slate-400 flex items-center gap-1">
                      <Users size={12} />
                      <span>گروه‌ها و کانال‌ها</span>
                    </div>
                  )}
                  {filteredGroups.map((group) => {
                    const isSending = sendingId === group.id;
                    const isSent = sentTargetIds.has(group.id);
                    return (
                      <div key={group.id} className="flex items-center justify-between p-2.5 hover:bg-gray-50 dark:hover:bg-zinc-800/50 rounded-xl transition-all border border-transparent hover:border-gray-100 dark:hover:border-zinc-800">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-blue-50 dark:bg-blue-950/40 flex items-center justify-center text-blue-600 dark:text-blue-400">
                            <Users size={18} />
                          </div>
                          <div>
                            <div className="text-xs font-bold text-gray-800 dark:text-gray-200">{group.name}</div>
                            <div className="text-[10px] text-gray-400">{group.members?.length || 0} عضو</div>
                          </div>
                        </div>
                        
                        {isSent ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 bg-green-100 text-green-700 dark:bg-green-950/40 dark:text-green-400">
                              <CheckCircle size={13} />
                              <span>ارسال شد</span>
                            </span>
                            {onGoToChat && (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onGoToChat({ type: 'group', id: group.id });
                                }}
                                className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition-all shadow-xs flex items-center gap-1 cursor-pointer"
                              >
                                <span>مشاهده</span>
                              </button>
                            )}
                          </div>
                        ) : (
                          <button
                            disabled={isSending}
                            onClick={() => handleSend({ id: group.id, isGroup: true })}
                            className="px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all bg-blue-600 hover:bg-blue-700 text-white shadow-sm hover:shadow active:scale-95 disabled:opacity-50 cursor-pointer"
                          >
                            {isSending ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <Send size={12} className="rotate-180" />
                            )}
                            <span>ارسال</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Users section when 'all' or 'users' */}
              {(activeTab === 'all' || activeTab === 'users') && filteredUsers.length > 0 && (
                <div className="space-y-1">
                  {activeTab === 'all' && (
                    <div className="px-3 py-1 text-[11px] font-black text-slate-400 flex items-center gap-1 mt-2">
                      <UserIcon size={12} />
                      <span>همکاران و کاربران</span>
                    </div>
                  )}
                  {filteredUsers.map((user) => {
                    const isSending = sendingId === user.id;
                    const isSent = sentTargetIds.has(user.id);
                    return (
                      <div key={user.id} className="flex items-center justify-between p-2.5 hover:bg-gray-50 dark:hover:bg-zinc-800/50 rounded-xl transition-all border border-transparent hover:border-gray-100 dark:hover:border-zinc-800">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-gray-100 dark:bg-zinc-800 flex items-center justify-center text-gray-500 dark:text-gray-300">
                            {user.avatar ? (
                              <img src={user.avatar} className="w-full h-full object-cover rounded-full" />
                            ) : (
                              <UserIcon size={18} />
                            )}
                          </div>
                          <div>
                            <div className="text-xs font-bold text-gray-800 dark:text-gray-200">{user.fullName}</div>
                            <div className="text-[10px] text-gray-400">@{user.username}</div>
                          </div>
                        </div>
                        
                        {isSent ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 bg-green-100 text-green-700 dark:bg-green-950/40 dark:text-green-400">
                              <CheckCircle size={13} />
                              <span>ارسال شد</span>
                            </span>
                            {onGoToChat && (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onGoToChat({ type: 'private', id: user.username });
                                }}
                                className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition-all shadow-xs flex items-center gap-1 cursor-pointer"
                              >
                                <span>مشاهده</span>
                              </button>
                            )}
                          </div>
                        ) : (
                          <button
                            disabled={isSending}
                            onClick={() => handleSend({ id: user.id, username: user.username, isGroup: false })}
                            className="px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all bg-blue-600 hover:bg-blue-700 text-white shadow-sm hover:shadow active:scale-95 disabled:opacity-50 cursor-pointer"
                          >
                            {isSending ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <Send size={12} className="rotate-180" />
                            )}
                            <span>ارسال</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Empty state */}
              {filteredUsers.length === 0 && filteredGroups.length === 0 && (
                <div className="text-center text-xs text-gray-400 py-12">
                  هیچ مخاطب یا گروهی مطابق با جستجو پیدا نشد.
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer info */}
        <div className="p-3 border-t border-gray-100 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-900/50 text-[10px] text-center text-gray-400">
          پیام به گفتگوهای داخلی نرم‌افزار ارسال خواهد شد.
        </div>
      </div>
    </div>,
    document.body
  );
};
