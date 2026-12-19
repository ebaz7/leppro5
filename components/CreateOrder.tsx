
import React, { useState, useEffect } from 'react';
import { PaymentMethod, OrderStatus, PaymentOrder, PaymentDetail, SystemSettings, UserRole, CompanyBank } from '../types';
import { saveOrder, getNextTrackingNumber, uploadFile, getSettings, saveSettings } from '../services/storageService';
import { enhanceDescription } from '../services/geminiService';
import { apiCall } from '../services/apiService';
import { jalaliToGregorian, getCurrentShamsiDate, formatCurrency, generateUUID, normalizeInputNumber, formatNumberString, deformatNumberString, formatDate } from '../constants';
import { Wand2, Save, Loader2, Plus, Trash2, Paperclip, X, Hash, UploadCloud, Building2, BrainCircuit, AlertTriangle, Calendar, Landmark, CreditCard, Edit, ArrowRightLeft, MapPin, RefreshCcw, Sparkles, Mic, Square } from 'lucide-react';
import { getDisplayFileName } from '../utils/fileNameUtils';
import { getUsers } from '../services/authService';
import { FileViewerModal } from './FileViewerModal';
import { OfflinePaymentVoicePanel, VoiceApplyResult } from './OfflinePaymentVoicePanel';
import { ParsedPaymentCommand } from '../utils/persianPaymentVoiceParser';
import { requestAndAcquireMicrophoneStream, stopMediaStreamTracks } from '../utils/microphonePermission';

interface CreateOrderProps {
  onSuccess: () => void;
  currentUser: any;
}

const MONTHS = [ 'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند' ];

