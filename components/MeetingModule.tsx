
import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import PrintMeeting from './print/PrintMeeting';
import { User, MeetingMinutes, MeetingStatus, MeetingAttendee, MeetingItem, UserRole, SystemSettings, RolePermissions } from '../types';
import { getMeetings, saveMeeting, updateMeeting, deleteMeeting, getNextMeetingNumber, getSettings, sendMeetingAnnouncement, sendMeetingMinutes, sendMessage, uploadFileChunked } from '../services/storageService';
import { generateUUID, getCurrentShamsiDate, formatDate } from '../constants';
import { ClipboardList, Plus, Search, Calendar, Clock, MapPin, Users, CheckCircle, XCircle, Trash2, Edit, Printer, Send, Eye, Loader2, Save, X, PlusCircle, UserCheck, MessageSquare, AlertCircle, CheckSquare, Lock, Paperclip, FileText, Image, RefreshCw, Download, Building2, Share2 } from 'lucide-react';
import { apiCall } from '../services/apiService';
import { getUsers } from '../services/authService';
import { downloadAndOpenFile } from '../services/fileService';
import { FileViewerModal } from './FileViewerModal';
import { openSendToChat } from '../services/chatShareService';
import { meetingQueueService } from '../services/meetingQueueService';

interface Props {
    currentUser: User;
    initialYear?: string;
}