const CreateOrder: React.FC<CreateOrderProps> = ({ onSuccess, currentUser }) => {
  const currentShamsi = getCurrentShamsiDate();
  const [shamsiDate, setShamsiDate] = useState({ year: currentShamsi.year, month: currentShamsi.month, day: currentShamsi.day });
  const [formData, setFormData] = useState({ payee: '', description: '', });
  const [trackingNumber, setTrackingNumber] = useState<string>('');
  const [loadingNum, setLoadingNum] = useState(false); 
  const [payingCompany, setPayingCompany] = useState('');
  
  const [availableCompanies, setAvailableCompanies] = useState<string[]>([]);
  const [availableBanks, setAvailableBanks] = useState<string[]>([]); 
  const [paymentLines, setPaymentLines] = useState<PaymentDetail[]>([]);
  
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<{ url: string; fileName: string } | null>(null);

  const [newLine, setNewLine] = useState<{ 
      method: PaymentMethod; 
      amount: string; 
      chequeNumber: string; 
      bankName: string; 
      description: string; 
      chequeDate: {y:number, m:number, d:number};
      sheba: string;
      recipientBank: string;
      paymentId: string;
      destinationAccount: string;
      destinationOwner: string;
      destinationBranch: string; 
  }>({ 
      method: PaymentMethod.TRANSFER, 
      amount: '', 
      chequeNumber: '', 
      bankName: '', 
      description: '',
      chequeDate: { year: currentShamsi.year, month: currentShamsi.month, day: currentShamsi.day } as any,
      sheba: '',
      recipientBank: '',
      paymentId: '',
      destinationAccount: '',
      destinationOwner: '',
      destinationBranch: ''
  });
  const [attachments, setAttachments] = useState<{ fileName: string, data: string }[]>([]);
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisResult, setAnalysisResult] = useState<{score: number, recommendation: string, reasons: string[]} | null>(null);
  const [uploading, setUploading] = useState(false);
  
  const [settings, setSettings] = useState<SystemSettings | null>(null);

  const [showAddBankModal, setShowAddBankModal] = useState(false);
  const [newBankName, setNewBankName] = useState('');
  const [newBankAccount, setNewBankAccount] = useState('');

  // Offline voice dictation for payment description
  const [descRecording, setDescRecording] = useState(false);
  const [descTranscribing, setDescTranscribing] = useState(false);
  const descRecorderRef = React.useRef<MediaRecorder | null>(null);
  const descStreamRef = React.useRef<MediaStream | null>(null);
  const descChunksRef = React.useRef<Blob[]>([]);
  const descRequestingRef = React.useRef<boolean>(false);
  const [lastVoiceLineId, setLastVoiceLineId] = useState<string | null>(null);
  const [voiceFocusTrigger, setVoiceFocusTrigger] = useState(0);

  useEffect(() => {
      return () => {
          if (descStreamRef.current) {
              stopMediaStreamTracks(descStreamRef.current);
              descStreamRef.current = null;
          }
      };
  }, []);

  const handleToggleDescDictation = async () => {
      if (descTranscribing || descRequestingRef.current) return;
      if (descRecording && descRecorderRef.current && descRecorderRef.current.state !== 'inactive') {
          try {
              descRecorderRef.current.stop();
          } catch {
              if (descStreamRef.current) {
                  stopMediaStreamTracks(descStreamRef.current);
                  descStreamRef.current = null;
              }
          }
          setDescRecording(false);
          return;
      }
      descRequestingRef.current = true;
      let stream: MediaStream | null = null;
      try {
          const acquired = await requestAndAcquireMicrophoneStream();
          stream = acquired?.stream || null;
          if (!stream) {
              alert('دسترسی به میکروفون برقرار نشد.');
              return;
          }
          if (typeof MediaRecorder === 'undefined') {
              stopMediaStreamTracks(stream);
              stream = null;
              alert('مرورگر این دستگاه از ضبط صدا پشتیبانی نمی‌کند.');
              return;
          }
          descStreamRef.current = stream;
          descChunksRef.current = [];
          const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/aac'];
          let recorder: MediaRecorder | null = null;
          let usedMime = '';
          if (typeof MediaRecorder.isTypeSupported === 'function') {
              for (const candidate of mimeCandidates) {
                  if (MediaRecorder.isTypeSupported(candidate)) {
                      try {
                          recorder = new MediaRecorder(stream, { mimeType: candidate });
                          usedMime = recorder.mimeType || candidate;
                          break;
                      } catch {}
                  }
              }
          }
          if (!recorder) {
              recorder = new MediaRecorder(stream);
              usedMime = recorder.mimeType || 'audio/webm';
          }
          recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) descChunksRef.current.push(e.data); };
          recorder.onerror = () => {
              if (descStreamRef.current) {
                  stopMediaStreamTracks(descStreamRef.current);
                  descStreamRef.current = null;
              }
              descRecorderRef.current = null;
              setDescRecording(false);
              alert('خطا در ضبط صدا رخ داد؛ لطفاً دوباره تلاش کنید.');
          };
          recorder.onstop = async () => {
              const finalMime = recorder?.mimeType || usedMime || 'audio/webm';
              if (descStreamRef.current) {
                  stopMediaStreamTracks(descStreamRef.current);
                  descStreamRef.current = null;
              }
              descRecorderRef.current = null;
              const blob = new Blob(descChunksRef.current, { type: finalMime });
              descChunksRef.current = [];
              if (blob.size < 200) return;
              setDescTranscribing(true);
              try {
                  const base64: string = await new Promise((resolve, reject) => {
                      const reader = new FileReader();
                      reader.onloadend = () => resolve(String(reader.result || ''));
                      reader.onerror = () => reject(new Error('خطا در خواندن صدا'));
                      reader.readAsDataURL(blob);
                  });
                  const res: any = await apiCall('/api/stt/transcribe-audio', 'POST', { audioBase64: base64, mimeType: finalMime, domain: 'payment' }, 0);
                  if (res?.success && res.transcript) {
                      const txt = String(res.transcript).trim();
                      setFormData(prev => ({
                          ...prev,
                          description: prev.description ? `${prev.description} ${txt}` : txt
                      }));
                  } else {
                      alert(res?.error || 'مدل آفلاین تبدیل گفتار به متن روی سرور فعال نیست.');
                  }
              } catch (err: any) {
                  alert(err?.message || 'خطا در تبدیل آفلاین صدا به متن');
              } finally {
                  setDescTranscribing(false);
              }
          };
          descRecorderRef.current = recorder;
          recorder.start();
          setDescRecording(true);
      } catch (err: any) {
          if (stream) stopMediaStreamTracks(stream);
          if (descStreamRef.current) {
              stopMediaStreamTracks(descStreamRef.current);
              descStreamRef.current = null;
          }
          descRecorderRef.current = null;
          setDescRecording(false);
          alert(err?.details?.message || err?.userMessage || err?.message || 'دسترسی به میکروفون برقرار نشد.');
      } finally {
          descRequestingRef.current = false;
      }
  };

  const voiceTargetLineId = editingLineId && paymentLines.some(p => p.id === editingLineId)
      ? editingLineId
      : lastVoiceLineId && paymentLines.some(p => p.id === lastVoiceLineId)
          ? lastVoiceLineId
          : paymentLines.length > 0
              ? paymentLines[paymentLines.length - 1].id
              : null;
  const voiceTargetIndex = voiceTargetLineId ? paymentLines.findIndex(p => p.id === voiceTargetLineId) : -1;
  const voiceTargetLine = voiceTargetIndex >= 0 ? paymentLines[voiceTargetIndex] : null;
  const voiceTargetSummary = voiceTargetLine
      ? [
            voiceTargetLine.method,
            formatCurrency(voiceTargetLine.amount),
            voiceTargetLine.bankName || ''
        ].filter(Boolean).join(' • ')
      : '';

  const getDraftChequeDateStr = () => {
      const cd = newLine.chequeDate as any;
      const y = cd?.year || cd?.y || currentShamsi.year;
      const m = cd?.month || cd?.m || currentShamsi.month;
      const d = cd?.day || cd?.d || currentShamsi.day;
      return `${y}/${m}/${d}`;
  };

  const handleApplyParsedVoiceCommand = (
      parsed: ParsedPaymentCommand,
      mode: 'replace' | 'append' = 'append'
  ): VoiceApplyResult => {
      const isReplace = mode === 'replace';

      // Update paying company when explicitly mentioned (in append mode, only fill if empty so existing order isn't accidentally reset)
      if (parsed.payingCompany && settings && parsed.payingCompany !== payingCompany && (isReplace || !payingCompany)) {
          setPayingCompany(parsed.payingCompany);
          updateBanksForCompany(parsed.payingCompany, settings);
          fetchNextNumber(parsed.payingCompany);
      }

      // Update header payee/description cleanly without clobbering untouched fields
      if (parsed.payee || parsed.description) {
          setFormData(prev => ({
              ...prev,
              payee: isReplace ? (parsed.payee || prev.payee) : (prev.payee || parsed.payee || ''),
              description: isReplace ? (parsed.description || prev.description) : (prev.description || parsed.description || '')
          }));
      }

      // Replace mode: update the targeted existing payment row in-place (zero duplicate rows!)
      if (isReplace && voiceTargetLineId && voiceTargetIndex >= 0) {
          const existing = paymentLines[voiceTargetIndex];
          const nextMethod = parsed.method || existing.method;
          const nextAmount = parsed.amountRials || existing.amount;
          const nextBank = parsed.sourceBank || existing.bankName;
          const nextCheque = parsed.chequeNumber || existing.chequeNumber;
          const nextSheba = parsed.sheba || existing.sheba;
          const nextDesc = parsed.description || existing.description;
          const needsSheba = nextMethod === PaymentMethod.SHEBA || nextMethod === PaymentMethod.SATNA || nextMethod === PaymentMethod.PAYA;

          const updatedLine: PaymentDetail = {
              ...existing,
              method: nextMethod,
              amount: nextAmount,
              bankName: nextBank || undefined,
              description: nextDesc || undefined,
              chequeNumber: nextMethod === PaymentMethod.CHEQUE ? nextCheque : undefined,
              chequeDate: nextMethod === PaymentMethod.CHEQUE ? (existing.chequeDate || getDraftChequeDateStr()) : undefined,
              sheba: needsSheba && nextSheba ? nextSheba.replace(/\D/g, '') : undefined
          };

          setPaymentLines(prev => prev.map(p => (p.id === voiceTargetLineId ? updatedLine : p)));
          setLastVoiceLineId(voiceTargetLineId);
          return { action: 'updated', lineNumber: voiceTargetIndex + 1 };
      }

      // Append mode (or first row): add a new payment row inside the same payment order
      const targetMethod = parsed.method || newLine.method || PaymentMethod.TRANSFER;
      const targetAmountStr = parsed.amountRials ? String(parsed.amountRials) : newLine.amount;
      const targetBank = parsed.sourceBank || newLine.bankName;
      const targetCheque = parsed.chequeNumber || newLine.chequeNumber;
      const targetSheba = parsed.sheba || newLine.sheba;
      const targetDesc = parsed.description || newLine.description;

      const updatedDraft = {
          ...newLine,
          method: targetMethod,
          amount: targetAmountStr,
          bankName: targetBank,
          chequeNumber: targetCheque,
          sheba: targetSheba,
          description: targetDesc
      };

      const needsSheba = targetMethod === PaymentMethod.SHEBA || targetMethod === PaymentMethod.SATNA || targetMethod === PaymentMethod.PAYA;
      const hasValidSheba = targetSheba.replace(/\D/g, '').length === 24;

      if (parsed.amountRials && (!needsSheba || hasValidSheba)) {
          const detail: PaymentDetail = {
              id: generateUUID(),
              method: targetMethod,
              amount: parsed.amountRials,
              chequeNumber: targetMethod === PaymentMethod.CHEQUE ? targetCheque : undefined,
              bankName: targetBank || undefined,
              description: targetDesc || undefined,
              chequeDate: targetMethod === PaymentMethod.CHEQUE ? getDraftChequeDateStr() : undefined,
              sheba: needsSheba ? targetSheba.replace(/\D/g, '') : undefined
          };
          const nextNumber = paymentLines.length + 1;
          setPaymentLines(prev => [...prev, detail]);
          setLastVoiceLineId(detail.id);
          setNewLine(prev => ({ ...prev, amount: '', chequeNumber: '', description: '', sheba: '' }));
          return { action: 'added', lineNumber: nextNumber };
      }

      setNewLine(updatedDraft);
      return { action: 'draft' };
  };

  // Function to fetch next number - EXPLICITLY PER COMPANY OR GLOBAL
  const fetchNextNumber = (company?: string) => {
    // Reset to a temporary loader state if needed, but keeping old value is often better UX.
    // However, to indicate change:
    setLoadingNum(true);
    
    getNextTrackingNumber(company)
        .then(num => {
            // FORCE A NUMBER. If API returns 0 or null, use 1001.
            const validNum = (num && num > 0) ? num : 1001;
            setTrackingNumber(validNum.toString());
        })
        .catch((e) => {
            console.error("Fetch Number Error", e);
            // Fallback on error
            setTrackingNumber('1001');
        })
        .finally(() => setLoadingNum(false));
  };

  useEffect(() => {
      // 1. Fetch IMMEDIATELY (Global Sequence) to ensure field is never empty
      fetchNextNumber();

      // 2. Then load settings and refine if default company exists
      getSettings().then((s) => {
          setSettings(s);
          const names = s.companies?.map(c => c.name) || s.companyNames || [];
          setAvailableCompanies(names);
          
          const defCompany = s.defaultCompany || '';
          if (defCompany) {
              setPayingCompany(defCompany);
              updateBanksForCompany(defCompany, s);
              // 3. Re-fetch for specific company sequence if needed
              fetchNextNumber(defCompany);
          }
      });
  }, []);

  const updateBanksForCompany = (companyName: string, currentSettings: SystemSettings) => {
      const bankSet = new Set<string>();

      // 1. Company specific banks
      const company = currentSettings.companies?.find(c => c.name === companyName);
      if (company && company.banks && company.banks.length > 0) {
          company.banks.forEach(b => {
              if (b && b.bankName) {
                  const label = `${b.bankName}${b.accountNumber ? ` - ${b.accountNumber}` : ''}`;
                  bankSet.add(label);
              } else if (typeof b === 'string') {
                  bankSet.add(b);
              }
          });
      }

      setAvailableBanks(Array.from(bankSet));
  };

  const handleCompanyChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
      const newVal = e.target.value;
      setPayingCompany(newVal);
      if (settings) updateBanksForCompany(newVal, settings);
      setNewLine(prev => ({ ...prev, bankName: '' })); 
      // IMMEDIATE FETCH on change
      fetchNextNumber(newVal);
  };

  const openAddBankModal = () => {
      if (!payingCompany) return alert('لطفا ابتدا شرکت پرداخت کننده را انتخاب کنید.');
      setNewBankName('');
      setNewBankAccount('');
      setShowAddBankModal(true);
  };

  const handleSaveNewBank = async () => {
      if (!newBankName.trim()) return alert('نام بانک الزامی است.');
      if (!settings) return;

      const newBankObj: CompanyBank = { 
          id: generateUUID(), 
          bankName: newBankName.trim(), 
          accountNumber: newBankAccount.trim() 
      };
      const comboName = `${newBankObj.bankName}${newBankObj.accountNumber ? ` - ${newBankObj.accountNumber}` : ''}`;

      const updatedCompanies = (settings.companies || []).map(c => {
          if (c.name === payingCompany) {
              return { ...c, banks: [...(c.banks || []), newBankObj] };
          }
          return c;
      });

      const newSettings = { ...settings, companies: updatedCompanies };
      
      try {
          await saveSettings(newSettings);
          setSettings(newSettings);
          setAvailableBanks(prev => [...prev, comboName]);
          setNewLine(prev => ({ ...prev, bankName: comboName }));
          setShowAddBankModal(false);
      } catch (e) {
          alert('خطا در ذخیره بانک جدید');
      }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => { 
      if (e.key === 'Enter' && !e.shiftKey) { 
          e.preventDefault(); 
          const form = e.currentTarget.form; 
          if (!form) return; 
          const index = Array.prototype.indexOf.call(form, e.currentTarget); 
          const nextElement = form.elements[index + 1] as HTMLElement; 
          if (nextElement) nextElement.focus(); 
      } 
  };
  
  const getIsoDate = () => { 
      try { 
          const date = jalaliToGregorian(shamsiDate.year, shamsiDate.month, shamsiDate.day); 
          if (isNaN(date.getTime())) throw new Error("Invalid Date");
          const y = date.getFullYear(); 
          const m = String(date.getMonth() + 1).padStart(2, '0'); 
          const d = String(date.getDate()).padStart(2, '0'); 
          return `${y}-${m}-${d}`; 
      } catch (e) { 
          const now = new Date(); 
          return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`; 
      } 
  };
  
  const [autoConvertToPdf, setAutoConvertToPdf] = useState(true);

  const handleEnhance = async () => { if (!formData.description) return; setIsEnhancing(true); const improved = await enhanceDescription(formData.description); setFormData(p => ({ ...p, description: improved })); setIsEnhancing(false); };
  
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => { 
    const file = e.target.files?.[0]; 
    if (!file) return; 
    setUploading(true); 
    const reader = new FileReader(); 
    reader.onload = async (ev) => { 
      try { 
        const base64Data = ev.target?.result as string;
        const isImage = file.type.startsWith('image/') || /\.(jpg|jpeg|png|webp|bmp)$/i.test(file.name);
        
        if (isImage && autoConvertToPdf) {
          const res = await fetch('/api/tools/merge-to-pdf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              files: [{ name: file.name, fileName: file.name, data: base64Data, type: 'image' }]
            })
          });
          if (res.ok) {
            const pdfRes = await res.json();
            setAttachments([...attachments, { fileName: pdfRes.fileName || `[PDF]_${file.name}.pdf`, data: pdfRes.url || pdfRes.fileData }]);
          } else {
            const result = await uploadFile(file.name, base64Data); 
            setAttachments([...attachments, { fileName: result.fileName, data: result.url }]); 
          }
        } else {
          const result = await uploadFile(file.name, base64Data); 
          setAttachments([...attachments, { fileName: result.fileName, data: result.url }]); 
        }
      } catch (e) { 
        alert('خطا در آپلود'); 
      } finally { 
        setUploading(false); 
      } 
    }; 
    reader.readAsDataURL(file); 
    e.target.value = ''; 
  };
  const removeAttachment = (index: number) => { setAttachments(attachments.filter((_, i) => i !== index)); };
  
  const addPaymentLine = () => { 
      const amt = deformatNumberString(newLine.amount); 
      if (!amt) return; 

      if (newLine.method === PaymentMethod.SHEBA || newLine.method === PaymentMethod.SATNA || newLine.method === PaymentMethod.PAYA) {
          const sheba = normalizeInputNumber(newLine.sheba).replace(/[^0-9]/g, '');
          if (sheba.length !== 24) {
              alert('شماره شبا باید دقیقاً ۲۴ رقم باشد.');
              return;
          }
      }
      
      const detail: PaymentDetail = { 
          id: editingLineId || generateUUID(), 
          method: newLine.method, 
          amount: amt, 
          chequeNumber: newLine.method === PaymentMethod.CHEQUE ? normalizeInputNumber(newLine.chequeNumber) : undefined, 
          bankName: newLine.bankName || undefined, 
          description: newLine.description, 
          chequeDate: newLine.method === PaymentMethod.CHEQUE ? `${newLine.chequeDate.y}/${newLine.chequeDate.m}/${newLine.chequeDate.d}` : undefined,
          sheba: (newLine.method === PaymentMethod.SHEBA || newLine.method === PaymentMethod.SATNA || newLine.method === PaymentMethod.PAYA) ? normalizeInputNumber(newLine.sheba).replace(/[^0-9]/g, '') : undefined,
          recipientBank: (newLine.method === PaymentMethod.SHEBA || newLine.method === PaymentMethod.SATNA || newLine.method === PaymentMethod.PAYA) ? newLine.recipientBank : undefined,
          paymentId: (newLine.method === PaymentMethod.SHEBA || newLine.method === PaymentMethod.SATNA || newLine.method === PaymentMethod.PAYA) ? newLine.paymentId : undefined,
          destinationOwner: (newLine.method === PaymentMethod.INTERNAL_TRANSFER || newLine.method === PaymentMethod.SHEBA || newLine.method === PaymentMethod.SATNA || newLine.method === PaymentMethod.PAYA) ? newLine.destinationOwner : undefined,
          destinationAccount: newLine.method === PaymentMethod.INTERNAL_TRANSFER ? normalizeInputNumber(newLine.destinationAccount) : undefined,
          destinationBranch: newLine.method === PaymentMethod.INTERNAL_TRANSFER ? newLine.destinationBranch : undefined,
      }; 
      
      if (editingLineId) {
          setPaymentLines(paymentLines.map(p => p.id === editingLineId ? detail : p));
          setEditingLineId(null);
      } else {
          setPaymentLines([...paymentLines, detail]); 
          if(newLine.description) {
              setFormData(p => ({
                  ...p, 
                  description: p.description ? `${p.description} - ${newLine.description}` : newLine.description
              }));
          }
      }
      
      setNewLine({ 
          method: PaymentMethod.TRANSFER, 
          amount: '', 
          chequeNumber: '', 
          bankName: '', 
          description: '', 
          chequeDate: { year: currentShamsi.year, month: currentShamsi.month, day: currentShamsi.day } as any,
          sheba: '',
          recipientBank: '',
          paymentId: '',
          destinationAccount: '',
          destinationOwner: '',
          destinationBranch: ''
      }); 
  };

  const handleEditLine = (line: PaymentDetail) => {
      let cDate = { year: currentShamsi.year, month: currentShamsi.month, day: currentShamsi.day };
      if (line.chequeDate) {
          const parts = line.chequeDate.split('/');
          if (parts.length === 3) {
              cDate = { year: parseInt(parts[0]), month: parseInt(parts[1]), day: parseInt(parts[2]) };
          }
      }

      setNewLine({
          method: line.method,
          amount: formatNumberString(line.amount),
          chequeNumber: line.chequeNumber || '',
          bankName: line.bankName || '',
          description: line.description || '',
          chequeDate: cDate as any,
          sheba: line.sheba || '',
          recipientBank: line.recipientBank || '',
          paymentId: line.paymentId || '',
          destinationAccount: line.destinationAccount || '',
          destinationOwner: line.destinationOwner || '',
          destinationBranch: line.destinationBranch || ''
      });
      setEditingLineId(line.id);
  };

  const removePaymentLine = (id: string) => {
      setPaymentLines(prev => prev.filter(p => p.id !== id));
      if (editingLineId === id) setEditingLineId(null);
      if (lastVoiceLineId === id) setLastVoiceLineId(null);
  };
  const sumPaymentLines = paymentLines.reduce((acc, curr) => acc + curr.amount, 0);
  const handleAnalyzePayment = async () => { setAnalyzing(true); try { const result = await apiCall<any>('/analyze-payment', 'POST', { amount: sumPaymentLines, date: getIsoDate(), company: payingCompany, description: formData.description || 'توضیحات وارد نشده' }); setAnalysisResult(result); } catch (e) { alert("خطا"); } finally { setAnalyzing(false); } };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (paymentLines.length === 0) { alert("لطفا حداقل یک روش پرداخت اضافه کنید."); return; }
    if (!payingCompany) { alert("انتخاب شرکت الزامی است."); return; }
    
    setIsSubmitting(true);
    try { 
        const newOrder: PaymentOrder = { 
            id: generateUUID(), 
            trackingNumber: trackingNumber ? Number(trackingNumber) : 0, 
            date: getIsoDate(), 
            payee: formData.payee, 
            totalAmount: sumPaymentLines, 
            description: formData.description, 
            status: OrderStatus.PENDING, 
            requester: currentUser.fullName, 
            createdAt: Date.now(), 
            paymentDetails: paymentLines, 
            attachments: attachments, 
            payingCompany: payingCompany,
            fiscalYearId: settings?.activeFiscalYearId,
        };
        await saveOrder(newOrder); 
        
        const event = new CustomEvent('QUEUE_WHATSAPP_JOB', { 
            detail: { order: newOrder, type: 'create' } 
        });
        window.dispatchEvent(event);

        onSuccess(); 

    } catch (error: any) { 
        const msg = error?.message || "خطا در ثبت دستور پرداخت. لطفا اتصال شبکه را بررسی کنید.";
        
        // Handle Duplicate Error Gracefully
        if (msg.includes("409") || msg.includes("Duplicate") || msg.includes("تکراری")) {
            alert(`⚠️ شماره دستور ${trackingNumber} تکراری است. سیستم به صورت خودکار شماره جدیدی دریافت می‌کند.`);
            // Automatically fetch next valid number
            fetchNextNumber(payingCompany);
        } else {
            alert(msg);
        }
        setIsSubmitting(false);
    }
  };

  const years = Array.from({ length: 11 }, (_, i) => 1400 + i);
  const days = Array.from({ length: 31 }, (_, i) => i + 1);

  return (
    <div className="glass-panel rounded-2xl shadow-sm border border-gray-200/50 dark:border-white/10 overflow-hidden animate-fade-in relative">
        {showAddBankModal && (
            <div className="fixed inset-0 bg-black/50 z-[100] flex items-start pt-16 md:pt-24 pb-32 overflow-y-auto overflow-x-hidden justify-center p-4">
                <div className="glass-panel rounded-xl shadow-xl w-full max-w-sm p-5 animate-scale-in">
                    <div className="flex justify-between items-center mb-4 border-b pb-2">
                        <h3 className="font-bold text-gray-800 flex items-center gap-2"><Landmark size={18} className="text-blue-600"/> افزودن بانک جدید</h3>
                        <button onClick={() => setShowAddBankModal(false)} className="text-gray-400 hover:text-red-500"><X size={20}/></button>
                    </div>
                    <div className="space-y-3">
                        <div className="text-xs text-gray-500 mb-2">برای شرکت: <span className="font-bold text-gray-800">{payingCompany}</span></div>
                        <div>
                            <label className="text-sm font-bold block mb-1">نام بانک</label>
                            <input className="w-full border rounded-lg p-2 text-sm" placeholder="مثال: بانک ملت" value={newBankName} onChange={e => setNewBankName(e.target.value)} autoFocus />
                        </div>
                        <div>
                            <label className="text-sm font-bold block mb-1">شماره حساب / کارت</label>
                            <input className="w-full border rounded-lg p-2 text-sm dir-ltr text-left" placeholder="xxxx-xxxx-xxxx-xxxx" value={newBankAccount} onChange={e => setNewBankAccount(e.target.value)} />
                        </div>
                        <div className="flex gap-2 mt-4 pt-2 border-t">
                            <button onClick={() => setShowAddBankModal(false)} className="flex-1 py-2 rounded-lg border text-gray-600 hover:bg-gray-50 dark:bg-gray-900/40 text-gray-800 dark:text-gray-200 text-sm">انصراف</button>
                            <button onClick={handleSaveNewBank} className="flex-1 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-700 text-sm font-bold">ذخیره بانک</button>
                        </div>
                    </div>
                </div>
            </div>
        )}

        <div className="bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 p-6 text-white flex justify-between items-center flex-wrap gap-4 border-b border-blue-500/20">
            <div className="flex items-center gap-3">
                <div className="bg-blue-600/30 border border-blue-400/30 p-2.5 rounded-2xl text-blue-300">
                    <CreditCard size={26} />
                </div>
                <div>
                    <h2 className="text-xl md:text-2xl font-black tracking-tight">ثبت و صدور دستور پرداخت جدید</h2>
                    <p className="text-xs text-blue-200/80 mt-0.5 font-medium">تعیین ذینفع، تاریخ پرداخت، شرح و تفکیک روش‌های تسویه (انتقال / چک / نقدی)</p>
                </div>
            </div>
            {payingCompany && (
                <div className="text-xs font-bold bg-white/10 text-blue-200 px-3.5 py-1.5 rounded-xl border border-white/10 flex items-center gap-2">
                    <Building2 size={14} />
                    <span>شرکت: {payingCompany}</span>
                </div>
            )}
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-8">
            <OfflinePaymentVoicePanel
                availableBanks={availableBanks}
                availableCompanies={availableCompanies}
                paymentLinesCount={paymentLines.length}
                activeLineNumber={voiceTargetIndex >= 0 ? voiceTargetIndex + 1 : null}
                activeLineSummary={voiceTargetSummary}
                voiceFocusTrigger={voiceFocusTrigger}
                onApplyParsed={handleApplyParsedVoiceCommand}
            />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2"><label className="text-sm font-medium text-gray-700 dark:text-slate-200 flex items-center gap-2"><Building2 size={16}/> شرکت پرداخت کننده</label><select className="w-full border border-gray-300 dark:border-slate-700 rounded-xl px-4 py-3 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" value={payingCompany} onChange={handleCompanyChange} onKeyDown={handleKeyDown}><option value="">-- انتخاب کنید --</option>{availableCompanies.map(c => <option key={c} value={c}>{c}</option>)}</select></div>
                <div className="space-y-2">
                    <label className="text-sm font-medium text-gray-700 dark:text-slate-200 flex items-center gap-2"><Hash size={16}/> شماره دستور پرداخت</label>
                    <div className="relative">
                        <input required type="number" className="w-full border border-gray-300 dark:border-slate-700 rounded-xl px-4 py-3 bg-gray-50 dark:bg-slate-900 font-mono font-bold text-blue-600 dark:text-blue-400 dir-ltr text-left" value={trackingNumber} onChange={e => setTrackingNumber(e.target.value)} onKeyDown={handleKeyDown} placeholder="در حال دریافت..." />
                        <button 
                            type="button"
                            onClick={() => fetchNextNumber(payingCompany)} 
                            disabled={loadingNum}
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-2 glass-panel rounded-full text-blue-500 hover:bg-blue-50 transition-colors"
                            title="بروزرسانی شماره از سرور"
                        >
                            <RefreshCcw size={16} className={loadingNum ? 'animate-spin' : ''}/>
                        </button>
                    </div>
                </div>
                <div className="space-y-2"><label className="text-sm font-medium text-gray-700 dark:text-slate-200">گیرنده وجه (ذینفع)</label><input required type="text" className="w-full border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-xl px-4 py-3" placeholder="نام شخص یا شرکت..." value={formData.payee} onChange={e => setFormData({ ...formData, payee: e.target.value })} onKeyDown={handleKeyDown} /></div>
                <div className="space-y-2"><label className="text-sm font-medium text-gray-700 dark:text-slate-200 flex items-center gap-2"><Calendar size={16} />تاریخ پرداخت (شمسی)</label><div className="grid grid-cols-3 gap-2"><select className="border border-gray-300 dark:border-slate-700 rounded-xl px-2 py-3 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" value={shamsiDate.day} onChange={e => setShamsiDate({...shamsiDate, day: Number(e.target.value)})}>{days.map(d => <option key={d} value={d}>{d}</option>)}</select><select className="border border-gray-300 dark:border-slate-700 rounded-xl px-2 py-3 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" value={shamsiDate.month} onChange={e => setShamsiDate({...shamsiDate, month: Number(e.target.value)})}>{MONTHS.map((m, idx) => <option key={idx} value={idx + 1}>{m}</option>)}</select><select className="border border-gray-300 dark:border-slate-700 rounded-xl px-2 py-3 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" value={shamsiDate.year} onChange={e => setShamsiDate({...shamsiDate, year: Number(e.target.value)})}>{years.map(y => <option key={y} value={y}>{y}</option>)}</select></div></div>
            </div>
            
            <div className="space-y-2"><div className="flex justify-between items-center gap-2 flex-wrap"><label className="text-sm font-bold text-gray-700 dark:text-slate-200">شرح پرداخت</label><div className="flex items-center gap-2"><button type="button" onClick={handleToggleDescDictation} disabled={descTranscribing} className={`text-xs flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50 ${descRecording ? 'bg-red-600 text-white animate-pulse' : 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-200'}`} title="تبدیل گفتار به متن آفلاین">{descTranscribing ? <Loader2 size={14} className="animate-spin" /> : descRecording ? <Square size={12} fill="currentColor" /> : <Mic size={14} />}{descTranscribing ? 'در حال تبدیل...' : descRecording ? 'پایان ضبط' : 'دیکته آفلاین'}</button><button type="button" onClick={handleEnhance} disabled={isEnhancing || !formData.description} className="text-xs flex items-center gap-1.5 text-purple-600 bg-purple-50 hover:bg-purple-100 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50">{isEnhancing ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}بهبود متن با هوش مصنوعی</button></div></div><textarea required rows={4} className="w-full border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-xl px-4 py-3 resize-none" placeholder="توضیحات کامل دستور پرداخت..." value={formData.description} onChange={e => setFormData({ ...formData, description: e.target.value })} onKeyDown={handleKeyDown} /></div>

            {/* Payment Lines Section (Unchanged logic) */}
            <div className="bg-gray-50 dark:bg-slate-900/40 p-6 rounded-2xl border border-gray-200 dark:border-slate-700 relative overflow-hidden">
                <div className="flex justify-between items-center mb-4 flex-wrap gap-2">
                    <h3 className="font-bold text-gray-700">روش‌های پرداخت</h3>
                    <div className="flex items-center gap-2">
                        <button type="button" onClick={handleAnalyzePayment} disabled={analyzing || sumPaymentLines === 0} className="flex items-center gap-1.5 text-xs bg-indigo-100 text-indigo-700 px-3 py-1.5 rounded-lg hover:bg-indigo-200 transition-colors disabled:opacity-50">
                            {analyzing ? <Loader2 size={14} className="animate-spin"/> : <BrainCircuit size={14}/>} تحلیل هوشمند
                        </button>
                        <div className="text-sm text-gray-500 glass-panel px-3 py-1 rounded-lg border">جمع کل: <span className="font-bold text-blue-600 font-mono">{formatCurrency(sumPaymentLines)}</span></div>
                    </div>
                </div>

                {analysisResult && (
                    <div className={`mb-4 p-3 rounded-xl border flex items-start gap-3 animate-fade-in ${analysisResult.score >= 80 ? 'bg-green-50 border-green-200 text-green-800' : analysisResult.score >= 50 ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-red-50 border-red-200 text-red-800'}`}>
                        {analysisResult.score >= 50 ? <BrainCircuit className="shrink-0 mt-0.5" size={20}/> : <AlertTriangle className="shrink-0 mt-0.5" size={20}/>}
                        <div className="flex-1">
                            <div className="font-bold text-sm flex items-center gap-2 flex-wrap">پیشنهاد هوشمند: {analysisResult.recommendation} <span className="text-[10px] px-2 py-0.5 bg-white/50 rounded-full border border-black/5">امتیاز: {analysisResult.score}/100</span></div>
                            <ul className="list-disc list-inside mt-1 text-xs opacity-90 space-y-0.5">{analysisResult.reasons.map((r: string, i: number) => <li key={i}>{r}</li>)}</ul>
                        </div>
                        <button type="button" onClick={() => setAnalysisResult(null)} className="mr-auto opacity-50 hover:opacity-100 p-1"><X size={16}/></button>
                    </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end mb-4 glass-panel p-4 rounded-xl border border-gray-200 shadow-sm">
                    {/* ... Existing Fields ... */}
                    <div className="md:col-span-2 space-y-1">
                        <label className="text-xs text-gray-500 dark:text-slate-300">نوع</label>
                        <select className="w-full border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg p-2 text-sm" value={newLine.method} onChange={e => setNewLine({ ...newLine, method: e.target.value as PaymentMethod })}>
                            <option value={PaymentMethod.TRANSFER}>{PaymentMethod.TRANSFER}</option>
                            <option value={PaymentMethod.CHEQUE}>{PaymentMethod.CHEQUE}</option>
                            <option value={PaymentMethod.SHEBA}>{PaymentMethod.SHEBA}</option>
                            <option value={PaymentMethod.PAYA}>{PaymentMethod.PAYA}</option>
                            <option value={PaymentMethod.SATNA}>{PaymentMethod.SATNA}</option>
                            <option value={PaymentMethod.INTERNAL_TRANSFER}>{PaymentMethod.INTERNAL_TRANSFER}</option>
                            <option value={PaymentMethod.CASH}>{PaymentMethod.CASH}</option>
                            <option value={PaymentMethod.POS}>{PaymentMethod.POS}</option>
                        </select>
                    </div>
                    <div className="md:col-span-3 space-y-1"><label className="text-xs text-gray-500 dark:text-slate-300">مبلغ (ریال)</label><input type="text" inputMode="numeric" className="w-full border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg p-2 text-sm dir-ltr text-left font-mono font-bold" placeholder="0" value={formatNumberString(newLine.amount)} onChange={e => setNewLine({ ...newLine, amount: normalizeInputNumber(e.target.value).replace(/[^0-9]/g, '') })} onKeyDown={handleKeyDown}/></div>
                    
                    {(newLine.method === PaymentMethod.CHEQUE || newLine.method === PaymentMethod.TRANSFER || newLine.method === PaymentMethod.SHEBA || newLine.method === PaymentMethod.SATNA || newLine.method === PaymentMethod.PAYA || newLine.method === PaymentMethod.INTERNAL_TRANSFER) ? (
                        <>
                            {newLine.method === PaymentMethod.CHEQUE && <div className="md:col-span-2 space-y-1"><label className="text-xs text-gray-500 dark:text-slate-300">شماره چک</label><input type="text" inputMode="numeric" className="w-full border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg p-2 text-sm font-mono" value={newLine.chequeNumber} onChange={e => setNewLine({ ...newLine, chequeNumber: normalizeInputNumber(e.target.value).replace(/[^0-9]/g, '') })} onKeyDown={handleKeyDown}/></div>}
                            
                            <div className="md:col-span-2 space-y-1">
                                <label className="text-xs text-gray-500 dark:text-slate-300">نام بانک مبدا</label>
                                <div className="flex gap-1"><select className="w-full border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg p-2 text-sm" value={newLine.bankName} onChange={e => setNewLine({ ...newLine, bankName: e.target.value })}><option value="">-- انتخاب --</option>{availableBanks.map(b => <option key={b} value={b}>{b}</option>)}</select><button type="button" onClick={openAddBankModal} className="bg-blue-100 text-blue-600 rounded-lg px-2 hover:bg-blue-200 border border-blue-200" title="افزودن بانک جدید"><Plus size={16}/></button></div>
                            </div>
                        </>
                    ) : <div className="md:col-span-4 hidden md:block"></div>}

                    {(newLine.method === PaymentMethod.SHEBA || newLine.method === PaymentMethod.SATNA || newLine.method === PaymentMethod.PAYA) && (
                        <div className="md:col-span-12 grid grid-cols-1 md:grid-cols-4 gap-3 bg-purple-50 p-2 rounded-lg border border-purple-200 mt-1">
                            <div className="space-y-1 md:col-span-2">
                                <label className="text-xs font-bold text-purple-800">شماره شبا (۲۴ رقم)</label>
                                <div className="flex items-center gap-1 dir-ltr">
                                    <span className="font-bold text-gray-500 text-xs">IR -</span>
                                    <input className="w-full border rounded-lg p-2 text-sm font-mono tracking-widest text-center" maxLength={24} value={newLine.sheba} onChange={e => setNewLine({...newLine, sheba: normalizeInputNumber(e.target.value).replace(/[^0-9]/g, '')})} placeholder="........................" />
                                </div>
                            </div>
                            <div className="space-y-1">
                                <label className="text-xs font-bold text-purple-800">نام صاحب حساب</label>
                                <input className="w-full border rounded-lg p-2 text-sm" value={newLine.destinationOwner} onChange={e => setNewLine({...newLine, destinationOwner: e.target.value})} placeholder="نام صاحب حساب..." />
                            </div>
                            <div className="space-y-1">
                                <label className="text-xs font-bold text-purple-800">نام بانک گیرنده</label>
                                <input className="w-full border rounded-lg p-2 text-sm" value={newLine.recipientBank} onChange={e => setNewLine({...newLine, recipientBank: e.target.value})} placeholder="مثال: بانک ملی" />
                            </div>
                            <div className="space-y-1">
                                <label className="text-xs font-bold text-purple-800">شناسه پرداخت (اختیاری)</label>
                                <input className="w-full border rounded-lg p-2 text-sm font-mono text-center" value={newLine.paymentId} onChange={e => setNewLine({...newLine, paymentId: normalizeInputNumber(e.target.value)})} />
                            </div>
                        </div>
                    )}

                    {newLine.method === PaymentMethod.INTERNAL_TRANSFER && (
                        <div className="md:col-span-12 grid grid-cols-1 md:grid-cols-3 gap-3 bg-indigo-50 p-2 rounded-lg border border-indigo-200 mt-1">
                            <div className="space-y-1">
                                <label className="text-xs font-bold text-indigo-800 flex items-center gap-1"><ArrowRightLeft size={14}/> شماره حساب مقصد</label>
                                <input className="w-full border rounded-lg p-2 text-sm font-mono text-center dir-ltr" value={newLine.destinationAccount} onChange={e => setNewLine({...newLine, destinationAccount: normalizeInputNumber(e.target.value)})} placeholder="شماره کارت یا حساب مقصد" />
                            </div>
                            <div className="space-y-1">
                                <label className="text-xs font-bold text-indigo-800">نام صاحب حساب مقصد</label>
                                <input className="w-full border rounded-lg p-2 text-sm" value={newLine.destinationOwner} onChange={e => setNewLine({...newLine, destinationOwner: e.target.value})} placeholder="نام صاحب حساب..." />
                            </div>
                            <div className="space-y-1">
                                <label className="text-xs font-bold text-indigo-800">شعبه مقصد (اختیاری)</label>
                                <input className="w-full border rounded-lg p-2 text-sm" value={newLine.destinationBranch} onChange={e => setNewLine({...newLine, destinationBranch: e.target.value})} placeholder="نام یا کد شعبه..." />
                            </div>
                        </div>
                    )}

                    <div className="md:col-span-2 space-y-1"><label className="text-xs text-gray-500">{newLine.method === PaymentMethod.SATNA ? 'بابت (شرح)' : 'شرح (اختیاری)'}</label><input type="text" className="w-full border rounded-lg p-2 text-sm" placeholder="..." value={newLine.description} onChange={e => setNewLine({ ...newLine, description: e.target.value })} onKeyDown={handleKeyDown}/></div>
                    
                    {newLine.method === PaymentMethod.CHEQUE && (<div className="md:col-span-12 bg-yellow-50 dark:bg-yellow-950/30 p-2 rounded-lg border border-yellow-200 dark:border-yellow-800/50 mt-1 flex items-center gap-4"><label className="text-xs font-bold text-gray-700 dark:text-slate-200 flex items-center gap-1 min-w-fit"><Calendar size={14}/> تاریخ سررسید چک:</label><div className="flex gap-2 flex-1"><select className="border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded px-2 py-1 text-sm flex-1" value={newLine.chequeDate.d} onChange={e => setNewLine({...newLine, chequeDate: {...newLine.chequeDate, d: Number(e.target.value)}})}>{days.map(d => <option key={d} value={d}>{d}</option>)}</select><select className="border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded px-2 py-1 text-sm flex-1" value={newLine.chequeDate.m} onChange={e => setNewLine({...newLine, chequeDate: {...newLine.chequeDate, m: Number(e.target.value)}})}>{MONTHS.map((m, idx) => <option key={idx} value={idx + 1}>{m}</option>)}</select><select className="border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded px-2 py-1 text-sm flex-1" value={newLine.chequeDate.y} onChange={e => setNewLine({...newLine, chequeDate: {...newLine.chequeDate, y: Number(e.target.value)}})}>{years.map(y => <option key={y} value={y}>{y}</option>)}</select></div></div>)}
                    <div className="md:col-span-1">
                        <button type="button" onClick={addPaymentLine} disabled={!newLine.amount} className={`w-full text-white p-2 rounded-lg transition-colors shadow-lg disabled:opacity-50 flex items-center justify-center ${editingLineId ? 'bg-amber-600 hover:bg-amber-700' : 'bg-blue-600 hover:bg-blue-700 shadow-blue-600/20'}`}>
                            {editingLineId ? <Save size={20} /> : <Plus size={20} />}
                        </button>
                    </div>
                </div>
                
                <div className="space-y-2">
                    {paymentLines.map((line, idx) => (
                        <div key={line.id} className={`flex items-center justify-between gap-2 glass-panel p-4 rounded-xl border shadow-sm transition-colors ${line.id === voiceTargetLineId && paymentLines.length > 0 ? 'border-emerald-300 dark:border-emerald-700/80' : 'border-gray-100 hover:border-blue-200'}`}>
                            <div className="flex gap-3 text-sm items-center flex-wrap">
                                <span className="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">ردیف {idx + 1}</span>
                                <span className="font-bold text-gray-800 bg-gray-100 dark:bg-gray-800/40 text-gray-800 dark:text-gray-200 px-2 py-1 rounded">{line.method}</span>
                                <span className="text-blue-600 font-bold font-mono text-lg">{formatCurrency(line.amount)}</span>
                                {line.chequeNumber && <span className="text-gray-600 text-xs bg-yellow-50 px-2 py-1 rounded border border-yellow-100">شماره چک: {line.chequeNumber} {line.chequeDate && `(${line.chequeDate})`}</span>}
                                {line.bankName && <span className="text-gray-600 text-xs bg-blue-50 px-2 py-1 rounded border border-blue-100">{line.bankName}</span>}
                                {(line.method === PaymentMethod.SHEBA || line.method === PaymentMethod.SATNA || line.method === PaymentMethod.PAYA) && (
                                    <span className="text-purple-700 text-xs bg-purple-50 px-2 py-1 rounded border border-purple-100 font-mono">
                                        شبا: IR-{line.sheba} {line.destinationOwner ? `(${line.destinationOwner})` : ''}
                                    </span>
                                )}
                                {line.method === PaymentMethod.INTERNAL_TRANSFER && (
                                    <span className="text-indigo-700 text-xs bg-indigo-50 px-2 py-1 rounded border border-indigo-100 font-mono">
                                        به: {line.destinationOwner} ({line.destinationAccount}) {line.destinationBranch ? `- ${line.destinationBranch}` : ''}
                                    </span>
                                )}
                                {line.description && <span className="text-gray-500 text-xs italic">{line.description}</span>}
                            </div>
                            <div className="flex gap-1 shrink-0">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setLastVoiceLineId(line.id);
                                        setVoiceFocusTrigger(c => c + 1);
                                    }}
                                    className="text-emerald-600 hover:text-emerald-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 p-2 rounded-lg transition-colors"
                                    title={`اصلاح ردیف ${idx + 1} با ویس یا متن`}
                                >
                                    <Mic size={17} />
                                </button>
                                <button type="button" onClick={() => handleEditLine(line)} className="text-amber-500 hover:text-amber-700 hover:bg-amber-50 p-2 rounded-lg transition-colors" title="ویرایش دستی ردیف"><Edit size={18} /></button>
                                <button type="button" onClick={() => removePaymentLine(line.id)} className="text-red-400 hover:text-red-600 hover:bg-red-50 p-2 rounded-lg transition-colors" title="حذف ردیف"><Trash2 size={18} /></button>
                            </div>
                        </div>
                    ))}
                </div>
            </div>

            {/* Attachments Section */}
            <div className="bg-gray-50 dark:bg-gray-800/60 p-6 rounded-2xl border border-gray-200 dark:border-gray-700/80 space-y-3">
                <label className="text-sm font-bold text-gray-700 dark:text-gray-200 block flex items-center gap-2"><Paperclip size={18} />ضمیمه‌ها</label>
                
                <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-gray-700 dark:text-gray-300 bg-blue-50/80 dark:bg-blue-950/40 p-2.5 rounded-xl border border-blue-200 dark:border-blue-800 w-fit">
                    <input 
                        type="checkbox" 
                        checked={autoConvertToPdf} 
                        onChange={e => setAutoConvertToPdf(e.target.checked)} 
                        className="w-4 h-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500"
                    />
                    <span className="flex items-center gap-1.5">
                        <Sparkles size={14} className="text-amber-500 shrink-0" />
                        تبدیل اتوماتیک تصاویر به فایل PDF هنگام اتچ (جهت چاپ یکپارچه)
                    </span>
                </label>

                <div className="flex items-center gap-4 pt-1">
                    <input type="file" id="attachment" className="hidden" accept="image/*,application/pdf" onChange={handleFileChange} disabled={uploading}/>
                    <label htmlFor="attachment" className={`glass-panel border-2 border-dashed border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300 px-6 py-3 rounded-xl cursor-pointer hover:border-blue-500 hover:text-blue-500 hover:bg-blue-50 transition-all flex items-center gap-2 text-sm font-medium ${uploading ? 'opacity-50 cursor-not-allowed' : ''}`}>
                        {uploading ? <Loader2 size={18} className="animate-spin"/> : <UploadCloud size={18}/>} {uploading ? 'در حال تبدیل / آپلود...' : 'انتخاب فایل پیوست'}
                    </label>
                </div>
                {attachments.length > 0 && (
                  <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                    {attachments.map((file, idx) => {
                      const displayFileName = getDisplayFileName(file.fileName, file.data);
                      return (
                        <div key={idx} className="flex items-center justify-between glass-panel p-3 rounded-xl border border-gray-200 text-sm shadow-xs group bg-white gap-2">
                          <button
                            type="button"
                            onClick={() => setPreviewFile({ url: file.data, fileName: displayFileName })}
                            className="text-blue-600 hover:text-blue-800 break-words line-clamp-2 hover:underline flex items-center gap-2 font-medium min-w-0 flex-1 text-right cursor-pointer"
                            dir="auto"
                            title={displayFileName}
                          >
                            <Paperclip size={16} className="shrink-0 text-blue-500" />
                            <span className="truncate">{displayFileName}</span>
                          </button>
                          <button 
                            type="button" 
                            onClick={() => removeAttachment(idx)} 
                            className="text-gray-400 hover:text-red-500 p-1.5 rounded-lg hover:bg-red-50 transition-colors shrink-0"
                            title="حذف پیوست"
                          >
                            <X size={16} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
            </div>
            
            <div className="pt-4"><button type="submit" disabled={isSubmitting || uploading} className="w-full bg-blue-600 hover:bg-blue-700 text-white py-4 rounded-xl font-bold shadow-lg shadow-blue-600/20 flex items-center justify-center gap-2 transition-all transform hover:scale-[1.01] active:scale-[0.99] disabled:opacity-70 disabled:hover:scale-100">{isSubmitting ? <Loader2 size={24} className="animate-spin" /> : <Save size={24} />}ثبت نهایی دستور پرداخت</button></div>
        </form>

        {previewFile && (
          <FileViewerModal
            isOpen={!!previewFile}
            onClose={() => setPreviewFile(null)}
            fileUrl={previewFile.url}
            fileName={previewFile.fileName}
          />
        )}
    </div>
  );
};
export default CreateOrder;