const MeetingModule: React.FC<Props> = ({ currentUser, initialYear }) => {
    const [meetings, setMeetings] = useState<MeetingMinutes[]>([]);
    const [settings, setSettings] = useState<SystemSettings | null>(null);
    const [users, setUsers] = useState<User[]>([]);
    const [loading, setLoading] = useState(true);
    const [activeTab, setActiveTab] = useState<'all' | 'pending' | 'draft' | 'archive' | 'kartable'>('all');
    
    const [showModal, setShowModal] = useState(false);
    const [editingMeeting, setEditingMeeting] = useState<MeetingMinutes | null>(null);
    const [viewMeeting, setViewMeeting] = useState<MeetingMinutes | null>(null);
    const [showPrintModal, setShowPrintModal] = useState<MeetingMinutes | null>(null);
    const [previewAttachment, setPreviewAttachment] = useState<{ isOpen: boolean; url: string; fileName: string } | null>(null);
    const [activeAttendeeIndex, setActiveAttendeeIndex] = useState<number | null>(null);
    const [isSendingAction, setIsSendingAction] = useState(false);
    const [isRefreshingNumber, setIsRefreshingNumber] = useState(false);
    const [processingMeetingId, setProcessingMeetingId] = useState<string | null>(null);
    
    const [meetingForm, setMeetingForm] = useState<Partial<MeetingMinutes>>({
        date: '',
        time: '',
        location: 'محل دائمی جلسات کارخانه',
        chairman: '',
        secretary: '',
        attendees: [],
        items: [],
        status: MeetingStatus.DRAFT
    });
    
    const [searchTerm, setSearchTerm] = useState('');
    const [guestInput, setGuestInput] = useState('');
    const [newCommentText, setNewCommentText] = useState('');
    const [commentMeetingId, setCommentMeetingId] = useState<string | null>(null);
    const [submittingComment, setSubmittingComment] = useState(false);
    const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
    const commentInputRef = useRef<HTMLInputElement>(null);
    const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const showToast = (text: string, type: 'success' | 'error' | 'info' = 'success') => {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        setToast({ type, text });
        toastTimerRef.current = setTimeout(() => setToast(null), 4000);
    };

    const allCompanies = settings?.companies || [];
    const configuredMeetingCompanies = (settings?.meetingCompanyIds && settings.meetingCompanyIds.length > 0)
        ? allCompanies.filter(c => settings.meetingCompanyIds!.includes(c.id))
        : allCompanies;

    const getDefaultMeetingCompany = () => {
        if (settings?.defaultMeetingCompanyId) {
            const byDefault = allCompanies.find(c => c.id === settings.defaultMeetingCompanyId);
            if (byDefault) return byDefault;
        }
        if (configuredMeetingCompanies.length > 0) return configuredMeetingCompanies[0];
        if (settings?.defaultCompany && settings.defaultCompany.trim()) {
            return { id: '', name: settings.defaultCompany.trim() };
        }
        return null;
    };

    const resolveMeetingCompanyName = (meeting?: Partial<MeetingMinutes> | null): string => {
        if (meeting?.companyId) {
            const found = allCompanies.find(c => c.id === meeting.companyId);
            if (found?.name) return found.name;
        }
        if (meeting?.companyName && meeting.companyName.trim()) {
            return meeting.companyName.trim();
        }
        return getDefaultMeetingCompany()?.name || '';
    };

    const commentMeeting = commentMeetingId ? (meetings.find(m => m.id === commentMeetingId) || null) : null;

    useEffect(() => {
        if (commentMeetingId) {
            const timer = setTimeout(() => {
                commentInputRef.current?.focus();
            }, 120);
            return () => clearTimeout(timer);
        }
    }, [commentMeetingId]);

    const canView = currentUser.role === UserRole.ADMIN || (settings?.rolePermissions?.[currentUser.role]?.canViewMeetings);
    const canCreate = currentUser.role === UserRole.ADMIN || (settings?.rolePermissions?.[currentUser.role]?.canCreateMeeting);
    const canApprove = currentUser.role === UserRole.ADMIN || (settings?.rolePermissions?.[currentUser.role]?.canApproveMeeting);
    const canManage = currentUser.role === UserRole.ADMIN || (settings?.rolePermissions?.[currentUser.role]?.canManageMeetings);

    useEffect(() => {
        if (showModal || viewMeeting || commentMeetingId) {
            const handleBack = () => {
                if (commentMeetingId) { setCommentMeetingId(null); return; }
                if (showModal) setShowModal(false);
                if (viewMeeting) setViewMeeting(null);
            };
            window.dispatchEvent(new CustomEvent('REGISTER_BACK_ACTION', { detail: handleBack }));
        } else {
            window.dispatchEvent(new CustomEvent('UNREGISTER_BACK_ACTION'));
        }
        return () => { window.dispatchEvent(new CustomEvent('UNREGISTER_BACK_ACTION')); };
    }, [showModal, viewMeeting, commentMeetingId]);

    useEffect(() => {
        if (showModal && meetingForm) {
            setGuestInput((meetingForm.guestAttendees || []).join('، '));
        }
    }, [showModal, meetingForm.id]);

    const loadData = async () => {
        setLoading(true);
        try {
            const [m, s, u] = await Promise.all([getMeetings(), getSettings(), getUsers()]);
            setMeetings(Array.isArray(m) ? m : []);
            setSettings(s);
            setUsers(u);
        } catch (error) {
            console.error("Failed to load meetings data", error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadData();

        const handleOptimisticApply = (e: any) => {
            if (e.detail?.meeting) {
                const updated = e.detail.meeting;
                setMeetings(prev => {
                    const idx = prev.findIndex(m => m.id === updated.id);
                    if (idx > -1) {
                        return prev.map(m => m.id === updated.id ? { ...m, ...updated } : m);
                    }
                    return [updated, ...prev];
                });
                setViewMeeting(prev => prev?.id === updated.id ? { ...prev, ...updated } : prev);
            } else if (e.detail?.isDeleted && e.detail?.meetingId) {
                setMeetings(prev => prev.filter(m => m.id !== e.detail.meetingId));
                setViewMeeting(prev => prev?.id === e.detail.meetingId ? null : prev);
            }
        };

        const handleBackgroundSynced = (e: any) => {
            if (e.detail?.allMeetings && Array.isArray(e.detail.allMeetings)) {
                setMeetings(e.detail.allMeetings);
                if (e.detail.meeting) {
                    setViewMeeting(prev => prev?.id === e.detail.meeting.id ? { ...prev, ...e.detail.meeting } : prev);
                }
            }
        };

        window.addEventListener('MEETING_OPTIMISTIC_APPLY', handleOptimisticApply);
        window.addEventListener('MEETING_BACKGROUND_SYNCED', handleBackgroundSynced);

        return () => {
            window.removeEventListener('MEETING_OPTIMISTIC_APPLY', handleOptimisticApply);
            window.removeEventListener('MEETING_BACKGROUND_SYNCED', handleBackgroundSynced);
        };
    }, []);

    const meetingDeepLinkFetchRef = React.useRef<string | null>(null);
    useEffect(() => {
        const norm = (v: any) => String(v ?? '').replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 1776)).replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632)).trim();
        const matchMeetingInList = (list: MeetingMinutes[], payload: any): MeetingMinutes | undefined => {
            const targetId = norm(payload?.meetingId || payload?.id);
            const targetNum = norm(payload?.meetingNumber).toUpperCase();
            if (!targetId && !targetNum) return undefined;
            return list.find(m => {
                const mId = norm(m.id);
                const mNum = norm(m.meetingNumber).toUpperCase();
                if (targetId && mId === targetId) return true;
                if (targetNum && mNum === targetNum) return true;
                if (targetId && mNum === targetId.toUpperCase()) return true;
                return false;
            });
        };

        const openMeetingByPayload = (payload: any): boolean => {
            if (!payload) return false;
            const targetId = norm(payload.meetingId || payload.id);
            const targetNum = norm(payload.meetingNumber).toUpperCase();
            if (!targetId && !targetNum) return false;

            const currentList = Array.isArray(meetings) ? meetings : [];
            const found = matchMeetingInList(currentList, payload);
            if (found) {
                setViewMeeting(found);
                try { sessionStorage.removeItem('pending_meeting_deep_link'); } catch {}
                return true;
            }

            const fetchKey = `${targetId}|${targetNum}`;
            if (meetingDeepLinkFetchRef.current !== fetchKey) {
                meetingDeepLinkFetchRef.current = fetchKey;
                getMeetings()
                    .then((fresh) => {
                        const arr = Array.isArray(fresh) ? fresh : [];
                        if (arr.length > 0) setMeetings(arr);
                        const match = matchMeetingInList(arr, payload);
                        if (match) {
                            setViewMeeting(match);
                            try { sessionStorage.removeItem('pending_meeting_deep_link'); } catch {}
                        }
                    })
                    .catch(() => {})
                    .finally(() => {
                        if (meetingDeepLinkFetchRef.current === fetchKey) {
                            meetingDeepLinkFetchRef.current = null;
                        }
                    });
            }
            return false;
        };

        try {
            const rawPending = sessionStorage.getItem('pending_meeting_deep_link');
            if (rawPending) {
                const parsed = JSON.parse(rawPending);
                if (!parsed?.at || Date.now() - Number(parsed.at) < 120000) {
                    openMeetingByPayload(parsed);
                } else {
                    sessionStorage.removeItem('pending_meeting_deep_link');
                }
            }
        } catch {}

        const handleOpenMeetingEvent = (e: any) => {
            if (e?.detail) {
                openMeetingByPayload(e.detail);
            }
        };

        window.addEventListener('OPEN_MEETING_RECORD' as any, handleOpenMeetingEvent);
        window.addEventListener('NAVIGATE_MEETING_RECORD' as any, handleOpenMeetingEvent);
        return () => {
            window.removeEventListener('OPEN_MEETING_RECORD' as any, handleOpenMeetingEvent);
            window.removeEventListener('NAVIGATE_MEETING_RECORD' as any, handleOpenMeetingEvent);
        };
    }, [meetings]);

    const handleRefreshNumber = async () => {
        setIsRefreshingNumber(true);
        try {
            const nextNum = await getNextMeetingNumber();
            setMeetingForm(prev => ({ ...prev, meetingNumber: nextNum }));
        } catch (e) {
            console.error("Refresh meeting number error:", e);
        } finally {
            setIsRefreshingNumber(false);
        }
    };

    const handleOpenCreateModal = async () => {
        setIsRefreshingNumber(true);
        let nextNum = 'M-1001';
        try {
            nextNum = await getNextMeetingNumber();
        } catch (e) {
            console.error("Fetch next meeting number error:", e);
        } finally {
            setIsRefreshingNumber(false);
        }
        const shamsi = getCurrentShamsiDate();
        
        let initialChairman = '';
        let initialSecretary = '';
        
        const initialAttendees = settings?.defaultMeetingAttendeesData?.length 
            ? settings.defaultMeetingAttendeesData.map(datt => {
                const user = users.find(x => x.username === datt.username);
                if (datt.role === 'رئیس جلسه') initialChairman = user?.fullName || datt.username;
                if (datt.role === 'دبیر جلسه') initialSecretary = user?.fullName || datt.username;
                
                return {
                    username: datt.username,
                    fullName: user?.fullName || datt.username,
                    role: datt.role,
                    isPresent: true
                };
            })
            : [
                { fullName: 'سیّد احمدر ضا احمدی', role: 'مدیر تولید', isPresent: true },
                { fullName: 'زینب محمدیان', role: 'سرپرست کاورینگ و کنترل فرآیند', isPresent: true },
                { fullName: 'رامین شرفی', role: 'سرپرست برق و الکترونیک', isPresent: true },
                { fullName: 'مهسا کیانی', role: 'کنترل کیفی', isPresent: true }
            ];

        const defComp = getDefaultMeetingCompany();
        setMeetingForm({
            meetingNumber: nextNum,
            companyId: defComp?.id || '',
            companyName: defComp?.name || '',
            date: `${shamsi.year}-${String(shamsi.month).padStart(2, '0')}-${String(shamsi.day).padStart(2, '0')}`,
            time: '12:00',
            location: 'محل دائمی جلسات کارخانه',
            chairman: initialChairman || 'سیّد علی احمدی (مدیر کارخانه)',
            secretary: initialSecretary || 'پریسا مرادی(نت)',
            attendees: initialAttendees,
            guestAttendees: [],
            items: [],
            status: MeetingStatus.DRAFT,
            imageAttachments: [],
            pdfAttachments: []
        });
        setEditingMeeting(null);
        setShowModal(true);
    };

    const handleSendToGroup = async (meetingId: string) => {
        try {
            await sendMeetingMinutes(meetingId);
            alert('صورتجلسه با موفقیت به گروه ارسال شد');
            loadData();
        } catch (error) {
            alert('خطا در ارسال به گروه');
        }
    };

    const handleEditMeeting = (meeting: MeetingMinutes) => {
        setMeetingForm(meeting);
        setEditingMeeting(meeting);
        setShowModal(true);
        setViewMeeting(null);
    };

    const isFactoryManager = 
        currentUser.role === UserRole.FACTORY_MANAGER ||
        currentUser.role === 'factory_manager' ||
        currentUser.role === UserRole.ADMIN ||
        currentUser.role === 'admin' ||
        currentUser.role === UserRole.CEO ||
        currentUser.role === 'ceo' ||
        (currentUser.fullName && currentUser.fullName.includes('مدیر کارخانه')) ||
        (currentUser.role && currentUser.role.includes('مدیر کارخانه'));

    const isCeo = 
        currentUser.role === UserRole.CEO ||
        currentUser.role === 'ceo' ||
        currentUser.role === UserRole.ADMIN ||
        currentUser.role === 'admin' ||
        (currentUser.fullName && currentUser.fullName.includes('مدیرعامل')) ||
        (currentUser.role && currentUser.role.includes('مدیرعامل'));

    const handleSaveMeeting = async () => {
        if (!meetingForm.date || !meetingForm.meetingNumber) {
            alert('لطفا تاریخ و شماره جلسه را وارد کنید.');
            return;
        }

        let meetingNumberToSave = (meetingForm.meetingNumber || '').trim();

        // If creating a new meeting, double check for duplicates against loaded meetings
        if (!editingMeeting) {
            const isDuplicate = meetings.some(m => 
                (m.meetingNumber || '').trim().toLowerCase() === meetingNumberToSave.toLowerCase()
            );
            if (isDuplicate || !meetingNumberToSave) {
                try {
                    const freshNum = await getNextMeetingNumber();
                    meetingNumberToSave = freshNum;
                } catch (e) {
                    console.error(e);
                }
            }
        }

        const defComp = getDefaultMeetingCompany();
        const selectedCompanyId = meetingForm.companyId || editingMeeting?.companyId || defComp?.id || '';
        const selectedCompanyName =
            allCompanies.find(c => c.id === selectedCompanyId)?.name ||
            meetingForm.companyName ||
            editingMeeting?.companyName ||
            defComp?.name ||
            '';

        const meetingData: MeetingMinutes = editingMeeting 
            ? {
                ...editingMeeting,
                ...meetingForm as MeetingMinutes,
                companyId: selectedCompanyId,
                companyName: selectedCompanyName,
                meetingNumber: meetingNumberToSave,
                updatedAt: Date.now()
            }
            : {
                ...meetingForm as MeetingMinutes,
                companyId: selectedCompanyId,
                companyName: selectedCompanyName,
                meetingNumber: meetingNumberToSave,
                id: generateUUID(),
                createdAt: Date.now(),
                updatedAt: Date.now(),
                createdBy: currentUser.fullName,
                absentees: [],
                status: MeetingStatus.DRAFT
            };

        try {
            if (editingMeeting) {
                await updateMeeting(meetingData);
            } else {
                await saveMeeting(meetingData);
            }

            // TRIGGER NOTIFICATIONS IMMEDIATELY UPON SAVING/REGISTERING FOR ALL TAGGED USERS
            await sendPvNotificationsOnApproval(meetingData);

            setShowModal(false);
            loadData();
        } catch (error) {
            console.error("Save meeting error:", error);
            alert('خطا در ذخیره جلسه');
        }
    };

    const handleDeleteMeeting = async (id: string) => {
        if (!window.confirm('آیا از حذف این صورتجلسه اطمینان دارید؟')) return;
        try {
            await deleteMeeting(id);
            loadData();
        } catch (error) {
            alert('خطا در حذف جلسه');
        }
    };

    const handleAddAttendee = () => {
        setMeetingForm(prev => ({
            ...prev,
            attendees: [...(prev.attendees || []), { fullName: '', role: '', isPresent: true }]
        }));
    };

    const handleRemoveAttendee = (index: number) => {
        setMeetingForm(prev => ({
            ...prev,
            attendees: (prev.attendees || []).filter((_, i) => i !== index)
        }));
    };

    const handleAddItem = () => {
        setMeetingForm(prev => ({
            ...prev,
            items: [...(prev.items || []), { id: generateUUID(), description: '', responsiblePerson: '-', duration: '-' }]
        }));
    };

    const handleRemoveItem = (index: number) => {
        setMeetingForm(prev => ({
            ...prev,
            items: (prev.items || []).filter((_, i) => i !== index)
        }));
    };

    const handleRenameAttachment = async (type: 'image' | 'pdf', index: number) => {
        const currentName = type === 'image' 
            ? meetingForm.imageAttachments?.[index]?.fileName 
            : meetingForm.pdfAttachments?.[index]?.fileName;
        
        const newName = window.prompt('نام جدید فایل را وارد کنید:', currentName);
        if (!newName || newName.trim() === '') return;

        setMeetingForm(prev => {
            const updated = { ...prev };
            if (type === 'image' && updated.imageAttachments) {
                const arr = [...updated.imageAttachments];
                arr[index] = { ...arr[index], fileName: newName.trim() };
                updated.imageAttachments = arr;
            } else if (type === 'pdf' && updated.pdfAttachments) {
                const arr = [...updated.pdfAttachments];
                arr[index] = { ...arr[index], fileName: newName.trim() };
                updated.pdfAttachments = arr;
            }

            if (editingMeeting) {
                const finalMeeting = { ...editingMeeting, ...updated as MeetingMinutes, updatedAt: Date.now() };
                updateMeeting(finalMeeting).then(() => loadData());
            }
            return updated;
        });
    };

    const handleDeleteAttachment = async (type: 'image' | 'pdf', index: number) => {
        if (!window.confirm('آیا از حذف این فایل پیوست اطمینان دارید؟')) return;

        setMeetingForm(prev => {
            const updated = { ...prev };
            if (type === 'image' && updated.imageAttachments) {
                updated.imageAttachments = updated.imageAttachments.filter((_, i) => i !== index);
            } else if (type === 'pdf' && updated.pdfAttachments) {
                updated.pdfAttachments = updated.pdfAttachments.filter((_, i) => i !== index);
            }

            if (editingMeeting) {
                const finalMeeting = { ...editingMeeting, ...updated as MeetingMinutes, updatedAt: Date.now() };
                updateMeeting(finalMeeting).then(() => loadData());
            }
            return updated;
        });
    };

    const handleUploadFiles = async (type: 'image' | 'pdf', files: FileList) => {
        const uploads = await Promise.all(Array.from(files).map(async f => {
            const res = await uploadFileChunked(f, () => {});
            return { fileName: f.name, url: res.url };
        }));

        setMeetingForm(prev => {
            const updated = { ...prev };
            if (type === 'image') {
                updated.imageAttachments = [...(prev.imageAttachments || []), ...uploads];
            } else {
                updated.pdfAttachments = [...(prev.pdfAttachments || []), ...uploads];
            }

            if (editingMeeting) {
                const finalMeeting = { ...editingMeeting, ...updated as MeetingMinutes, updatedAt: Date.now() };
                updateMeeting(finalMeeting).then(() => loadData());
            }
            return updated;
        });
    };

    const handleCeoFinalApprove = (meeting: MeetingMinutes) => {
        const updated: MeetingMinutes = {
            ...meeting,
            status: MeetingStatus.APPROVED,
            updatedAt: Date.now()
        };

        // 1. Instant modal close & optimistic list update (zero blocking)
        setViewMeeting(prev => prev?.id === updated.id ? null : prev);
        setMeetings(prev => prev.map(m => m.id === updated.id ? updated : m));
        showToast(`✅ صورتجلسه ${updated.meetingNumber} تایید نهایی شد و در پس‌زمینه ثبت و ارسال می‌شود.`, 'success');

        // 2. Queue persistent background save + post-sync group dispatch (PDF + attachments)
        meetingQueueService.enqueueMeetingUpdate({
            meeting: updated,
            actionType: 'APPROVE_CEO',
            user: currentUser,
            sendMinutesAfterSync: true
        });

        // 3. Fire-and-forget background notifications
        Promise.allSettled(
            updated.attendees.filter(a => a.username).map(attendee =>
                apiCall('/notifications/add', 'POST', {
                    username: attendee.username,
                    title: `تایید نهایی صورتجلسه ${updated.meetingNumber}`,
                    body: `مدیرعامل صورتجلسه شماره ${updated.meetingNumber} را تایید نهایی و بایگانی کرد.`,
                    url: `/meetings?meetingId=${encodeURIComponent(updated.id)}&meetingNumber=${encodeURIComponent(updated.meetingNumber || '')}`
                }).catch(() => {})
            )
        ).catch(err => console.warn('Background notifications notice:', err));
    };

    const handleAddComment = async (target?: MeetingMinutes | null) => {
        const activeMeeting = target || commentMeeting || viewMeeting;
        if (!newCommentText.trim() || !activeMeeting || submittingComment) return;
        const text = newCommentText.trim();
        const comment = {
            id: generateUUID(),
            username: currentUser.username,
            fullName: currentUser.fullName,
            text,
            timestamp: Date.now()
        };

        const updated: MeetingMinutes = {
            ...activeMeeting,
            comments: [...(activeMeeting.comments || []), comment],
            updatedAt: Date.now()
        };

        setSubmittingComment(true);
        setNewCommentText('');
        // Optimistic update for both list and open modals
        setMeetings(prev => prev.map(m => m.id === updated.id ? updated : m));
        setViewMeeting(prev => prev?.id === updated.id ? updated : prev);

        try {
            await updateMeeting(updated);
        } catch (error) {
            console.error('Failed to add comment:', error);
            showToast('❌ خطا در ثبت نظر. لطفاً مجدداً تلاش کنید.', 'error');
            setMeetings(prev => prev.map(m => m.id === activeMeeting.id ? activeMeeting : m));
            setViewMeeting(prev => prev?.id === activeMeeting.id ? activeMeeting : prev);
            setNewCommentText(text);
        } finally {
            setSubmittingComment(false);
        }
    };

    const handleDeleteComment = async (commentId: string, target?: MeetingMinutes | null) => {
        const activeMeeting = target || commentMeeting || viewMeeting;
        if (!activeMeeting || !window.confirm('آیا از حذف این نظر اطمینان دارید؟')) return;
        const updated: MeetingMinutes = {
            ...activeMeeting,
            comments: (activeMeeting.comments || []).filter(c => c.id !== commentId),
            updatedAt: Date.now()
        };
        setMeetings(prev => prev.map(m => m.id === updated.id ? updated : m));
        setViewMeeting(prev => prev?.id === updated.id ? updated : prev);
        try {
            await updateMeeting(updated);
        } catch (error) {
            console.error('Failed to delete comment:', error);
            showToast('❌ خطا در حذف نظر', 'error');
            setMeetings(prev => prev.map(m => m.id === activeMeeting.id ? activeMeeting : m));
            setViewMeeting(prev => prev?.id === activeMeeting.id ? activeMeeting : prev);
        }
    };

    const sendPvNotificationsOnApproval = async (m: MeetingMinutes) => {
        const notifiedUsernames = new Map<string, string[]>(); // username -> list of mentioned items
        
        // Only target users with explicit assigned responsibilities
        users.forEach(user => {
            const mentions: string[] = [];
            (m.items || []).forEach((item, idx) => {
                const isResponsible = 
                    (item.responsiblePerson || '') === user.fullName || 
                    (item.responsiblePerson || '') === user.username;
                
                if (isResponsible) {
                    mentions.push(`بند ${idx + 1}: ${item.description.substring(0, 60)}...`);
                }
            });

            if (mentions.length > 0 && user.username) {
                notifiedUsernames.set(user.username, mentions);
            }
        });
        
        for (const [username, mentions] of Array.from(notifiedUsernames)) {
            try {
                const mentionText = mentions.join('\n');
                
                // Send single targeted notification to assigned person
                await apiCall('/notifications/add', 'POST', {
                    username: username,
                    title: `📌 ارجاع مصوبه در صورتجلسه ${m.meetingNumber}`,
                    body: `مصوباتی در صورتجلسه شماره ${m.meetingNumber} به شما ارجاع گردید:\n${mentionText}`,
                    url: `/meetings?meetingId=${encodeURIComponent(m.id)}&meetingNumber=${encodeURIComponent(m.meetingNumber || '')}`
                });
            } catch (e) { console.error("PV notification failed", e); }
        }
    };

    const handleFactoryManagerApprove = (meeting: MeetingMinutes) => {
        const approvalKey = currentUser.username || currentUser.fullName;
        const updated: MeetingMinutes = {
            ...meeting,
            approvals: {
                ...(meeting.approvals || {}),
                [approvalKey]: { approved: true, date: Date.now() }
            },
            status: MeetingStatus.PENDING_CEO,
            updatedAt: Date.now()
        };

        // 1. Instant modal close & optimistic list update (zero blocking)
        setViewMeeting(prev => prev?.id === updated.id ? null : prev);
        setMeetings(prev => prev.map(m => m.id === updated.id ? updated : m));
        showToast(`✅ تایید مدیر کارخانه برای صورتجلسه ${updated.meetingNumber} ثبت شد (در حال همگام‌سازی و ارسال در پس‌زمینه).`, 'success');

        // 2. Queue persistent background save + post-sync group dispatch (PDF + attachments)
        meetingQueueService.enqueueMeetingUpdate({
            meeting: updated,
            actionType: 'APPROVE_FACTORY',
            user: currentUser,
            sendMinutesAfterSync: true
        });

        // 3. Fire-and-forget background notifications safely without blocking UI
        const ceoUsers = users.filter(u => u.role === UserRole.CEO || u.role === 'ceo' || u.role === UserRole.ADMIN);
        Promise.allSettled([
            ...ceoUsers.map(ceo => 
                apiCall('/notifications/add', 'POST', {
                    username: ceo.username,
                    title: `درخواست بایگانی صورتجلسه ${updated.meetingNumber}`,
                    body: `صورتجلسه شماره ${updated.meetingNumber} توسط مدیر کارخانه تایید شد. این صورتجلسه هم‌اکنون منتظر تایید نهایی و بایگانی توسط شماست.`,
                    url: `/meetings?meetingId=${encodeURIComponent(updated.id)}&meetingNumber=${encodeURIComponent(updated.meetingNumber || '')}`
                }).catch(() => {})
            ),
            ...ceoUsers.map(ceo =>
                sendMessage({
                    id: generateUUID(),
                    sender: 'سیستم',
                    senderUsername: 'system',
                    role: 'system',
                    message: `🏭 تایید مدیر کارخانه - صورتجلسه شماره ${updated.meetingNumber}\n\nباسلام، صورتجلسه شماره ${updated.meetingNumber} توسط مدیر کارخانه تایید شد و فایل خروجی آن به صورت اتوماتیک به گروه تولید ارسال گردید.\n\nاین صورتجلسه جهت بررسی و بایگانی نهایی به کارتابل شما ارسال شد.`,
                    recipient: ceo.username,
                    timestamp: Date.now()
                }).catch(() => {})
            ),
            sendPvNotificationsOnApproval(updated)
        ]).catch(err => console.warn('Background notifications notice:', err));
    };

    const sendApprovalRequests = async (m: MeetingMinutes) => {
        const requiredSigners = m.attendees.filter(a => a.isPresent && a.username);
        for (const signer of requiredSigners) {
            if (!signer.username) continue;
            try {
                await sendMessage({ 
                    id: generateUUID(), 
                    sender: 'system', 
                    senderUsername: 'system', 
                    role: 'system', 
                    message: `✍️ درخواست تایید صورتجلسه\n\nباسلام، صورتجلسه شماره ${m.meetingNumber} در انتظار بررسی و امضای شماست.\n\n📅 تاریخ: ${m.date}\n📍 محل: ${m.location}\n\nلطفا جهت بررسی به کارتابل خود مراجعه فرمایید.`, 
                    recipient: signer.username, 
                    timestamp: Date.now() 
                });
            } catch (e) { console.error(e); }
        }
    };

    const handleStatusChange = async (meeting: MeetingMinutes, newStatus: MeetingStatus) => {
        setProcessingMeetingId(meeting.id);
        try {
            const updated: MeetingMinutes = { ...meeting, status: newStatus, updatedAt: Date.now() };
            
            setViewMeeting(updated);
            setMeetings(prev => prev.map(m => m.id === updated.id ? updated : m));

            meetingQueueService.enqueueMeetingUpdate({
                meeting: updated,
                actionType: 'STATUS_CHANGE',
                user: currentUser
            });
            
            if (newStatus === MeetingStatus.PENDING_APPROVAL) {
                sendApprovalRequests(updated).catch(e => console.warn('sendApprovalRequests error:', e));
            }
            if (newStatus === MeetingStatus.APPROVED) {
                sendMeetingMinutes(meeting.id).catch(e => console.warn('sendMeetingMinutes error:', e));
                sendPvNotificationsOnApproval(updated).catch(e => console.warn('sendPv error:', e));
            }
        } catch (error) {
            alert('خطا در تغییر وضعیت');
        } finally {
            setProcessingMeetingId(null);
        }
    };

    const handleSignMeeting = (meeting: MeetingMinutes, explicitKey?: string) => {
        if (isFactoryManager && !explicitKey) {
            handleFactoryManagerApprove(meeting);
            return;
        }

        const approvalKey = explicitKey || currentUser.username || currentUser.fullName;
        const approvals = { ...(meeting.approvals || {}) };
        approvals[approvalKey] = {
            approved: true,
            date: Date.now()
        };

        let newStatus = meeting.status;
        const requiredSigners = meeting.attendees.filter(a => a.isPresent && (a.username || a.fullName));
        const allSigned = requiredSigners.length > 0 && requiredSigners.every(a => approvals[a.username || a.fullName]?.approved);

        if (allSigned) {
            newStatus = MeetingStatus.PENDING_CEO;
        } else if (meeting.status === MeetingStatus.DRAFT) {
            newStatus = MeetingStatus.PENDING_APPROVAL;
        }

        const updated: MeetingMinutes = { ...meeting, approvals, status: newStatus, updatedAt: Date.now() };

        // Instant close & optimistic update
        setViewMeeting(prev => prev?.id === updated.id ? null : prev);
        setMeetings(prev => prev.map(m => m.id === updated.id ? updated : m));
        showToast(`✅ امضا و تایید شما برای صورتجلسه ${updated.meetingNumber} ثبت شد و در پس‌زمینه همگام‌سازی می‌شود.`, 'success');

        meetingQueueService.enqueueMeetingUpdate({
            meeting: updated,
            actionType: 'SIGN',
            user: currentUser
        });

        if (allSigned) {
            const ceoUsers = users.filter(u => u.role === UserRole.CEO || u.role === 'ceo');
            Promise.allSettled(
                ceoUsers.map(ceo =>
                    apiCall('/notifications/add', 'POST', {
                        username: ceo.username,
                        title: `درخواست تایید نهایی صورتجلسه ${updated.meetingNumber}`,
                        body: `تمامی اعضا صورتجلسه شماره ${updated.meetingNumber} را امضاء کرده‌اند. این صورتجلسه هم‌اکنون منتظر تایید نهایی و بایگانی توسط شماست.`,
                        url: `/meetings?meetingId=${encodeURIComponent(updated.id)}&meetingNumber=${encodeURIComponent(updated.meetingNumber || '')}`
                    }).catch(() => {})
                )
            ).catch(() => {});
        }
    };

    const handleSendAnnouncement = async (meeting: MeetingMinutes) => {
        if (isSendingAction) return;
        if (!window.confirm('آیا از ارسال اعلان برگزاری این جلسه اطمینان دارید؟')) return;
        setIsSendingAction(true);
        try {
            await sendMeetingAnnouncement(meeting.id);
            alert('اعلان با موفقیت ارسال شد.');
            loadData();
        } catch (error) {
            alert('خطا در ارسال اعلان');
        } finally {
            setIsSendingAction(false);
        }
    };

    const handleSendMinutes = async (meeting: MeetingMinutes) => {
        if (isSendingAction) return;
        if (!window.confirm('آیا از ارسال صورتجلسه تایید شده به گروه تولید اطمینان دارید؟')) return;
        setIsSendingAction(true);
        try {
            await sendMeetingMinutes(meeting.id);
            alert('صورتجلسه با موفقیت ارسال شد.');
            loadData();
        } catch (error) {
            alert('خطا در ارسال صورتجلسه');
        } finally {
            setIsSendingAction(false);
        }
    };

    const pendingMySignatureCount = meetings.filter(m => {
        if (isCeo && m.status === MeetingStatus.PENDING_CEO) return true;
        if (isFactoryManager && (m.status === MeetingStatus.PENDING_APPROVAL || m.status === MeetingStatus.DRAFT)) {
            const myKey = currentUser.username || currentUser.fullName;
            if (!m.approvals?.[myKey]?.approved) return true;
        }
        if (m.status === MeetingStatus.PENDING_APPROVAL && m.attendees.some(a => a.fullName === currentUser.fullName || a.username === currentUser.username)) {
            const myKey = currentUser.username || currentUser.fullName;
            if (!m.approvals?.[myKey]?.approved) return true;
        }
        return false;
    }).length;

    const filteredMeetings = meetings.filter(meeting => {
        const searchText = searchTerm.toLowerCase();
        const matchesSearch = 
            (meeting.meetingNumber || '').toLowerCase().includes(searchText) || 
            (meeting.chairman || '').toLowerCase().includes(searchText) ||
            (meeting.date || '').includes(searchTerm) ||
            meeting.items.some(item => 
                (item.description || '').toLowerCase().includes(searchText) || 
                (item.responsiblePerson || '').toLowerCase().includes(searchText)
            );
        
        if (activeTab === 'all') return matchesSearch && meeting.status !== MeetingStatus.APPROVED;
        if (activeTab === 'pending') {
            return matchesSearch && (meeting.status === MeetingStatus.PENDING_APPROVAL || meeting.status === MeetingStatus.PENDING_CEO);
        }
        if (activeTab === 'kartable') {
            if (isCeo && meeting.status === MeetingStatus.PENDING_CEO) return matchesSearch;
            if (isFactoryManager && (meeting.status === MeetingStatus.PENDING_APPROVAL || meeting.status === MeetingStatus.DRAFT)) {
                const myKey = currentUser.username || currentUser.fullName;
                if (!meeting.approvals?.[myKey]?.approved) return matchesSearch;
            }
            return matchesSearch && meeting.status === MeetingStatus.PENDING_APPROVAL && 
                   meeting.attendees.some(a => a.username === currentUser.username || a.fullName === currentUser.fullName) &&
                   (!meeting.approvals || (!meeting.approvals[currentUser.username]?.approved && !meeting.approvals[currentUser.fullName]?.approved));
        }
        if (activeTab === 'draft') return matchesSearch && meeting.status === MeetingStatus.DRAFT;
        if (activeTab === 'archive') return matchesSearch && meeting.status === MeetingStatus.APPROVED;
        return matchesSearch;
    }).sort((a, b) => b.createdAt - a.createdAt);

    if (loading) {
        return (
            <div className="flex flex-col items-center justify-center p-20 animate-pulse">
                <Loader2 size={48} className="animate-spin text-blue-500 mb-4" />
                <p className="text-gray-500 font-bold">در حال بارگزاری جلسات...</p>
            </div>
        );
    }

    if (!canView) {
        return (
            <div className="flex flex-col items-center justify-center p-20 bg-white/50 dark:bg-gray-900/30 rounded-[2.5rem] border border-white dark:border-white/5 backdrop-blur-2xl">
                <Lock size={48} className="text-rose-500 mb-4" />
                <h2 className="text-xl font-black text-gray-900 dark:text-gray-100">عدم دسترسی</h2>
                <p className="text-gray-500 font-bold mt-2 text-center text-sm">شما دسترسی لازم برای مشاهده ماژول جلسات تولید را ندارید. <br/> لطفا با مدیر سیستم تماس بگیرید.</p>
            </div>
        );
    }

    return (
        <div className="space-y-6 pb-32 md:pb-40 animate-fade-in">
            {/* Header Area */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white/70 dark:bg-gray-900/50 p-6 rounded-[2.5rem] border border-white dark:border-white/5 backdrop-blur-3xl shadow-xl">
                <div className="flex items-center gap-4">
                    <div className="w-12 h-12 md:w-14 md:h-14 bg-blue-600 rounded-2xl flex items-center justify-center text-white shadow-xl rotate-3 shadow-blue-500/30">
                        <ClipboardList size={28} />
                    </div>
                    <div>
                        <h2 className="text-xl md:text-2xl font-black text-gray-900 dark:text-gray-100 tracking-tight">جلسات تولید</h2>
                        <p className="text-[10px] md:text-xs text-gray-400 font-bold mt-0.5">مدیریت و ثبت صورتجلسات کارخانه</p>
                    </div>
                </div>
                
                <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
                    <div className="relative group flex-1 md:flex-none">
                        <Search className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 group-focus-within:text-blue-500 transition-colors" size={18} />
                        <input
                            type="text"
                            placeholder="جستجو در جلسات..."
                            className="bg-white dark:bg-gray-800 border border-gray-100 dark:border-gray-700 rounded-2xl pr-10 pl-4 py-3 text-sm focus:ring-2 focus:ring-blue-100 dark:focus:ring-blue-900/30 outline-none w-full md:w-64 transition-all font-bold"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                        />
                    </div>
                    {canCreate && (
                        <button
                            onClick={handleOpenCreateModal}
                            className="bg-blue-600 text-white px-6 py-3 md:py-3.5 rounded-2xl flex items-center justify-center gap-2 font-black shadow-lg shadow-blue-600/20 active:scale-95 transition-all hover:bg-blue-700 text-sm"
                        >
                            <Plus size={20} />
                            <span>ثبت جلسه جدید</span>
                        </button>
                    )}
                </div>
            </div>

            {/* List and Tabs */}
            <div className="bg-white/50 dark:bg-gray-900/30 rounded-[2.5rem] border border-white dark:border-white/5 backdrop-blur-2xl overflow-hidden p-4 md:p-6">
                <div className="flex flex-wrap md:flex-nowrap items-center justify-center md:justify-start gap-2 mb-6 bg-gray-100/50 dark:bg-black/20 p-1 rounded-2xl w-full">
                    <button onClick={() => setActiveTab('all')} className={`px-4 md:px-5 py-2.5 rounded-xl text-[10px] md:text-xs font-black transition-all whitespace-nowrap ${activeTab === 'all' ? 'bg-white dark:bg-gray-800 text-blue-600 shadow-xl' : 'text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-white/5'}`}>همه جلسات</button>
                    <button onClick={() => setActiveTab('kartable')} className={`px-4 md:px-5 py-2.5 rounded-xl text-[10px] md:text-xs font-black transition-all flex items-center gap-2 whitespace-nowrap ${activeTab === 'kartable' ? 'bg-white dark:bg-gray-800 text-orange-600 shadow-xl' : 'text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-white/5'}`}>
                        <span>کارتابل امضا</span>
                        {pendingMySignatureCount > 0 && (
                            <span className="flex h-4 w-4 md:h-5 md:w-5 items-center justify-center rounded-full bg-orange-500 text-[9px] md:text-[10px] text-white animate-pulse">
                                {pendingMySignatureCount}
                            </span>
                        )}
                    </button>
                    <button onClick={() => setActiveTab('pending')} className={`px-4 md:px-5 py-2.5 rounded-xl text-[10px] md:text-xs font-black transition-all whitespace-nowrap ${activeTab === 'pending' ? 'bg-white dark:bg-gray-800 text-amber-600 shadow-xl' : 'text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-white/5'}`}>در انتظار تایید</button>
                    <button onClick={() => setActiveTab('draft')} className={`px-4 md:px-5 py-2.5 rounded-xl text-[10px] md:text-xs font-black transition-all whitespace-nowrap ${activeTab === 'draft' ? 'bg-white dark:bg-gray-800 text-gray-600 shadow-xl' : 'text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-white/5'}`}>پیش‌نویس</button>
                    <button onClick={() => setActiveTab('archive')} className={`px-4 md:px-5 py-2.5 rounded-xl text-[10px] md:text-xs font-black transition-all whitespace-nowrap ${activeTab === 'archive' ? 'bg-white dark:bg-gray-800 text-emerald-600 shadow-xl' : 'text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-white/5'}`}>بایگانی</button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {filteredMeetings.map(meeting => (
                        <div key={meeting.id} className="group glass-panel border border-white dark:border-white/10 p-5 rounded-3xl hover:shadow-2xl transition-all relative overflow-hidden flex flex-col h-full bg-white/40 dark:bg-gray-800/40">
                             <div className="flex justify-between items-start mb-4">
                                <div className="flex items-center gap-3">
                                    <div className="w-10 h-10 bg-gray-100 dark:bg-gray-700 rounded-xl flex items-center justify-center text-gray-500 dark:text-gray-400 font-black text-xs">
                                        #{meeting.meetingNumber}
                                    </div>
                                    <div>
                                        <div className="font-black text-gray-900 dark:text-gray-100 text-sm tracking-tight">{meeting.date}</div>
                                        <div className="text-[10px] text-gray-400 font-bold">{meeting.time} | {meeting.location}</div>
                                        {resolveMeetingCompanyName(meeting) && (
                                            <div className="text-[10px] text-emerald-700 dark:text-emerald-400 font-bold mt-0.5 flex items-center gap-1">
                                                <Building2 size={11} className="shrink-0" />
                                                <span className="truncate max-w-[160px]">{resolveMeetingCompanyName(meeting)}</span>
                                            </div>
                                        )}
                                    </div>
                                </div>
                                <div className={`px-3 py-1 rounded-full text-[10px] font-black ${
                                    meeting.status === MeetingStatus.APPROVED ? 'bg-emerald-100 text-emerald-700' :
                                    meeting.status === MeetingStatus.PENDING_APPROVAL ? 'bg-amber-100 text-amber-700' :
                                    meeting.status === MeetingStatus.REJECTED ? 'bg-rose-100 text-rose-700' :
                                    'bg-gray-100 text-gray-600'
                                }`}>
                                    {meeting.status}
                                </div>
                             </div>

                             <div className="space-y-3 flex-1">
                                <div className="p-3 bg-gray-50/50 dark:bg-black/10 rounded-2xl border border-gray-100/50 dark:border-white/5">
                                    <div className="flex items-center gap-2 mb-2">
                                        <Users size={14} className="text-gray-400" />
                                        <span className="text-[10px] font-bold text-gray-500">حاضرین جلسه:</span>
                                    </div>
                                    <div className="flex flex-wrap gap-1">
                                        {meeting.attendees.slice(0, 3).map((a, i) => (
                                            <span key={i} className="text-[9px] bg-white dark:bg-gray-700 px-2 py-0.5 rounded-lg border border-gray-200 dark:border-white/5 font-bold text-gray-700 dark:text-gray-300">
                                                {a.fullName}
                                            </span>
                                        ))}
                                        {meeting.attendees.length > 3 && <span className="text-[9px] text-gray-400 font-bold">+{meeting.attendees.length - 3} نفر دیگر</span>}
                                    </div>
                                </div>

                                <div className="flex items-center justify-between text-[11px] font-bold text-gray-500 dark:text-gray-400 px-1 pt-1">
                                    <div className="flex items-center gap-3">
                                        <div className="flex items-center gap-1.5 text-blue-600 dark:text-blue-400">
                                            <CheckSquare size={14} />
                                            <span>{meeting.items.length} مصوبه</span>
                                        </div>
                                        {((meeting.imageAttachments?.length || 0) + (meeting.pdfAttachments?.length || 0)) > 0 && (
                                            <div className="flex items-center gap-1 text-teal-600 dark:text-teal-400">
                                                <Paperclip size={14} />
                                                <span>{(meeting.imageAttachments?.length || 0) + (meeting.pdfAttachments?.length || 0)} فایل</span>
                                            </div>
                                        )}
                                    </div>
                                    <div className="text-[10px] text-gray-500 dark:text-gray-400 font-medium">توسط: {meeting.createdBy}</div>
                                </div>

                                {/* Attachments Chips List */}
                                {((meeting.imageAttachments?.length || 0) + (meeting.pdfAttachments?.length || 0)) > 0 && (
                                    <div className="flex flex-wrap gap-1.5 pt-2 border-t border-gray-100/70 dark:border-white/5">
                                        {meeting.imageAttachments?.map((att, idx) => (
                                            <div key={`img-${idx}`} className="inline-flex items-center gap-1 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 rounded-lg px-2 py-1 border border-teal-200/60 dark:border-teal-800/50 text-[10px] font-bold max-w-full">
                                                <Image size={13} className="shrink-0 text-teal-600 dark:text-teal-400" />
                                                <button 
                                                    onClick={() => setPreviewAttachment({ isOpen: true, url: att.url, fileName: att.fileName })} 
                                                    className="hover:underline truncate max-w-[100px] text-right" 
                                                    title={`مشاهده تصویر: ${att.fileName}`}
                                                >
                                                    {att.fileName}
                                                </button>
                                                <div className="flex items-center gap-0.5 border-r border-teal-200 dark:border-teal-800/60 pr-1 mr-0.5 shrink-0">
                                                    <button 
                                                        onClick={(e) => { e.stopPropagation(); downloadAndOpenFile(att.url, att.fileName); }}
                                                        className="p-0.5 hover:bg-teal-200/60 dark:hover:bg-teal-800/60 rounded text-teal-700 dark:text-teal-300 transition-colors"
                                                        title="دانلود"
                                                    >
                                                        <Download size={12} />
                                                    </button>
                                                    <button 
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            openSendToChat({
                                                                fileUrl: att.url,
                                                                fileName: att.fileName,
                                                                title: `ارسال تصویر پیوست جلسه به گفتگو`,
                                                                defaultMessage: `📎 تصویر پیوست صورتجلسه شماره ${meeting.meetingNumber}: ${att.fileName}`
                                                            });
                                                        }}
                                                        className="p-0.5 hover:bg-emerald-200/60 dark:hover:bg-emerald-800/60 rounded text-emerald-700 dark:text-emerald-300 transition-colors"
                                                        title="ارسال به گفتگو"
                                                    >
                                                        <MessageSquare size={12} />
                                                    </button>
                                                </div>
                                            </div>
                                        ))}
                                        {meeting.pdfAttachments?.map((att, idx) => (
                                            <div key={`pdf-${idx}`} className="inline-flex items-center gap-1 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300 rounded-lg px-2 py-1 border border-rose-200/60 dark:border-rose-800/50 text-[10px] font-bold max-w-full">
                                                <FileText size={13} className="shrink-0 text-rose-600 dark:text-rose-400" />
                                                <button 
                                                    onClick={() => setPreviewAttachment({ isOpen: true, url: att.url, fileName: att.fileName })} 
                                                    className="hover:underline truncate max-w-[100px] text-right" 
                                                    title={`مشاهده سند PDF: ${att.fileName}`}
                                                >
                                                    {att.fileName}
                                                </button>
                                                <div className="flex items-center gap-0.5 border-r border-rose-200 dark:border-rose-800/60 pr-1 mr-0.5 shrink-0">
                                                    <button 
                                                        onClick={(e) => { e.stopPropagation(); downloadAndOpenFile(att.url, att.fileName); }}
                                                        className="p-0.5 hover:bg-rose-200/60 dark:hover:bg-rose-800/60 rounded text-rose-700 dark:text-rose-300 transition-colors"
                                                        title="دانلود"
                                                    >
                                                        <Download size={12} />
                                                    </button>
                                                    <button 
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            openSendToChat({
                                                                fileUrl: att.url,
                                                                fileName: att.fileName,
                                                                title: `ارسال سند PDF جلسه به گفتگو`,
                                                                defaultMessage: `📄 فایل PDF پیوست صورتجلسه شماره ${meeting.meetingNumber}: ${att.fileName}`
                                                            });
                                                        }}
                                                        className="p-0.5 hover:bg-emerald-200/60 dark:hover:bg-emerald-800/60 rounded text-emerald-700 dark:text-emerald-300 transition-colors"
                                                        title="ارسال به گفتگو"
                                                    >
                                                        <MessageSquare size={12} />
                                                    </button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                             </div>

                             {/* Dedicated Action Area */}
                             <div className="mt-4 pt-3 border-t border-gray-100 dark:border-white/10 flex flex-col gap-2.5">
                                {/* Primary Action Button (Approve / Sign / Send) */}
                                {((meeting.status === MeetingStatus.PENDING_APPROVAL || meeting.status === MeetingStatus.DRAFT) && isFactoryManager) ? (
                                    <button 
                                        onClick={() => handleFactoryManagerApprove(meeting)} 
                                        disabled={processingMeetingId === meeting.id}
                                        className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-xs font-black shadow-md shadow-emerald-500/20 active:scale-98 transition-all flex items-center justify-center gap-2 cursor-pointer"
                                    >
                                        {processingMeetingId === meeting.id ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle size={16} />}
                                        <span>{processingMeetingId === meeting.id ? 'در حال ثبت...' : 'تایید مدیر کارخانه'}</span>
                                    </button>
                                ) : (meeting.status === MeetingStatus.PENDING_CEO && isCeo) ? (
                                    <button 
                                        onClick={() => handleCeoFinalApprove(meeting)} 
                                        disabled={processingMeetingId === meeting.id}
                                        className="w-full py-2.5 px-4 bg-teal-600 hover:bg-teal-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-xs font-black shadow-md shadow-teal-500/20 active:scale-98 transition-all flex items-center justify-center gap-2 cursor-pointer"
                                    >
                                        {processingMeetingId === meeting.id ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle size={16} />}
                                        <span>{processingMeetingId === meeting.id ? 'در حال تایید...' : 'تایید و بایگانی مدیرعامل'}</span>
                                    </button>
                                ) : (meeting.status === MeetingStatus.PENDING_APPROVAL && 
                                     !isFactoryManager &&
                                     meeting.attendees.some(a => a.fullName === currentUser.fullName || a.username === currentUser.username) && 
                                     !meeting.approvals?.[currentUser.username]?.approved) ? (
                                    <button 
                                        onClick={() => handleSignMeeting(meeting)} 
                                        disabled={processingMeetingId === meeting.id}
                                        className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-xs font-black shadow-md shadow-emerald-500/20 active:scale-98 transition-all flex items-center justify-center gap-2 animate-pulse cursor-pointer"
                                    >
                                        {processingMeetingId === meeting.id ? <Loader2 size={16} className="animate-spin" /> : <UserCheck size={16} />}
                                        <span>{processingMeetingId === meeting.id ? 'در حال ثبت امضا...' : 'امضای صورتجلسه'}</span>
                                    </button>
                                ) : (canManage && meeting.status === MeetingStatus.DRAFT) ? (
                                    <button 
                                        onClick={() => handleStatusChange(meeting, MeetingStatus.PENDING_APPROVAL)} 
                                        disabled={processingMeetingId === meeting.id}
                                        className="w-full py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-xs font-black shadow-md shadow-indigo-500/20 active:scale-98 transition-all flex items-center justify-center gap-2 cursor-pointer"
                                    >
                                        {processingMeetingId === meeting.id ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                                        <span>{processingMeetingId === meeting.id ? 'در حال ارسال...' : 'ارسال جهت تایید'}</span>
                                    </button>
                                ) : (canManage && meeting.status === MeetingStatus.APPROVED) ? (
                                    <button 
                                        onClick={() => handleSendToGroup(meeting.id)} 
                                        className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-black shadow-md shadow-blue-500/20 active:scale-98 transition-all flex items-center justify-center gap-2 cursor-pointer"
                                    >
                                        <MessageSquare size={16} />
                                        <span>ارسال به گروه</span>
                                    </button>
                                ) : null}

                                {/* Secondary Toolbar */}
                                <div className="flex items-center justify-between gap-1">
                                    <div className="flex items-center gap-1">
                                        <button 
                                            onClick={() => setViewMeeting(meeting)} 
                                            className="p-2 hover:bg-blue-50 dark:hover:bg-blue-900/30 text-blue-600 dark:text-blue-400 rounded-xl transition-colors cursor-pointer" 
                                            title="مشاهده جزئیات"
                                        >
                                            <Eye size={18} />
                                        </button>
                                        <button 
                                            onClick={() => setShowPrintModal(meeting)} 
                                            className="p-2 hover:bg-emerald-50 dark:hover:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400 rounded-xl transition-colors cursor-pointer" 
                                            title="دریافت PDF و چاپ"
                                        >
                                            <Printer size={18} />
                                        </button>
                                        <button 
                                            onClick={() => {
                                                setNewCommentText('');
                                                setCommentMeetingId(meeting.id);
                                            }} 
                                            className="relative p-2 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 rounded-xl transition-colors cursor-pointer flex items-center gap-1" 
                                            title="نظرات و کامنت‌ها"
                                        >
                                            <MessageSquare size={18} />
                                            {(meeting.comments?.length || 0) > 0 && (
                                                <span className="text-[10px] font-black bg-indigo-600 text-white rounded-full min-w-[18px] h-[18px] px-1 flex items-center justify-center leading-none">
                                                    {meeting.comments!.length}
                                                </span>
                                            )}
                                        </button>
                                        <button 
                                            onClick={() => setShowPrintModal(meeting)} 
                                            className="p-2 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 rounded-xl transition-colors cursor-pointer" 
                                            title="ارسال صورتجلسه به گفتگو"
                                        >
                                            <Share2 size={17} />
                                        </button>
                                    </div>

                                    <div className="flex items-center gap-1">
                                        {canCreate && meeting.status === MeetingStatus.DRAFT && (
                                            <button 
                                                onClick={() => handleEditMeeting(meeting)} 
                                                className="p-2 hover:bg-amber-50 dark:hover:bg-amber-900/30 text-amber-600 dark:text-amber-400 rounded-xl transition-colors cursor-pointer" 
                                                title="ویرایش"
                                            >
                                                <Edit size={18} />
                                            </button>
                                        )}
                                        {canManage && (
                                            <button 
                                                onClick={() => handleDeleteMeeting(meeting.id)} 
                                                className="p-2 hover:bg-rose-50 dark:hover:bg-rose-900/30 text-rose-600 dark:text-rose-400 rounded-xl transition-colors cursor-pointer" 
                                                title="حذف"
                                            >
                                                <Trash2 size={18} />
                                            </button>
                                        )}
                                    </div>
                                </div>
                             </div>
                        </div>
                    ))}
                </div>

                {filteredMeetings.length === 0 && (
                    <div className="py-20 flex flex-col items-center justify-center text-gray-400">
                        <AlertCircle size={48} className="mb-4 opacity-20" />
                        <p className="font-bold">هیچ جلسه‌ای یافت نشد.</p>
                    </div>
                )}
            </div>
            
            {/* Create/Edit Modal */}
            {showModal && typeof document !== 'undefined' && createPortal(
                <div className="fixed inset-0 z-[99999] flex items-center justify-center p-2 sm:p-4 md:p-6 bg-black/75 backdrop-blur-md animate-fade-in">
                    <div className="bg-white dark:bg-gray-900 w-full max-h-[92vh] max-w-full md:max-w-5xl xl:max-w-6xl rounded-2xl md:rounded-3xl shadow-2xl overflow-hidden flex flex-col border border-gray-200 dark:border-white/10">
                        <div className="p-4 sm:p-6 border-b border-gray-100 dark:border-white/5 flex justify-between items-center bg-gray-50/50 dark:bg-black/20 shrink-0">
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-blue-100 dark:bg-blue-900/30 text-blue-600 rounded-xl">
                                    {editingMeeting ? <Edit size={20}/> : <PlusCircle size={20}/>}
                                </div>
                                <div>
                                    <h3 className="font-black text-gray-900 dark:text-gray-100 italic tracking-tight text-sm sm:text-base">
                                        {editingMeeting ? 'ویرایش صورتجلسه' : 'ثبت صورتجلسه جدید'}
                                    </h3>
                                    <p className="text-[10px] text-gray-400 font-bold">تمام اطلاعات را با دقت وارد کنید</p>
                                </div>
                            </div>
                            <button onClick={() => setShowModal(false)} className="p-2 hover:bg-gray-200 dark:hover:bg-gray-800 rounded-xl transition-colors">
                                <X size={20} className="text-gray-400" />
                            </button>
                        </div>

                        <div className="p-4 sm:p-6 overflow-y-auto flex-1 custom-scrollbar space-y-6">
                            {/* General Info */}
                            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                                <div className="space-y-1.5 focus-within:scale-[1.02] transition-transform">
                                    <div className="flex items-center justify-between">
                                        <label className="text-xs font-black text-gray-500 mr-2 flex items-center gap-1.5"><Calendar size={14} className="text-blue-500" /> شماره جلسه</label>
                                        {!editingMeeting && (
                                            <button
                                                type="button"
                                                onClick={handleRefreshNumber}
                                                disabled={isRefreshingNumber}
                                                className="text-[10px] text-blue-600 dark:text-blue-400 hover:text-blue-800 flex items-center gap-1 font-bold px-1.5 py-0.5 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors"
                                                title="بارگذاری مجدد شماره خودکار"
                                            >
                                                <RefreshCw size={11} className={isRefreshingNumber ? "animate-spin" : ""} />
                                                شماره بعدی
                                            </button>
                                        )}
                                    </div>
                                    <input
                                        type="text"
                                        className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-3 rounded-2xl text-sm font-bold outline-none focus:ring-2 focus:ring-blue-100 dark:focus:ring-blue-900/40 font-mono text-left"
                                        value={meetingForm.meetingNumber}
                                        onChange={e => setMeetingForm({...meetingForm, meetingNumber: e.target.value})}
                                        placeholder="مثلاً: M-1001"
                                    />
                                </div>
                                <div className="space-y-1.5 focus-within:scale-[1.02] transition-transform">
                                    <label className="text-xs font-black text-gray-500 mr-2 flex items-center gap-1.5"><Calendar size={14} className="text-blue-500" /> تاریخ برگزاری</label>
                                    <input
                                        type="date"
                                        className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-3 rounded-2xl text-sm font-bold outline-none focus:ring-2 focus:ring-blue-100 dark:focus:ring-blue-900/40 text-center dir-ltr"
                                        value={meetingForm.date}
                                        onChange={e => setMeetingForm({...meetingForm, date: e.target.value})}
                                    />
                                </div>
                                <div className="space-y-1.5 focus-within:scale-[1.02] transition-transform">
                                    <label className="text-xs font-black text-gray-500 mr-2 flex items-center gap-1.5"><Clock size={14} className="text-blue-500" /> ساعت برگزاری</label>
                                    <input
                                        type="time"
                                        className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-3 rounded-2xl text-sm font-bold outline-none focus:ring-2 focus:ring-blue-100 dark:focus:ring-blue-900/40 text-center dir-ltr"
                                        value={meetingForm.time}
                                        onChange={e => setMeetingForm({...meetingForm, time: e.target.value})}
                                    />
                                </div>
                                <div className="space-y-1.5 focus-within:scale-[1.02] transition-transform">
                                    <label className="text-xs font-black text-gray-500 mr-2 flex items-center gap-1.5"><MapPin size={14} className="text-blue-500" /> محل برگزاری</label>
                                    <input
                                        type="text"
                                        className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-3 rounded-2xl text-sm font-bold outline-none focus:ring-2 focus:ring-blue-100 dark:focus:ring-blue-900/40"
                                        value={meetingForm.location}
                                        onChange={e => setMeetingForm({...meetingForm, location: e.target.value})}
                                    />
                                </div>
                            </div>

                            {configuredMeetingCompanies.length > 0 && (
                                <div className="bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-900/40 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                    <div className="flex items-center gap-2 text-xs font-black text-emerald-800 dark:text-emerald-300">
                                        <Building2 size={16} className="shrink-0" />
                                        <span>شرکت مرتبط با صورتجلسه:</span>
                                    </div>
                                    {configuredMeetingCompanies.length > 1 ? (
                                        <select
                                            className="w-full sm:w-72 min-h-[40px] bg-white dark:bg-gray-800 border border-emerald-300 dark:border-emerald-700 rounded-xl px-3 py-2 text-xs font-bold text-gray-800 dark:text-gray-100 outline-none focus:ring-2 focus:ring-emerald-400"
                                            value={meetingForm.companyId || getDefaultMeetingCompany()?.id || ''}
                                            onChange={e => {
                                                const comp = configuredMeetingCompanies.find(c => c.id === e.target.value);
                                                setMeetingForm(prev => ({
                                                    ...prev,
                                                    companyId: comp?.id || '',
                                                    companyName: comp?.name || ''
                                                }));
                                            }}
                                        >
                                            {configuredMeetingCompanies.map(c => (
                                                <option key={c.id} value={c.id}>{c.name}</option>
                                            ))}
                                        </select>
                                    ) : (
                                        <span className="text-xs font-black text-emerald-900 dark:text-emerald-200 bg-white dark:bg-gray-800 px-3 py-1.5 rounded-xl border border-emerald-200 dark:border-emerald-800">
                                            {configuredMeetingCompanies[0].name}
                                        </span>
                                    )}
                                </div>
                            )}

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="space-y-1.5 focus-within:scale-[1.02] transition-transform">
                                    <label className="text-xs font-black text-gray-500 mr-2 flex items-center gap-1.5"><UserCheck size={14} className="text-blue-500" /> رئیس جلسه</label>
                                    <input
                                        type="text"
                                        className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-3 rounded-2xl text-sm font-bold outline-none focus:ring-2 focus:ring-blue-100 dark:focus:ring-blue-900/40"
                                        value={meetingForm.chairman}
                                        onChange={e => setMeetingForm({...meetingForm, chairman: e.target.value})}
                                    />
                                </div>
                                <div className="space-y-1.5 focus-within:scale-[1.02] transition-transform">
                                    <label className="text-xs font-black text-gray-500 mr-2 flex items-center gap-1.5"><UserCheck size={14} className="text-blue-500" /> دبیر جلسه</label>
                                    <input
                                        type="text"
                                        className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-3 rounded-2xl text-sm font-bold outline-none focus:ring-2 focus:ring-blue-100 dark:focus:ring-blue-900/40"
                                        value={meetingForm.secretary}
                                        onChange={e => setMeetingForm({...meetingForm, secretary: e.target.value})}
                                    />
                                </div>
                            </div>

                            {/* Attendees Section */}
                            <div className="space-y-4">
                                <div className="flex items-center justify-between">
                                    <label className="text-sm font-black text-gray-900 dark:text-gray-100 flex items-center gap-2"><Users size={18} className="text-blue-600" /> حاضرین جلسه</label>
                                    <button onClick={handleAddAttendee} className="text-[10px] font-black text-blue-600 bg-blue-50 dark:bg-blue-900/30 px-3 py-1.5 rounded-lg flex items-center gap-1 hover:bg-blue-100 transition-colors">
                                        <Plus size={14} /> افزودن عضو
                                    </button>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 relative pb-20">
                                    {meetingForm.attendees?.map((attendee, idx) => (
                                        <div key={idx} className={`flex items-center gap-2 bg-gray-50 dark:bg-black/20 p-2 rounded-2xl border border-gray-100 dark:border-white/5 group shadow-sm relative ${activeAttendeeIndex === idx ? 'z-[100]' : 'z-auto'}`}>
                                            <div className="flex-1 relative">
                                                <input
                                                    type="text"
                                                    placeholder="نام و نام خانوادگی (جستجو...)"
                                                    className="w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-2 rounded-xl text-xs font-bold outline-none"
                                                    value={attendee.fullName}
                                                    onChange={e => {
                                                        const newVal = e.target.value;
                                                        const newAttendees = [...(meetingForm.attendees || [])];
                                                        newAttendees[idx].fullName = newVal;
                                                        setMeetingForm({...meetingForm, attendees: newAttendees});
                                                        
                                                        // Show search results if typing
                                                        if (newVal.length > 1) {
                                                            setActiveAttendeeIndex(idx);
                                                        }
                                                    }}
                                                    onFocus={() => setActiveAttendeeIndex(idx)}
                                                    onBlur={() => { setTimeout(() => setActiveAttendeeIndex(null), 200); }}
                                                />
                                                {attendee.fullName && activeAttendeeIndex === idx && (
                                                    <div className="absolute top-full left-0 right-0 z-[1000] bg-white dark:bg-gray-800 border border-gray-200 dark:border-white/10 rounded-xl shadow-2xl mt-1 max-h-40 overflow-y-auto overflow-x-hidden animate-scale-in flex flex-col">
                                                        {users.filter(u => u.fullName.includes(attendee.fullName) || u.username.includes(attendee.fullName)).map(u => (
                                                            <button
                                                                key={u.id}
                                                                className="w-full p-2 text-right hover:bg-blue-50 dark:hover:bg-blue-900/20 text-[10px] font-bold border-b border-gray-50 dark:border-white/5 last:border-0 truncate"
                                                                onClick={() => {
                                                                    const newAttendees = [...(meetingForm.attendees || [])];
                                                                    const userRole = settings?.defaultMeetingAttendeesData?.find(d => d.username === u.username)?.role || u.role || 'عضو حاضر';
                                                                    
                                                                    newAttendees[idx] = { 
                                                                        fullName: u.fullName, 
                                                                        role: userRole, 
                                                                        isPresent: true,
                                                                        username: u.username 
                                                                    };
                                                                    
                                                                    // Update chairman/secretary if applicable
                                                                    const updates: Partial<MeetingMinutes> = { attendees: newAttendees };
                                                                    if (userRole === 'رئیس جلسه') updates.chairman = u.fullName;
                                                                    if (userRole === 'دبیر جلسه') updates.secretary = u.fullName;
                                                                    
                                                                    setMeetingForm(prev => ({...prev, ...updates}));
                                                                    setActiveAttendeeIndex(null);
                                                                }}
                                                            >
                                                                <div className="flex items-center gap-2">
                                                                    <div className="w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-900/30 flex items-center justify-center text-[10px] text-blue-600 shrink-0">
                                                                        {u.avatar ? <img src={u.avatar} className="w-full h-full object-cover rounded-full" alt={u.fullName}/> : u.fullName.charAt(0)}
                                                                    </div>
                                                                    <div className="flex flex-col text-right truncate">
                                                                        <span className="truncate">{u.fullName}</span>
                                                                        <span className="text-[8px] text-gray-400 font-normal truncate">@{u.username}</span>
                                                                    </div>
                                                                </div>
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                            
                                            {settings?.meetingRoles && settings.meetingRoles.length > 0 ? (
                                                <select
                                                    className="w-32 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-2 rounded-xl text-[10px] font-bold outline-none"
                                                    value={attendee.role}
                                                    onChange={e => {
                                                        const newVal = e.target.value;
                                                        const newAttendees = [...(meetingForm.attendees || [])];
                                                        newAttendees[idx].role = newVal;
                                                        
                                                        const updates: Partial<MeetingMinutes> = { attendees: newAttendees };
                                                        if (newVal === 'رئیس جلسه') updates.chairman = attendee.fullName;
                                                        if (newVal === 'دبیر جلسه') updates.secretary = attendee.fullName;
                                                        
                                                        setMeetingForm(prev => ({...prev, ...updates}));
                                                    }}
                                                >
                                                    <option value="">-- سمت --</option>
                                                    {settings.meetingRoles.map(r => <option key={r} value={r}>{r}</option>)}
                                                </select>
                                            ) : (
                                                <input
                                                    type="text"
                                                    placeholder="سمت"
                                                    className="w-32 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-2 rounded-xl text-xs font-bold outline-none"
                                                    value={attendee.role}
                                                    onChange={e => {
                                                        const newAttendees = [...(meetingForm.attendees || [])];
                                                        newAttendees[idx].role = e.target.value;
                                                        setMeetingForm({...meetingForm, attendees: newAttendees});
                                                    }}
                                                />
                                            )}
                                            <button onClick={() => {
                                                const newAttendees = [...(meetingForm.attendees || [])];
                                                newAttendees[idx].isPresent = !newAttendees[idx].isPresent;
                                                setMeetingForm({...meetingForm, attendees: newAttendees});
                                            }} className={`p-2 rounded-xl transition-all ${attendee.isPresent ? 'bg-emerald-100 text-emerald-600' : 'bg-rose-100 text-rose-600'}`} title={attendee.isPresent ? 'حاضر' : 'غایب'}>
                                                <UserCheck size={16} />
                                            </button>
                                            <button onClick={() => handleRemoveAttendee(idx)} className="p-2 text-gray-300 hover:text-rose-500 opacity-0 group-hover:opacity-100 transition-all">
                                                <X size={16} />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            {/* Guest Attendees */}
                            <div className="space-y-4">
                                <div className="flex items-center justify-between border-b dark:border-white/10 pb-2">
                                    <h3 className="font-bold text-gray-800 dark:text-gray-200 flex items-center gap-2"><UserCheck size={18} className="text-gray-500" /> مدعوین (بدون نیاز به کاربری)</h3>
                                </div>
                                <div className="flex flex-col gap-2">
                                    <input
                                        type="text"
                                        placeholder="نام مدعوین را بنویسید (با ویرگول یا اسپیس جدا کنید، در صورت مطابقت با کاربران، به لیست حاضرین اضافه می‌شوند)"
                                        className="w-full bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 p-3 rounded-2xl text-xs font-bold outline-none focus:bg-white dark:focus:bg-gray-800 transition-all focus:ring-2 ring-gray-200"
                                        value={guestInput}
                                        onChange={e => {
                                            const val = e.target.value;
                                            setGuestInput(val);
                                            
                                            // Parse the names
                                            const names = val.split(/[،,]/).map(v => v.trim()).filter(v => v !== '');
                                            
                                            const remainingGuests: string[] = [];
                                            let currentAttendees = [...(meetingForm.attendees || [])];
                                            let updated = false;
                                            
                                            names.forEach(name => {
                                                const matchedUser = users.find(u => u.fullName.trim() === name.trim());
                                                if (matchedUser) {
                                                    const exists = currentAttendees.some(a => a.username === matchedUser.username || a.fullName === matchedUser.fullName);
                                                    if (!exists) {
                                                        currentAttendees.push({
                                                            username: matchedUser.username,
                                                            fullName: matchedUser.fullName,
                                                            role: matchedUser.role || 'عضو حاضر',
                                                            isPresent: true
                                                        });
                                                        updated = true;
                                                    }
                                                } else {
                                                    remainingGuests.push(name);
                                                }
                                            });
                                            
                                            setMeetingForm(prev => ({
                                                ...prev,
                                                guestAttendees: remainingGuests,
                                                attendees: currentAttendees
                                            }));
                                        }}
                                        onBlur={() => {
                                            setGuestInput((meetingForm.guestAttendees || []).join('، '));
                                        }}
                                    />
                                    <span className="text-[10px] text-gray-500 font-bold pr-2">در صورتی که نام تایپ شده با یکی از کاربران سیستم همخوانی داشته باشد، سیستم وی را به صورت خودکار به لیست حاضرین با حق امضا اضافه می‌کند.</span>
                                </div>
                            </div>

                            {/* Meeting Items / Resolutions */}
                            <div className="space-y-4">
                                <div className="flex items-center justify-between">
                                    <label className="text-sm font-black text-gray-900 dark:text-gray-100 flex items-center gap-2"><CheckSquare size={18} className="text-blue-600" /> شرح صورتجلسه و مصوبات</label>
                                    <button onClick={handleAddItem} className="text-[10px] font-black text-blue-600 bg-blue-50 dark:bg-blue-900/30 px-3 py-1.5 rounded-lg flex items-center gap-1 hover:bg-blue-100 transition-colors">
                                        <Plus size={14} /> افزودن بند جدید
                                    </button>
                                </div>
                                <div className="space-y-3">
                                    {meetingForm.items?.map((item, idx) => (
                                        <div key={item.id} className="flex gap-3 bg-gray-50 dark:bg-black/20 p-3 rounded-2xl border border-gray-100 dark:border-white/5 relative group shadow-sm transition-all hover:bg-blue-50/30 dark:hover:bg-blue-900/10">
                                            <div className="w-8 h-8 bg-blue-600 text-white rounded-lg flex items-center justify-center font-black text-xs shrink-0 mt-1 shadow-md">
                                                {idx + 1}
                                            </div>
                                            <div className="flex-1 space-y-3">
                                                <textarea
                                                    placeholder="شرح مصوبه یا موضوع مطرح شده..."
                                                    className="w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-3 rounded-xl text-xs font-bold outline-none resize-none min-h-[60px]"
                                                    value={item.description}
                                                    onChange={e => {
                                                        const newItems = [...(meetingForm.items || [])];
                                                        newItems[idx].description = e.target.value;
                                                        setMeetingForm({...meetingForm, items: newItems});
                                                    }}
                                                />
                                                <div className="grid grid-cols-2 gap-3">
                                                    <div className="flex items-center gap-2 relative">
                                                        <span className="text-[10px] font-bold text-gray-400 shrink-0">مسئول اجرا:</span>
                                                        <div className="relative flex-1">
                                                            <input
                                                                type="text"
                                                                list={`user-suggestions-${idx}`}
                                                                className="w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-2 rounded-lg text-xs font-bold outline-none"
                                                                value={item.responsiblePerson}
                                                                onChange={e => {
                                                                    const newItems = [...(meetingForm.items || [])];
                                                                    newItems[idx].responsiblePerson = e.target.value;
                                                                    setMeetingForm({...meetingForm, items: newItems});
                                                                }}
                                                            />
                                                            <datalist id={`user-suggestions-${idx}`}>
                                                                {users.map(u => (
                                                                    <option key={u.id} value={u.fullName}>
                                                                        {u.role}
                                                                    </option>
                                                                ))}
                                                            </datalist>
                                                        </div>
                                                    </div>
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-[10px] font-bold text-gray-400 shrink-0">مدت زمان:</span>
                                                        <input
                                                            type="text"
                                                            className="flex-1 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-2 rounded-lg text-xs font-bold outline-none"
                                                            value={item.duration}
                                                            onChange={e => {
                                                                const newItems = [...(meetingForm.items || [])];
                                                                newItems[idx].duration = e.target.value;
                                                                setMeetingForm({...meetingForm, items: newItems});
                                                            }}
                                                        />
                                                    </div>
                                                </div>
                                            </div>
                                            <button onClick={() => handleRemoveItem(idx)} className="p-2 text-gray-300 hover:text-rose-500 self-start opacity-0 group-hover:opacity-100 transition-all">
                                                <Trash2 size={16} />
                                            </button>
                                        </div>
                                    ))}
                                    {(!meetingForm.items || meetingForm.items.length === 0) && (
                                        <div className="text-center py-6 border-2 border-dashed border-gray-100 dark:border-white/5 rounded-2xl text-gray-400 text-xs font-bold">
                                            هیچ مصوبه‌ای ثبت نشده است
                                        </div>
                                    )}
                                </div>
                            </div>
                            
                            {/* Attachments Section */}
                            <div className="space-y-4">
                                <label className="text-sm font-black text-gray-900 dark:text-gray-100 flex items-center gap-2">پیوست‌ها</label>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div className="border-2 border-dashed border-gray-200 dark:border-gray-700 p-4 rounded-2xl flex flex-col items-center justify-center text-center cursor-pointer hover:bg-gray-50/50 transition-colors relative">
                                        <label className="text-xs font-bold text-gray-500 mb-2 block cursor-pointer">تصاویر (عکس صورتجلسه و ...)</label>
                                        <input type="file" multiple accept="image/*" className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" onChange={async (e) => {
                                            if (e.target.files && e.target.files.length > 0) {
                                                await handleUploadFiles('image', e.target.files);
                                            }
                                        }} />
                                        <div className="text-[10px] text-gray-400 font-bold">برای انتخاب فایل تصویر کلیک کنید</div>
                                    </div>
                                    <div className="border-2 border-dashed border-gray-200 dark:border-gray-700 p-4 rounded-2xl flex flex-col items-center justify-center text-center cursor-pointer hover:bg-gray-50/50 transition-colors relative">
                                        <label className="text-xs font-bold text-gray-500 mb-2 block cursor-pointer">فایل‌های PDF</label>
                                        <input type="file" multiple accept=".pdf" className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" onChange={async (e) => {
                                            if (e.target.files && e.target.files.length > 0) {
                                                await handleUploadFiles('pdf', e.target.files);
                                            }
                                        }} />
                                        <div className="text-[10px] text-gray-400 font-bold">برای انتخاب فایل PDF کلیک کنید</div>
                                    </div>
                                </div>
                                
                                {/* Interactive Attachment List */}
                                <div className="space-y-2 mt-4">
                                    {((meetingForm.imageAttachments || []).length > 0 || (meetingForm.pdfAttachments || []).length > 0) && (
                                        <h4 className="text-xs font-black text-gray-500">فایل‌های پیوست شده:</h4>
                                    )}
                                    
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        {(meetingForm.imageAttachments || []).map((att, i) => (
                                            <div key={`img-${i}`} className="flex items-center justify-between bg-blue-50/50 dark:bg-blue-900/10 border border-blue-100 dark:border-blue-900/20 p-2.5 rounded-xl">
                                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                                    <span className="w-2 h-2 rounded-full bg-blue-500"></span>
                                                    <span className="text-[11px] font-bold text-blue-900 dark:text-blue-200 truncate" title={att.fileName}>{att.fileName}</span>
                                                </div>
                                                <div className="flex items-center gap-1 shrink-0 mr-2">
                                                    <button onClick={() => handleRenameAttachment('image', i)} className="text-[10px] font-black text-blue-600 hover:underline px-2 py-1 bg-white dark:bg-gray-800 rounded-lg shadow-sm border border-gray-100 dark:border-gray-700">ویرایش نام</button>
                                                    <button onClick={() => handleDeleteAttachment('image', i)} className="text-[10px] font-black text-rose-600 hover:underline px-2 py-1 bg-white dark:bg-gray-800 rounded-lg shadow-sm border border-gray-100 dark:border-gray-700">حذف</button>
                                                </div>
                                            </div>
                                        ))}
                                        
                                        {(meetingForm.pdfAttachments || []).map((att, i) => (
                                            <div key={`pdf-${i}`} className="flex items-center justify-between bg-red-50/50 dark:bg-red-900/10 border border-red-100 dark:border-red-900/20 p-2.5 rounded-xl">
                                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                                    <span className="w-2 h-2 rounded-full bg-red-500"></span>
                                                    <span className="text-[11px] font-bold text-red-900 dark:text-red-200 truncate" title={att.fileName}>{att.fileName}</span>
                                                </div>
                                                <div className="flex items-center gap-1 shrink-0 mr-2">
                                                    <button onClick={() => handleRenameAttachment('pdf', i)} className="text-[10px] font-black text-blue-600 hover:underline px-2 py-1 bg-white dark:bg-gray-800 rounded-lg shadow-sm border border-gray-100 dark:border-gray-700">ویرایش نام</button>
                                                    <button onClick={() => handleDeleteAttachment('pdf', i)} className="text-[10px] font-black text-rose-600 hover:underline px-2 py-1 bg-white dark:bg-gray-800 rounded-lg shadow-sm border border-gray-100 dark:border-gray-700">حذف</button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="p-6 border-t border-gray-100 dark:border-white/5 bg-gray-50/50 dark:bg-black/20 flex justify-between items-center">
                            <div className="flex items-center gap-3">
                                <label className="text-xs font-black text-gray-500 ml-2">وضعیت:</label>
                                <select
                                    className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl px-3 py-2 text-xs font-bold outline-none"
                                    value={meetingForm.status}
                                    onChange={e => setMeetingForm({...meetingForm, status: e.target.value as MeetingStatus})}
                                >
                                    {Object.values(MeetingStatus).map(s => <option key={s} value={s}>{s}</option>)}
                                </select>
                            </div>
                            <div className="flex gap-3">
                                <button
                                    onClick={() => setShowModal(false)}
                                    className="px-6 py-3 rounded-2xl text-sm font-black text-gray-600 hover:bg-gray-200 dark:hover:bg-gray-800 transition-all"
                                >
                                    انصراف
                                </button>
                                <button
                                    onClick={handleSaveMeeting}
                                    className="px-10 py-3 rounded-2xl text-sm font-black bg-blue-600 text-white shadow-lg shadow-blue-500/20 hover:bg-blue-700 transition-all active:scale-95 flex items-center gap-2"
                                >
                                    <Save size={18} />
                                    ذخیره صورتجلسه
                                </button>
                            </div>
                        </div>
                    </div>
                </div>,
                document.body
            )}
            {/* View/Approval Modal */}
            {viewMeeting && typeof document !== 'undefined' && createPortal(
                <div className="fixed inset-0 z-[99999] flex items-center justify-center p-2 sm:p-4 md:p-6 bg-black/80 backdrop-blur-md animate-fade-in">
                    <div className="bg-white text-gray-900 w-full max-w-5xl xl:max-w-6xl max-h-[94vh] rounded-2xl md:rounded-3xl shadow-2xl overflow-hidden flex flex-col border border-gray-300">
                        <div className="p-3 sm:p-4 px-4 sm:px-6 border-b border-gray-200 flex justify-between items-center bg-gray-100 shrink-0">
                            <div className="flex items-center gap-2 sm:gap-3">
                                <div className="p-1.5 sm:p-2 bg-emerald-100 text-emerald-700 rounded-xl">
                                    <Eye size={18} className="sm:w-5 sm:h-5"/>
                                </div>
                                <h3 className="font-black text-gray-900 italic tracking-tight uppercase text-xs sm:text-sm md:text-base">صورتجلسه شماره {viewMeeting.meetingNumber}</h3>
                            </div>
                            <div className="flex items-center gap-2">
                                <button onClick={() => { setShowPrintModal(viewMeeting); setViewMeeting(null); }} className="p-1.5 sm:p-2 hover:bg-gray-200 rounded-xl transition-colors text-blue-600 font-bold flex items-center gap-1.5 text-xs">
                                    <Printer size={16} className="sm:w-[18px] sm:h-[18px]" /> <span className="hidden sm:inline">چاپ</span>
                                </button>
                                <button onClick={() => { setShowPrintModal(viewMeeting); setViewMeeting(null); }} className="p-1.5 sm:p-2 hover:bg-emerald-50 rounded-xl transition-colors text-emerald-600 font-bold flex items-center gap-1.5 text-xs cursor-pointer" title="ارسال صورتجلسه به گفتگوی سازمانی">
                                    <MessageSquare size={16} className="sm:w-[18px] sm:h-[18px]" /> <span className="hidden sm:inline">ارسال به گفتگو</span>
                                </button>
                                <button onClick={() => setViewMeeting(null)} className="p-1.5 sm:p-2 hover:bg-gray-200 rounded-xl transition-colors text-gray-600">
                                    <X size={18} className="sm:w-5 sm:h-5" />
                                </button>
                            </div>
                        </div>

                        <div className="p-3 sm:p-6 md:p-8 overflow-y-auto flex-1 bg-gray-100 font-sans custom-scrollbar">
                            {/* Meeting Header Block - Solid White Paper */}
                            <div className="bg-white text-gray-900 border-2 sm:border-4 border-gray-900 p-4 sm:p-8 relative shadow-lg rounded-2xl max-w-4xl mx-auto space-y-6">
                                <div className="text-center space-y-1 sm:space-y-2 mb-4 sm:mb-8">
                                    <h1 className="text-xl sm:text-2xl md:text-3xl font-black text-gray-900">صورتجلسه</h1>
                                    {resolveMeetingCompanyName(viewMeeting) && (
                                        <div className="text-xs sm:text-sm font-bold text-gray-700">{resolveMeetingCompanyName(viewMeeting)}</div>
                                    )}
                                </div>

                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-4 md:gap-6 text-xs sm:text-sm mb-4 sm:mb-8 bg-gray-50 p-2.5 sm:p-4 rounded-xl border-2 border-gray-900">
                                    <div className="space-y-1">
                                        <div className="text-gray-500 font-bold text-[9px] sm:text-[10px]">شماره جلسه:</div>
                                        <div className="font-black underline decoration-2 underline-offset-4 text-gray-900">{viewMeeting.meetingNumber}</div>
                                    </div>
                                    <div className="space-y-1 text-center">
                                        <div className="text-gray-500 font-bold text-[9px] sm:text-[10px]">تاریخ برگزاری:</div>
                                        <div className="font-black underline decoration-2 underline-offset-4 font-mono text-gray-900">{viewMeeting.date}</div>
                                    </div>
                                    <div className="space-y-1 text-center">
                                        <div className="text-gray-500 font-bold text-[9px] sm:text-[10px]">ساعت برگزاری:</div>
                                        <div className="font-black underline decoration-2 underline-offset-4 font-mono text-gray-900">{viewMeeting.time}</div>
                                    </div>
                                    <div className="space-y-1 text-left">
                                        <div className="text-gray-500 font-bold text-[9px] sm:text-[10px]">محل برگزاری:</div>
                                        <div className="font-black underline decoration-2 underline-offset-4 text-gray-900">{viewMeeting.location}</div>
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-8 mb-4 sm:mb-8 pb-4 sm:pb-8 border-b-2 border-gray-900 text-xs sm:text-sm">
                                    <div className="flex gap-2">
                                        <span className="font-black whitespace-nowrap text-gray-900">رئیس جلسه:</span>
                                        <span className="text-gray-800 font-bold">{viewMeeting.chairman}</span>
                                    </div>
                                    <div className="flex gap-2">
                                        <span className="font-black whitespace-nowrap text-gray-900">دبیر جلسه:</span>
                                        <span className="text-gray-800 font-bold">{viewMeeting.secretary}</span>
                                    </div>
                                </div>

                                {/* Attendees Section */}
                                <div className="mb-6 sm:mb-10">
                                    <div className="bg-gray-900 text-white px-3 sm:px-4 py-1.5 sm:py-2 font-black text-xs sm:text-sm mb-3 sm:mb-4 rounded-t-lg">اعضای حاضر در جلسه</div>
                                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 sm:gap-3 p-1">
                                        {viewMeeting.attendees.filter(a => a.isPresent).map((a, i) => (
                                            <div key={i} className="flex flex-col p-2 sm:p-2.5 border-2 border-gray-900 rounded-lg bg-gray-50">
                                                <span className="font-black text-xs text-gray-900">{a.fullName}</span>
                                                <span className="text-[10px] text-gray-600 font-bold">{a.role}</span>
                                            </div>
                                        ))}
                                    </div>
                                    {viewMeeting.guestAttendees && viewMeeting.guestAttendees.length > 0 && (
                                        <div className="mt-3 px-2">
                                            <span className="text-[10px] sm:text-[11px] font-bold text-gray-700">مدعوین: </span>
                                            <span className="text-[10px] sm:text-[11px] font-black text-gray-900">{viewMeeting.guestAttendees.join('، ')}</span>
                                        </div>
                                    )}
                                </div>

                                {/* Items / Resolutions Section */}
                                <div className="mb-6 sm:mb-10">
                                    <div className="bg-gray-900 text-white px-3 sm:px-4 py-1.5 sm:py-2 font-black text-xs sm:text-sm mb-3 sm:mb-4 rounded-t-lg">شرح مصوبات و پیگیری‌ها</div>
                                    
                                    {/* Desktop Table View */}
                                    <div className="hidden sm:block w-full">
                                        <table className="w-full border-collapse border-2 border-gray-900 bg-white text-gray-900">
                                            <thead>
                                                <tr className="bg-gray-100 text-xs font-black text-gray-900">
                                                    <th className="border-2 border-gray-900 p-3 w-12 text-center">ردیف</th>
                                                    <th className="border-2 border-gray-900 p-3 text-right">شرح موضوع / مصوبه</th>
                                                    <th className="border-2 border-gray-900 p-3 w-32 text-center">مسئول اجرا</th>
                                                    <th className="border-2 border-gray-900 p-3 w-24 text-center">مهلت (روز)</th>
                                                </tr>
                                            </thead>
                                            <tbody className="text-xs font-bold text-gray-900">
                                                {viewMeeting.items.map((item, idx) => (
                                                    <tr key={item.id} className="hover:bg-gray-50">
                                                        <td className="border-2 border-gray-900 p-3 text-center">{idx + 1}</td>
                                                        <td className="border-2 border-gray-900 p-3 leading-relaxed">{item.description}</td>
                                                        <td className="border-2 border-gray-900 p-3 text-center">{item.responsiblePerson}</td>
                                                        <td className="border-2 border-gray-900 p-3 text-center">{item.duration}</td>
                                                    </tr>
                                                ))}
                                                {viewMeeting.items.length === 0 && (
                                                    <tr>
                                                        <td colSpan={4} className="border-2 border-gray-900 p-8 text-center text-gray-500 italic">موردی ثبت نشده است</td>
                                                    </tr>
                                                )}
                                            </tbody>
                                        </table>
                                    </div>

                                    {/* Mobile Cards View - No Horizontal Scroll */}
                                    <div className="block sm:hidden space-y-3">
                                        {viewMeeting.items.map((item, idx) => (
                                            <div key={item.id} className="border-2 border-gray-900 rounded-xl overflow-hidden bg-white text-gray-900 shadow-xs">
                                                <div className="bg-gray-100 p-2.5 border-b-2 border-gray-900 flex justify-between items-center text-xs font-black">
                                                    <span className="bg-gray-900 text-white px-2 py-0.5 rounded text-[10px]">ردیف {idx + 1}</span>
                                                    <div className="flex items-center gap-2 text-[10px] text-gray-700">
                                                        <span>مسئول: <strong className="text-gray-900">{item.responsiblePerson || '—'}</strong></span>
                                                        <span>|</span>
                                                        <span>مهلت: <strong className="text-gray-900">{item.duration ? `${item.duration} روز` : '—'}</strong></span>
                                                    </div>
                                                </div>
                                                <div className="p-3 text-xs font-bold leading-relaxed text-gray-900 whitespace-pre-wrap break-words">
                                                    {item.description}
                                                </div>
                                            </div>
                                        ))}
                                        {viewMeeting.items.length === 0 && (
                                            <div className="border-2 border-gray-900 p-6 text-center text-gray-500 text-xs italic rounded-xl bg-white">
                                                موردی ثبت نشده است
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* Approval/Signatures Section */}
                                <div>
                                    <div className="bg-gray-900 text-white px-3 sm:px-4 py-1.5 sm:py-2 font-black text-xs sm:text-sm mb-4 sm:mb-6 rounded-t-lg">تایید نهایی و امضاء الکترونیک اعضا</div>
                                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 sm:gap-4">
                                        {viewMeeting.attendees.filter(a => a.isPresent).map((a, i) => {
                                            const approvalKey = a.username || a.fullName;
                                            const isApproved = viewMeeting.approvals?.[approvalKey]?.approved;
                                            const isMe = (a.username === currentUser.username || a.fullName === currentUser.fullName);
                                            return (
                                                <div key={i} className="flex flex-col items-center gap-2 p-3 sm:p-4 border-2 border-gray-900 rounded-2xl bg-gray-50 text-gray-900 relative overflow-hidden group shadow-xs">
                                                    <span className="font-black text-[9px] text-gray-500 transition-colors uppercase tracking-tight">{a.role}</span>
                                                    <div className="h-14 sm:h-16 flex items-center justify-center italic font-black text-blue-900 opacity-90 scale-100 sm:scale-110">
                                                        {isApproved ? (
                                                            <div className="flex flex-col items-center">
                                                                <div className="w-10 h-10 sm:w-12 sm:h-12 bg-emerald-100 text-emerald-700 rounded-full flex items-center justify-center shadow-md mb-1 border border-emerald-600">
                                                                    <CheckCircle size={24} className="sm:w-7 sm:h-7" />
                                                                </div>
                                                                <div className="text-[8px] text-emerald-700 font-black">تایید شده</div>
                                                            </div>
                                                        ) : (
                                                            <div className="text-gray-400 flex flex-col items-center opacity-60">
                                                                <Loader2 size={24} className="animate-spin mb-1 opacity-40 sm:w-7 sm:h-7" />
                                                                <span className="text-[8px] font-black">در انتظار تایید</span>
                                                            </div>
                                                        )}
                                                    </div>
                                                    <span className="font-black text-xs z-10 text-center text-gray-900">{a.fullName}</span>
                                                    
                                                    {/* Desktop Hover Overlay */}
                                                    {isMe && !isApproved && canApprove && (
                                                        <>
                                                            <button 
                                                                onClick={() => handleSignMeeting(viewMeeting, approvalKey)}
                                                                className="hidden sm:flex absolute inset-0 bg-blue-600/90 text-white flex-col items-center justify-center opacity-0 group-hover:opacity-100 transition-all font-black cursor-pointer"
                                                            >
                                                                <CheckCircle size={32} className="mb-2" />
                                                                <span className="text-[10px]">تایید صورتجلسه</span>
                                                            </button>

                                                            {/* Mobile Direct Button */}
                                                            <button 
                                                                onClick={() => handleSignMeeting(viewMeeting, approvalKey)}
                                                                className="flex sm:hidden w-full py-1.5 bg-blue-600 text-white rounded-lg text-[10px] font-black items-center justify-center gap-1 active:scale-95 transition-all shadow-sm"
                                                            >
                                                                <CheckCircle size={14} />
                                                                <span>امضا کنید</span>
                                                            </button>
                                                        </>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                                
                                {((viewMeeting.imageAttachments && viewMeeting.imageAttachments.length > 0) || (viewMeeting.pdfAttachments && viewMeeting.pdfAttachments.length > 0) || ((viewMeeting as any).attachments && (viewMeeting as any).attachments.length > 0)) && (
                                    <div className="mt-8 pt-6 border-t border-gray-100 dark:border-white/5">
                                        <h3 className="font-bold text-gray-800 dark:text-gray-200 mb-4 flex items-center gap-2">
                                            <Paperclip size={20} className="text-amber-500" /> فایل‌های پیوست صورتجلسه
                                        </h3>
                                        <div className="flex flex-wrap gap-3">
                                            {viewMeeting.imageAttachments?.map((att, i) => (
                                                <div key={`img-${i}`} className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-2.5 rounded-xl flex items-center gap-3 hover:border-teal-300 dark:hover:border-teal-700 transition-colors shadow-sm">
                                                    <div 
                                                        onClick={() => setPreviewAttachment({ isOpen: true, url: att.url, fileName: att.fileName })}
                                                        className="w-10 h-10 bg-teal-50 dark:bg-teal-900/40 rounded-lg flex items-center justify-center text-teal-600 cursor-pointer shrink-0"
                                                    >
                                                        <Image size={20} />
                                                    </div>
                                                    <div 
                                                        onClick={() => setPreviewAttachment({ isOpen: true, url: att.url, fileName: att.fileName })}
                                                        className="flex flex-col items-start gap-0.5 cursor-pointer min-w-0"
                                                    >
                                                        <span className="text-xs font-bold text-gray-700 dark:text-gray-300 max-w-[140px] truncate" dir="ltr" title={att.fileName}>{att.fileName}</span>
                                                        <span className="text-[10px] text-teal-600 bg-teal-50 dark:bg-teal-900/30 px-2 py-0.5 rounded font-medium">مشاهده تصویر</span>
                                                    </div>
                                                    <button 
                                                        onClick={(e) => { e.stopPropagation(); downloadAndOpenFile(att.url, att.fileName); }}
                                                        className="p-1.5 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 hover:text-teal-600 rounded-lg transition-colors mr-1"
                                                        title="دانلود مستقیم تصویر"
                                                    >
                                                        <Download size={16} />
                                                    </button>
                                                </div>
                                            ))}
                                            {viewMeeting.pdfAttachments?.map((att, i) => (
                                                <div key={`pdf-${i}`} className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-2.5 rounded-xl flex items-center gap-3 hover:border-rose-300 dark:hover:border-rose-700 transition-colors shadow-sm">
                                                    <div 
                                                        onClick={() => setPreviewAttachment({ isOpen: true, url: att.url, fileName: att.fileName })}
                                                        className="w-10 h-10 bg-rose-50 dark:bg-rose-900/40 rounded-lg flex items-center justify-center text-rose-600 cursor-pointer shrink-0"
                                                    >
                                                        <FileText size={20} />
                                                    </div>
                                                    <div 
                                                        onClick={() => setPreviewAttachment({ isOpen: true, url: att.url, fileName: att.fileName })}
                                                        className="flex flex-col items-start gap-0.5 cursor-pointer min-w-0"
                                                    >
                                                        <span className="text-xs font-bold text-gray-700 dark:text-gray-300 max-w-[140px] truncate" dir="ltr" title={att.fileName}>{att.fileName}</span>
                                                        <span className="text-[10px] text-rose-600 bg-rose-50 dark:bg-rose-900/30 px-2 py-0.5 rounded font-medium">مشاهده سند PDF</span>
                                                    </div>
                                                    <button 
                                                        onClick={(e) => { e.stopPropagation(); downloadAndOpenFile(att.url, att.fileName); }}
                                                        className="p-1.5 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 hover:text-rose-600 rounded-lg transition-colors mr-1"
                                                        title="دانلود مستقیم PDF"
                                                    >
                                                        <Download size={16} />
                                                    </button>
                                                </div>
                                            ))}
                                            {(viewMeeting as any).attachments?.map((att: any, i: number) => (
                                                <div key={`leg-${i}`} className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-2.5 rounded-xl flex items-center gap-3 hover:border-gray-300 dark:hover:border-gray-700 transition-colors shadow-sm">
                                                    <div 
                                                        onClick={() => setPreviewAttachment({ isOpen: true, url: att.url || att.data, fileName: att.fileName })}
                                                        className="w-10 h-10 bg-gray-50 dark:bg-gray-900/40 rounded-lg flex items-center justify-center text-gray-600 cursor-pointer shrink-0"
                                                    >
                                                        <Paperclip size={20} />
                                                    </div>
                                                    <div 
                                                        onClick={() => setPreviewAttachment({ isOpen: true, url: att.url || att.data, fileName: att.fileName })}
                                                        className="flex flex-col items-start gap-0.5 cursor-pointer min-w-0"
                                                    >
                                                        <span className="text-xs font-bold text-gray-700 dark:text-gray-300 max-w-[140px] truncate" dir="ltr" title={att.fileName}>{att.fileName}</span>
                                                        <span className="text-[10px] text-gray-600 bg-gray-50 dark:bg-gray-900/30 px-2 py-0.5 rounded font-medium">مشاهده / دریافت</span>
                                                    </div>
                                                    <button 
                                                        onClick={(e) => { e.stopPropagation(); downloadAndOpenFile(att.url || att.data, att.fileName); }}
                                                        className="p-1.5 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 hover:text-gray-800 dark:hover:text-gray-200 rounded-lg transition-colors mr-1"
                                                        title="دانلود مستقیم"
                                                    >
                                                        <Download size={16} />
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                {/* Comments and Discussion Section */}
                                <div className="mt-8 pt-6 border-t border-gray-100 dark:border-white/5">
                                    <h3 className="font-bold text-gray-800 dark:text-gray-200 mb-4 flex items-center gap-2">
                                        <MessageSquare size={20} className="text-blue-500" /> نظرات و گفتگو پیرامون صورتجلسه
                                    </h3>
                                    
                                    {/* Comments List */}
                                    <div className="space-y-3 mb-6 max-h-60 overflow-y-auto pr-2">
                                        {(!viewMeeting.comments || viewMeeting.comments.length === 0) ? (
                                            <div className="text-center py-6 text-gray-400 text-xs font-bold bg-gray-50/50 dark:bg-black/5 rounded-2xl border border-dashed border-gray-100 dark:border-white/5">
                                                نظری برای این صورتجلسه ثبت نشده است. اولین نظر را شما بنویسید!
                                            </div>
                                        ) : (
                                            viewMeeting.comments.map((c) => (
                                                <div key={c.id} className="bg-gray-50 dark:bg-black/20 p-3.5 rounded-2xl border border-gray-100 dark:border-white/5 flex gap-3 relative group">
                                                    <div className="w-8 h-8 rounded-full bg-blue-100 dark:bg-blue-900/30 text-blue-600 flex items-center justify-center font-black text-xs shrink-0">
                                                        {c.fullName.charAt(0)}
                                                    </div>
                                                    <div className="flex-1 min-w-0">
                                                        <div className="flex items-center justify-between mb-1">
                                                            <span className="font-black text-xs text-gray-800 dark:text-gray-200">{c.fullName}</span>
                                                            <span className="text-[9px] text-gray-400 font-bold font-mono">
                                                                {new Date(c.timestamp).toLocaleDateString('fa-IR')} | {new Date(c.timestamp).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })}
                                                            </span>
                                                        </div>
                                                        <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed font-medium break-words">{c.text}</p>
                                                    </div>
                                                    
                                                    {/* Trash button for creator of comment or admin */}
                                                    {(c.username === currentUser.username || currentUser.role === UserRole.ADMIN) && (
                                                        <button 
                                                            onClick={() => handleDeleteComment(c.id, viewMeeting)}
                                                            className="absolute top-2 left-2 p-1 text-gray-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/20 rounded transition-all sm:opacity-0 sm:group-hover:opacity-100"
                                                        >
                                                            <Trash2 size={13} />
                                                        </button>
                                                    )}
                                                </div>
                                            ))
                                        )}
                                    </div>

                                    {/* New Comment Form */}
                                    <div className="flex gap-2">
                                        <input
                                            type="text"
                                            placeholder="دیدگاه یا پیام خود را بنویسید..."
                                            className="flex-1 bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 px-4 py-2.5 rounded-2xl text-xs font-bold outline-none focus:bg-white dark:focus:bg-gray-800 transition-all focus:ring-2 ring-blue-100"
                                            value={newCommentText}
                                            onChange={e => setNewCommentText(e.target.value)}
                                            onKeyDown={e => {
                                                if (e.key === 'Enter') {
                                                    handleAddComment(viewMeeting);
                                                }
                                            }}
                                        />
                                        <button
                                            onClick={() => handleAddComment(viewMeeting)}
                                            disabled={submittingComment || !newCommentText.trim()}
                                            className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-5 py-2.5 rounded-2xl text-xs font-black transition-all active:scale-95 flex items-center gap-1.5 shrink-0 cursor-pointer"
                                        >
                                            <Send size={14} /> ثبت نظر
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="p-4 sm:p-5 border-t border-gray-200 bg-gray-50 flex flex-col sm:flex-row justify-between items-center gap-4 shrink-0">
                            <div className="flex flex-wrap gap-2 sm:gap-3 w-full sm:w-auto">
                                {viewMeeting.status === MeetingStatus.DRAFT && (
                                    <button onClick={() => handleSendAnnouncement(viewMeeting)} className="flex-1 sm:flex-none px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black flex items-center justify-center gap-2 shadow-sm transition-all active:scale-95">
                                        <Send size={16} /> ارسال اعلان برگزاری
                                    </button>
                                )}
                                {(viewMeeting.status === MeetingStatus.DRAFT || viewMeeting.status === MeetingStatus.PENDING_APPROVAL) && isFactoryManager && (
                                    <button 
                                        onClick={() => handleFactoryManagerApprove(viewMeeting)} 
                                        disabled={processingMeetingId === viewMeeting.id}
                                        className="flex-1 sm:flex-none px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-xs font-black flex items-center justify-center gap-2 shadow-sm transition-all active:scale-95 cursor-pointer"
                                    >
                                        {processingMeetingId === viewMeeting.id ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle size={16} />}
                                        <span>{processingMeetingId === viewMeeting.id ? 'در حال ثبت تایید...' : 'تایید مدیر کارخانه (ارسال اتومات)'}</span>
                                    </button>
                                )}
                                {viewMeeting.status === MeetingStatus.PENDING_CEO && (currentUser.role === UserRole.CEO || currentUser.role === 'ceo' || currentUser.role === UserRole.ADMIN) && (
                                    <button 
                                        onClick={() => handleCeoFinalApprove(viewMeeting)} 
                                        disabled={processingMeetingId === viewMeeting.id}
                                        className="flex-1 sm:flex-none px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-xs font-black flex items-center justify-center gap-2 shadow-sm transition-all active:scale-95 cursor-pointer"
                                    >
                                        {processingMeetingId === viewMeeting.id ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle size={16} />}
                                        <span>{processingMeetingId === viewMeeting.id ? 'در حال تایید...' : 'تایید نهایی و بایگانی مدیرعامل'}</span>
                                    </button>
                                )}
                                {viewMeeting.status === MeetingStatus.APPROVED && (
                                    <button onClick={() => handleSendMinutes(viewMeeting)} className="flex-1 sm:flex-none px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-black flex items-center justify-center gap-2 shadow-sm transition-all active:scale-95">
                                        <MessageSquare size={16} /> ارسال به گروه تولید
                                    </button>
                                )}
                            </div>
                            <div className="w-full sm:w-auto shrink-0">
                                <button onClick={() => setViewMeeting(null)} className="w-full sm:w-auto px-6 py-2.5 rounded-xl text-xs font-black bg-gray-200 hover:bg-gray-300 text-gray-800 transition-all active:scale-95">بستن پنجره</button>
                            </div>
                        </div>
                    </div>
                </div>,
                document.body
            )}
            {/* Direct Quick Comments Modal (from card comment icon) */}
            {commentMeeting && typeof document !== 'undefined' && createPortal(
                <div
                    className="fixed inset-0 z-[99999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-sm animate-fade-in"
                    onClick={() => setCommentMeetingId(null)}
                >
                    <div
                        className="bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 w-full sm:max-w-xl max-h-[88vh] sm:max-h-[82vh] rounded-t-3xl sm:rounded-3xl shadow-2xl border border-gray-200 dark:border-white/10 flex flex-col overflow-hidden"
                        onClick={e => e.stopPropagation()}
                    >
                        <div className="px-4 sm:px-5 py-3.5 border-b border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-black/30 flex items-center justify-between gap-2 shrink-0">
                            <div className="flex items-center gap-2.5 min-w-0">
                                <div className="w-9 h-9 rounded-xl bg-indigo-100 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                                    <MessageSquare size={18} />
                                </div>
                                <div className="min-w-0">
                                    <h3 className="font-black text-sm truncate">نظرات صورتجلسه شماره {commentMeeting.meetingNumber}</h3>
                                    <p className="text-[11px] text-gray-500 dark:text-gray-400 font-bold truncate">
                                        {resolveMeetingCompanyName(commentMeeting) ? `${resolveMeetingCompanyName(commentMeeting)} • ` : ''}{commentMeeting.date}
                                    </p>
                                </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                    type="button"
                                    onClick={() => {
                                        const m = commentMeeting;
                                        setCommentMeetingId(null);
                                        setViewMeeting(m);
                                    }}
                                    className="px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 hover:bg-blue-100 transition-colors flex items-center gap-1 cursor-pointer"
                                    title="مشاهده متن کامل صورتجلسه"
                                >
                                    <Eye size={14} />
                                    <span className="hidden sm:inline">مشاهده متن</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setCommentMeetingId(null)}
                                    className="p-2 hover:bg-gray-200 dark:hover:bg-gray-800 rounded-xl transition-colors text-gray-500 cursor-pointer"
                                    title="بستن"
                                >
                                    <X size={18} />
                                </button>
                            </div>
                        </div>

                        <div className="flex-1 overflow-y-auto p-4 space-y-3 custom-scrollbar">
                            {(!commentMeeting.comments || commentMeeting.comments.length === 0) ? (
                                <div className="text-center py-10 px-4 text-gray-400 text-xs font-bold bg-gray-50/70 dark:bg-black/20 rounded-2xl border border-dashed border-gray-200 dark:border-white/10">
                                    هنوز نظری برای این صورتجلسه ثبت نشده است. اولین دیدگاه را بنویسید!
                                </div>
                            ) : (
                                commentMeeting.comments.map((c) => (
                                    <div key={c.id} className="bg-gray-50 dark:bg-gray-800/70 p-3.5 rounded-2xl border border-gray-100 dark:border-white/10 flex gap-3 relative group">
                                        <div className="w-8 h-8 rounded-full bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 flex items-center justify-center font-black text-xs shrink-0">
                                            {(c.fullName || '?').charAt(0)}
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center justify-between gap-2 mb-1">
                                                <span className="font-black text-xs text-gray-800 dark:text-gray-100 truncate">{c.fullName}</span>
                                                <span className="text-[10px] text-gray-400 font-bold font-mono shrink-0">
                                                    {new Date(c.timestamp).toLocaleDateString('fa-IR')} | {new Date(c.timestamp).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })}
                                                </span>
                                            </div>
                                            <p className="text-xs text-gray-700 dark:text-gray-200 leading-relaxed font-medium break-words whitespace-pre-wrap">{c.text}</p>
                                        </div>
                                        {(c.username === currentUser.username || currentUser.role === UserRole.ADMIN) && (
                                            <button
                                                type="button"
                                                onClick={() => handleDeleteComment(c.id, commentMeeting)}
                                                className="p-1.5 text-gray-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg transition-colors self-start cursor-pointer"
                                                title="حذف نظر"
                                            >
                                                <Trash2 size={14} />
                                            </button>
                                        )}
                                    </div>
                                ))
                            )}
                        </div>

                        <div className="p-3 sm:p-4 border-t border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-black/30 shrink-0 safe-bottom">
                            <div className="flex gap-2">
                                <input
                                    ref={commentInputRef}
                                    type="text"
                                    placeholder="دیدگاه یا پیام خود را بنویسید..."
                                    className="flex-1 min-h-[44px] bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-bold outline-none focus:ring-2 focus:ring-indigo-500 transition-all"
                                    value={newCommentText}
                                    onChange={e => setNewCommentText(e.target.value)}
                                    onKeyDown={e => {
                                        if (e.key === 'Enter' && !e.shiftKey) {
                                            e.preventDefault();
                                            handleAddComment(commentMeeting);
                                        }
                                    }}
                                />
                                <button
                                    type="button"
                                    onClick={() => handleAddComment(commentMeeting)}
                                    disabled={submittingComment || !newCommentText.trim()}
                                    className="min-h-[44px] bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-4 sm:px-5 rounded-2xl text-xs font-black transition-all active:scale-95 flex items-center gap-1.5 shrink-0 cursor-pointer shadow-sm"
                                >
                                    {submittingComment ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                                    <span>ثبت نظر</span>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Non-blocking Floating Toast Notification */}
            {toast && typeof document !== 'undefined' && createPortal(
                <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[100000] w-[92vw] max-w-md pointer-events-none animate-fade-in">
                    <div className={`px-4 py-3 rounded-2xl shadow-2xl border text-xs sm:text-sm font-bold flex items-center justify-between gap-3 pointer-events-auto ${
                        toast.type === 'error'
                            ? 'bg-rose-600 text-white border-rose-500'
                            : toast.type === 'info'
                                ? 'bg-slate-800 text-white border-slate-700'
                                : 'bg-emerald-600 text-white border-emerald-500'
                    }`}>
                        <span className="leading-relaxed">{toast.text}</span>
                        <button type="button" onClick={() => setToast(null)} className="p-1 hover:bg-white/20 rounded-lg shrink-0 cursor-pointer">
                            <X size={15} />
                        </button>
                    </div>
                </div>,
                document.body
            )}

            {showPrintModal && (
                <PrintMeeting
                    meeting={showPrintModal}
                    companyName={resolveMeetingCompanyName(showPrintModal)}
                    onClose={() => setShowPrintModal(null)}
                />
            )}
            {previewAttachment?.isOpen && (
                <FileViewerModal
                    isOpen={previewAttachment.isOpen}
                    onClose={() => setPreviewAttachment(null)}
                    fileUrl={previewAttachment.url}
                    fileName={previewAttachment.fileName}
                />
            )}
        </div>
    );
};

export default MeetingModule;
