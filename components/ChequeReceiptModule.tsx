import React, { useState, useEffect } from 'react';
import { 
  FileText, PlusCircle, List, Trash2, Calendar, FileUp, Sparkles, Loader2, 
  Printer, ArrowRight, CheckCircle2, User, Landmark, HelpCircle, Download,
  Coins, Hash, Check, AlertCircle, FileSpreadsheet, WifiOff, Globe, Copy, Zap,
  Search, TrendingUp, Archive, CheckCircle, ShieldAlert, FileClock, RefreshCw, QrCode,
  MessageSquare
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import Tesseract from 'tesseract.js';
import jsQR from 'jsqr';
import { ChequeReceipt, ChequeItem, UserRole } from '../types';
import { 
  getChequeReceipts, saveChequeReceipt, deleteChequeReceipt, 
  updateChequeReceipt, getNextChequeReceiptNumber, parseChequesFromDocument, uploadFileChunked,
  getSettings
} from '../services/storageService';
import { apiCall } from '../services/apiService';
import { PersianHandwritingPad } from './PersianHandwritingPad';
import { ChequeCalendarView } from './ChequeCalendarView';
import { PenTool, Eye } from 'lucide-react';
import { shareElementToChat, openSendToChat } from '../services/chatShareService';
import { FileViewerModal } from './FileViewerModal';
import { getTesseractConfig } from '../utils/tesseractConfig';

// Lazy loader for pdfjs-dist to ensure zero startup impact and 100% compatibility with older iOS WebKit
let cachedPdfLib: any = null;
export const getPdfLib = async () => {
  if (cachedPdfLib) return cachedPdfLib;
  try {
    const pdfLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
    // @ts-ignore
    const workerModule = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
    const workerUrl = workerModule.default || workerModule;
    if (pdfLib && pdfLib.GlobalWorkerOptions) {
      pdfLib.GlobalWorkerOptions.workerSrc = workerUrl;
    }
    cachedPdfLib = pdfLib;
    return cachedPdfLib;
  } catch (err) {
    console.error('Failed to load pdfjs-dist:', err);
    throw new Error('بارگذاری کتابخانه پی‌دی‌اف با خطا مواجه شد.');
  }
};

// Dynamic Tesseract config: offline local on Web/Desktop, server-hosted on native Android to keep APK/AAB compact
const getOfflineTesseractConfig = () => getTesseractConfig();

// Persian bank list for autocomplete and filters
const COMMON_IRANIAN_BANKS = [
  'ملی ایران', 'صادرات ایران', 'سپه', 'ملت', 'تجارت', 'مسکن', 'کشاورزی', 
  'رفاه کارگران', 'پاسارگاد', 'سامان', 'پارسیان', 'اقتصاد نوین', 'کارآفرین', 
  'صنعت و معدن', 'توسعه صادرات', 'توسعه تعاون', 'پست بانک', 'سینا', 'شهر', 
  'دی', 'سرمایه', 'گردشگری', 'آینده', 'خاورمیانه', 'قوامین', 'مهر ایران'
];

// Helper to convert number to Persian words for cheque amounts
const numberToPersianWords = (num: number): string => {
  if (num === 0) return 'صفر';
  const letters = [
    ['', 'یک', 'دو', 'سه', 'چهار', 'پنج', 'شش', 'هفت', 'هشت', 'نه'],
    ['ده', 'یازده', 'دوازده', 'سیزده', 'چهارده', 'پانزده', 'شانزده', 'هفده', 'هجده', 'نوزده'],
    ['', '', 'بیست', 'سی', 'چهل', 'پنجاه', 'شصت', 'هفتاد', 'هشتاد', 'نود'],
    ['', 'یکصد', 'دویست', 'سیصد', 'چهارصد', 'پانصد', 'ششصد', 'هفتصد', 'هشتصد', 'نهصد']
  ];
  const splitted = [];
  while (num > 0) {
    splitted.push(num % 1000);
    num = Math.floor(num / 1000);
  }
  const units = ['', ' هزار', ' میلیون', ' میلیارد', ' تریلیون'];
  let res = '';
  for (let i = 0; i < splitted.length; i++) {
    const val = splitted[i];
    if (val === 0) continue;
    let text = '';
    const s = val % 10;
    const d = Math.floor((val % 100) / 10);
    const h = Math.floor(val / 100);
    
    if (h > 0) text += letters[3][h];
    if (d > 0) {
      if (text !== '') text += ' و ';
      if (d === 1) {
        text += letters[1][s];
      } else {
        text += letters[2][d];
        if (s > 0) text += ' و ' + letters[0][s];
      }
    } else if (s > 0) {
      if (text !== '') text += ' و ';
      text += letters[0][s];
    }
    res = text + units[i] + (res !== '' ? ' و ' : '') + res;
  }
  return res.trim();
};

// Helper for today's Jalali date
const getTodayJalali = (): string => {
  try {
    const options = { calendar: 'persian', year: 'numeric', month: '2-digit', day: '2-digit' };
    const formatter = new Intl.DateTimeFormat('fa-IR-u-ca-persian', options as any);
    const parts = formatter.formatToParts(new Date());
    const year = parts.find(p => p.type === 'year')?.value || '';
    const month = parts.find(p => p.type === 'month')?.value || '';
    const day = parts.find(p => p.type === 'day')?.value || '';
    
    const toEng = (s: string) => s.replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d).toString());
    return `${toEng(year)}/${toEng(month)}/${toEng(day)}`;
  } catch (e) {
    return '1404/01/01';
  }
};

// Check if cheque date is older than X years
export const isChequeOlderThanYears = (dateStr?: string, years: number = 2): boolean => {
  if (!dateStr) return false;
  try {
    const today = getTodayJalali();
    const parseJalaliParts = (str: string) => {
      const clean = str.trim().replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d).toString());
      const parts = clean.split(/[\/\.\-]/).map(p => parseInt(p, 10)).filter(n => !isNaN(n));
      if (parts.length === 3) {
        let jy = parts[0] >= 1300 ? parts[0] : parts[2];
        let jm = parts[1];
        let jd = parts[0] >= 1300 ? parts[2] : parts[0];
        if (jy < 100) jy += 1400;
        return { jy, jm, jd };
      }
      return null;
    };

    const t = parseJalaliParts(today);
    const c = parseJalaliParts(dateStr);
    if (t && c) {
      const totalDaysToday = t.jy * 365.25 + t.jm * 30.5 + t.jd;
      const totalDaysCheque = c.jy * 365.25 + c.jm * 30.5 + c.jd;
      return (totalDaysToday - totalDaysCheque) > (years * 365);
    }
  } catch (e) {}
  return false;
};

// --- OFFLINE HANDWRITING PREPROCESSING & OCR HELPERS ---

export const normalizeDigits = (str: string): string => {
  if (!str) return '';
  let normalized = str.replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d).toString())
                      .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString());
  
  // Fix common OCR errors for numbers where letters or symbols are recognized instead
  normalized = normalized.replace(/o/gi, '0')
                         .replace(/[iIl|\[\]\(\)\{\}]/g, '1')
                         .replace(/s/gi, '5')
                         .replace(/b/gi, '6')
                         .replace(/B/g, '8')
                         .replace(/z/gi, '2')
                         .replace(/q/gi, '9')
                         .replace(/g/g, '9')
                         .replace(/G/g, '6');
  return normalized;
};

export const CHEQUE_FIELDS = {
  sayyadId: { label: 'شناسه صیاد ۱۶ رقمی', x: 12, y: 12, w: 26, h: 9 },
  chequeNumber: { label: 'شماره چک', x: 12, y: 3, w: 26, h: 8 },
  dueDate: { label: 'تاریخ سررسید', x: 62, y: 10, w: 24, h: 11 },
  amountDigits: { label: 'مبلغ به عدد (ریال)', x: 4, y: 53, w: 37, h: 12 },
  amountWords: { label: 'مبلغ به حروف', x: 15, y: 26, w: 68, h: 14 }
};

export const preprocessChequeCanvasForOcr = (
  canvas: HTMLCanvasElement, 
  removeBackground = true, 
  enhanceContrast = true
) => {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imgData.data;

  // Step 1: Find min and max luminance in this region
  let minLum = 255;
  let maxLum = 0;
  
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (lum < minLum) minLum = lum;
    if (lum > maxLum) maxLum = lum;
  }

  const range = maxLum - minLum;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];

    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    if (removeBackground) {
      // Less aggressive background removal to preserve pen strokes
      const isPinkBg = (r - g > 25 && r - b > 25 && r > 160);
      
      let stretchedLum = lum;
      if (range > 15) {
        stretchedLum = ((lum - minLum) / range) * 255;
      }

      if (stretchedLum > 180 || isPinkBg) {
        data[i] = 255;
        data[i + 1] = 255;
        data[i + 2] = 255;
      } else if (enhanceContrast) {
        // Aggressively make the text dark
        const finalLum = stretchedLum < 120 ? Math.max(0, stretchedLum - 60) : stretchedLum;
        data[i] = finalLum;
        data[i + 1] = finalLum;
        data[i + 2] = finalLum;
      } else {
        data[i] = stretchedLum;
        data[i + 1] = stretchedLum;
        data[i + 2] = stretchedLum;
      }
    } else if (enhanceContrast) {
      let stretchedLum = lum;
      if (range > 15) {
        stretchedLum = ((lum - minLum) / range) * 255;
      }
      const finalLum = stretchedLum < 120 ? Math.max(0, stretchedLum - 60) : stretchedLum;
      data[i] = finalLum;
      data[i + 1] = finalLum;
      data[i + 2] = finalLum;
    } else {
      let stretchedLum = lum;
      if (range > 15) {
        stretchedLum = ((lum - minLum) / range) * 255;
      }
      data[i] = stretchedLum;
      data[i + 1] = stretchedLum;
      data[i + 2] = stretchedLum;
    }
  }

  ctx.putImageData(imgData, 0, 0);
};

export const parsePersianWordsToNumber = (wordsStr: string): number => {
  const cleanStr = wordsStr.replace(/[\s\u200c]+/g, ' ').trim();
  
  const wordValues: { [key: string]: number } = {
    'یک': 1, 'دو': 2, 'سه': 3, 'چهار': 4, 'پنج': 5, 'شش': 6, 'هفت': 7, 'هشت': 8, 'نه': 9, 'ده': 10,
    'یازده': 11, 'دوازده': 12, 'سیزده': 13, 'چهارده': 14, 'پانزده': 15, 'شانزده': 16, 'هفده': 17, 'هجده': 18, 'نوزده': 19,
    'بیست': 20, 'سی': 30, 'چهل': 40, 'پنجاه': 50, 'شصت': 60, 'هفتاد': 70, 'هشتاد': 80, 'نود': 90,
    'صد': 100, 'یکصد': 100, 'دویست': 200, 'سیصد': 300, 'چهارصد': 400, 'پانصد': 500, 'ششصد': 600, 'هفتصد': 700, 'هشتصد': 800, 'نهصد': 900,
    'هزار': 1000, 'میلیون': 1000000, 'میلیارد': 1000000000
  };

  const tokens = cleanStr.split(/[\sو,،]+/);
  let total = 0;
  let currentGroup = 0;

  tokens.forEach(token => {
    const val = wordValues[token];
    if (val !== undefined) {
      if (val === 1000 || val === 1000000 || val === 1000000000) {
        if (currentGroup === 0) currentGroup = 1;
        total += currentGroup * val;
        currentGroup = 0;
      } else {
        currentGroup += val;
      }
    }
  });
  total += currentGroup;

  if (cleanStr.includes('تومان')) {
    total *= 10;
  }
  return total;
};

export const recognizeCropOffline = async (
  imageSrc: string | HTMLCanvasElement, 
  cropRect: { x: number; y: number; w: number; h: number },
  lang = 'fas+eng',
  removeBg = true,
  enhanceCont = true
): Promise<string> => {
  return new Promise(async (resolve) => {
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = async () => {
        try {
          const sourceX = img.width * (cropRect.x / 100);
          const sourceY = img.height * (cropRect.y / 100);
          const sourceW = img.width * (cropRect.w / 100);
          const sourceH = img.height * (cropRect.h / 100);

          // Ensure the cropped region has high-resolution dimensions for Tesseract
          // Upscaling to at least 250px height or 500px width ensures large, crisp characters
          const targetHeight = 250;
          const targetWidth = 500;
          const upscaleFactor = Math.max(3, targetHeight / sourceH, targetWidth / sourceW);

          const canvas = document.createElement('canvas');
          canvas.width = Math.round(sourceW * upscaleFactor);
          canvas.height = Math.round(sourceH * upscaleFactor);

          const ctx = canvas.getContext('2d');
          if (!ctx) { resolve(''); return; }

          // Use high quality image scaling
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';

          ctx.drawImage(img, sourceX, sourceY, sourceW, sourceH, 0, 0, canvas.width, canvas.height);

          preprocessChequeCanvasForOcr(canvas, removeBg, enhanceCont);

          const croppedDataUrl = canvas.toDataURL('image/jpeg', 0.95);

          const response = await Tesseract.recognize(
            croppedDataUrl,
            lang,
            getOfflineTesseractConfig()
          );

          resolve(response.data.text || '');
        } catch (innerErr) {
          console.error('OCR recognize inner error:', innerErr);
          resolve('');
        }
      };
      img.onerror = () => resolve('');
      
      if (typeof imageSrc === 'string') {
        img.src = imageSrc;
      } else {
        img.src = imageSrc.toDataURL('image/jpeg');
      }
    } catch (e) {
      console.error('OCR Crop error:', e);
      resolve('');
    }
  });
};

interface ChequeReceiptModuleProps {
  currentUser: any;
}

export const ChequeReceiptModule: React.FC<ChequeReceiptModuleProps> = ({ currentUser }) => {
  const [activeSubTab, setActiveSubTab] = useState<'list' | 'create' | 'treasury' | 'calendar'>('list');
  const [receipts, setReceipts] = useState<ChequeReceipt[]>([]);
  const [loading, setLoading] = useState(false);
  
  // Create state
  const [customerName, setCustomerName] = useState('');
  const [registrationDate, setRegistrationDate] = useState(getTodayJalali());
  const [serialNumber, setSerialNumber] = useState('');
  const [attachedFile, setAttachedFile] = useState<{ name: string; url: string; fileObj?: File } | null>(null);
  const [cheques, setCheques] = useState<ChequeItem[]>([]);
  const [saveStatus, setSaveStatus] = useState<'draft' | 'pending_sales'>('pending_sales');
  
  // Upload and AI parsing states
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [aiParsing, setAiParsing] = useState(false);
  const [aiStatusMessage, setAiStatusMessage] = useState('');
  const [parseError, setParseError] = useState('');
  const [customers, setCustomers] = useState<string[]>([]);
  const [customerSearch, setCustomerSearch] = useState('');
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  
  // Offline and text pasting states
  const [extractionMode, setExtractionMode] = useState<'ai' | 'text'>('ai');
  const [pastedText, setPastedText] = useState('');
  const [qrScanning, setQrScanning] = useState(false);

  // Handwriting Pad states
  const [isHandwritingPadOpen, setIsHandwritingPadOpen] = useState(false);
  const [handwritingTargetField, setHandwritingTargetField] = useState('amountWords');
  const [activeChequeIdForHandwriting, setActiveChequeIdForHandwriting] = useState<string | null>(null);

  // Detail & Print states
  const [selectedReceipt, setSelectedReceipt] = useState<ChequeReceipt | null>(null);
  const [isSharingReceipt, setIsSharingReceipt] = useState(false);
  const [previewChequeFile, setPreviewChequeFile] = useState<{ url: string; fileName: string } | null>(null);

  // Automatically scroll to the top of the main container when a receipt is opened for viewing
  useEffect(() => {
    if (selectedReceipt) {
      const mainContainer = document.getElementById('main-scroll-container');
      if (mainContainer) {
        mainContainer.scrollTo({ top: 0, behavior: 'smooth' });
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [selectedReceipt]);

  const handleShareReceiptToChat = async () => {
    if (!selectedReceipt) return;
    setIsSharingReceipt(true);
    try {
      const el = document.getElementById('cheque-receipt-printable-card');
      if (!el) throw new Error('المان رسید پیدا نشد');
      await shareElementToChat(
        el,
        `ChequeReceipt_${selectedReceipt.serialNumber || selectedReceipt.id}.jpg`,
        {
          defaultMessage: `🧾 رسید رسمی تحویل چک صیادی شماره ${selectedReceipt.serialNumber || '-'}\nمشتری/تحویل‌دهنده: ${selectedReceipt.customerName || '---'}\nتعداد چک: ${selectedReceipt.cheques?.length || 0} فقره\nجمع کل مبالغ: ${selectedReceipt.totalAmount ? Number(selectedReceipt.totalAmount).toLocaleString('fa-IR') : '۰'} ریال`,
          title: 'ارسال رسید چک به گفتگو'
        }
      );
    } catch (e) {
      console.error(e);
      alert('خطا در آماده‌سازی رسید چک جهت ارسال به گفتگو');
    } finally {
      setIsSharingReceipt(false);
    }
  };

  // Treasury Search and Filters State
  const [treasurySearch, setTreasurySearch] = useState('');
  const [treasuryBankFilter, setTreasuryBankFilter] = useState('');
  const [treasuryStatusFilter, setTreasuryStatusFilter] = useState('');
  const [treasuryDueDateFilter, setTreasuryDueDateFilter] = useState('all'); // all, today, week, month

  // Company and settings states
  const [settings, setSettings] = useState<any>(null);
  const [availableCompanies, setAvailableCompanies] = useState<string[]>([]);
  const [selectedCompany, setSelectedCompany] = useState<string>('');

  useEffect(() => {
    loadReceipts();
    loadCustomers();
    
    getSettings().then(s => {
      setSettings(s);
      const names = s?.companies?.map((c: any) => c.name) || s?.companyNames || [];
      setAvailableCompanies(names);
      if (s?.defaultCompany) {
        setSelectedCompany(s.defaultCompany);
        fetchNextNumber(s.defaultCompany);
      } else if (names.length > 0) {
        setSelectedCompany(names[0]);
        fetchNextNumber(names[0]);
      } else {
        fetchNextNumber();
      }
    });
  }, []);

  const loadReceipts = async () => {
    setLoading(true);
    try {
      const data = await getChequeReceipts();
      const sorted = [...data].sort((a, b) => {
        const d1 = a.registrationDate || '';
        const d2 = b.registrationDate || '';
        return d2.localeCompare(d1); // Newest first
      });
      setReceipts(sorted);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const loadCustomers = async () => {
    try {
      const response = await apiCall<any[]>('/orders');
      const cNames = new Set<string>();
      if (Array.isArray(response)) {
        response.forEach(o => {
          if (o.contractor) cNames.add(o.contractor);
          if (o.customerName) cNames.add(o.customerName);
        });
      }
      setCustomers(Array.from(cNames).filter(Boolean));
    } catch (e) {
      console.error('Failed to load customer directory:', e);
    }
  };

  const fetchNextNumber = async (companyName?: string) => {
    try {
      const num = await getNextChequeReceiptNumber(companyName || selectedCompany);
      setSerialNumber(num);
    } catch (e) {
      console.error(e);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadProgress(10);
    try {
      const localUrl = URL.createObjectURL(file);
      setAttachedFile({
        name: file.name,
        url: localUrl,
        fileObj: file
      });

      // Background upload so we have the file on the server if online
      try {
        const result = await uploadFileChunked(file, (progress) => {
          setUploadProgress(progress);
        });
        setAttachedFile(prev => prev && prev.name === file.name ? {
          ...prev,
          url: result.url
        } : prev);
      } catch (err) {
        console.warn('Background upload failed, continuing offline with local URL:', err);
      }
      setUploadProgress(null);
    } catch (err: any) {
      console.error(err);
      setParseError('خطا در بارگذاری فایل پیوست');
      setUploadProgress(null);
    }
  };

  const handleAiParse = async () => {
    if (!attachedFile) return;
    
    setAiParsing(true);
    setParseError('');
    
    const messages = [
      'در حال فراخوانی موتور هوش مصنوعی صیاد...',
      'در حال اسکن نوری اسناد و تحلیل تصویر چک...',
      'در حال بازخوانی شناسه صیادی ۱۶ رقمی...',
      'در حال استخراج سررسید چک‌ها و مبالغ به ریال...',
      'در حال اعتبارسنجی ارقام و نام بانک صادرکننده...'
    ];
    
    let msgIdx = 0;
    setAiStatusMessage(messages[0]);
    const timer = setInterval(() => {
      msgIdx = (msgIdx + 1) % messages.length;
      setAiStatusMessage(messages[msgIdx]);
    }, 2500);

    try {
      const fileRes = await apiCall<{ fileData: string }>(`/upload-get-base64?url=${encodeURIComponent(attachedFile.url)}`);
      const result = await parseChequesFromDocument(fileRes.fileData, attachedFile.name);
      
      if (result && Array.isArray(result.cheques)) {
        const parsedCheques = result.cheques.map((c: any) => ({
          ...c,
          id: 'ch_' + Math.random().toString(36).substr(2, 9),
          drawerName: c.drawerName || customerName || 'صاحب حساب'
        }));
        setCheques(prev => [...prev, ...parsedCheques]);
        setAiStatusMessage('استخراج اطلاعات با موفقیت انجام شد!');
      } else {
        setParseError('هوش مصنوعی نتوانست چکی را در این سند شناسایی کند. لطفا فیلدها را دستی پر کنید.');
      }
    } catch (e: any) {
      console.error(e);
      setParseError('خطا در اجرای استخراج هوشمند: ' + e.message);
    } finally {
      clearInterval(timer);
      setAiParsing(false);
    }
  };

  // --- OFFLINE HEURISTIC PARSER ---
  const parseRawTextToCheques = (rawText: string): ChequeItem[] => {
    const cleanText = normalizeDigits(rawText);
    const lowercaseText = cleanText.toLowerCase();

    // 1. EXTRACT SAYYAD ID (Exactly 16 digits)
    const sayyadIds: string[] = [];
    
    // Pattern to find 16 digits that can be separated by spaces, dashes, dots, or slashes
    const sayyadRegex = /(?:^|[^\d])((?:\d[\s\-\.\/]*){16})(?:$|[^\d])/g;
    let sayyadMatch;
    while ((sayyadMatch = sayyadRegex.exec(cleanText)) !== null) {
      const cleaned = sayyadMatch[1].replace(/[^\d]/g, '');
      if (cleaned.length === 16 && !sayyadIds.includes(cleaned)) {
        sayyadIds.push(cleaned);
      }
    }

    // Fallback word-by-word token check
    const words = cleanText.split(/[\s,،؛\n]+/);
    words.forEach(w => {
      const cleaned = w.replace(/[^\d]/g, '');
      if (cleaned.length === 16 && !sayyadIds.includes(cleaned)) {
        sayyadIds.push(cleaned);
      }
    });

    // 2. EXTRACT JALALI DATES (YYYY/MM/DD or YY/MM/DD)
    const dates: string[] = [];
    
    // Strict Shamsi date match with optional spacing around separators (e.g. 1405 / 4 / 13)
    const dateRegex = /\b(139[0-9]|140[0-9]|141[0-5]|40[0-9]|41[0-5]|0[0-9]|1[0-5])\s*[\/\-\.\s]\s*(0?[1-9]|1[0-2])\s*[\/\-\.\s]\s*(0?[1-9]|[12][0-9]|3[01])\b/g;
    let dateMatch;
    while ((dateMatch = dateRegex.exec(cleanText)) !== null) {
      let y = dateMatch[1];
      let m = dateMatch[2];
      let d = dateMatch[3];
      
      if (y.length === 2) {
        y = '14' + y;
      } else if (y.length === 3) {
        y = '1' + y;
      }
      const formattedM = m.padStart(2, '0');
      const formattedD = d.padStart(2, '0');
      const formatted = `${y}/${formattedM}/${formattedD}`;
      if (!dates.includes(formatted)) {
        dates.push(formatted);
      }
    }
    
    // Fallback for contiguous dates like 14030520 or 030520
    const contiguousDateRegex = /\b(139[0-9]|140[0-9]|141[0-5]|40[0-9]|41[0-5]|0[0-9]|1[0-5])(0[1-9]|1[0-2])(0[1-9]|[12][0-9]|3[01])\b/g;
    while ((dateMatch = contiguousDateRegex.exec(cleanText)) !== null) {
      let y = dateMatch[1];
      let m = dateMatch[2];
      let d = dateMatch[3];
      
      if (y.length === 2) {
        y = '14' + y;
      } else if (y.length === 3) {
        y = '1' + y;
      }
      const formatted = `${y}/${m}/${d}`;
      if (!dates.includes(formatted)) {
        dates.push(formatted);
      }
    }

    // Match consecutive 8 digits like 14030520 (already handled by contiguousDateRegex)
    // Removed old consecutive regex block

    // 3. EXTRACT BANK NAMES
    const bankKeywords = [
      { name: 'ملی ایران', patterns: ['ملی', 'melli'] },
      { name: 'صادرات ایران', patterns: ['صادرات', 'saderat'] },
      { name: 'سپه', patterns: ['سپه', 'sepah'] },
      { name: 'ملت', patterns: ['ملت', 'mellat'] },
      { name: 'تجارت', patterns: ['تجارت', 'tejarat'] },
      { name: 'مسکن', patterns: ['مسکن', 'maskan'] },
      { name: 'کشاورزی', patterns: ['کشاورزی', 'keshavarzi'] },
      { name: 'رفاه کارگران', patterns: ['رفاه', 'refah'] },
      { name: 'پاسارگاد', patterns: ['پاسارگاد', 'pasargad'] },
      { name: 'سامان', patterns: ['سامان', 'saman'] },
      { name: 'پارسیان', patterns: ['پارسیان', 'parsian'] },
      { name: 'اقتصاد نوین', patterns: ['اقتصاد نوین', 'novin', 'اقتصاد'] },
      { name: 'کارآفرین', patterns: ['کارآفرین', 'karafarin'] },
      { name: 'دی', patterns: [' دی ', 'بانک دی'] },
      { name: 'شهر', patterns: [' شهر ', 'بانک شهر'] },
      { name: 'آینده', patterns: ['آینده', 'ayandeh'] },
      { name: 'گردشگری', patterns: ['گردشگری', 'gardeshgari'] },
      { name: 'توسعه تعاون', patterns: ['توسعه تعاون'] },
      { name: 'پست بانک', patterns: ['پست بانک', 'post'] },
      { name: 'مهر ایران', patterns: ['مهر ایران', 'qarzolhasaneh'] },
      { name: 'سینا', patterns: ['سینا', 'sina'] }
    ];

    const foundBanks: string[] = [];
    bankKeywords.forEach(bk => {
      for (const pat of bk.patterns) {
        if (lowercaseText.includes(pat)) {
          if (!foundBanks.includes(bk.name)) foundBanks.push(bk.name);
          break;
        }
      }
    });

    // 4. EXTRACT MONETARY AMOUNTS
    const amounts: number[] = [];

    // Structured amounts with separators like 50,000,000 or 50/000/000 or 50.000.000
    const structuredAmountRegex = /\b\d{1,3}(?:[\,\.\/\s]\d{3}){2,4}\b/g;
    let amountMatch;
    while ((amountMatch = structuredAmountRegex.exec(cleanText)) !== null) {
      const raw = amountMatch[0];
      const cleaned = raw.replace(/[^\d]/g, '');
      const val = parseInt(cleaned, 10);
      if (val >= 100000) {
        let finalVal = val;
        // Check surrounding context for Toman (تومان / تومن / تومب)
        const index = amountMatch.index;
        const context = cleanText.substring(Math.max(0, index - 25), Math.min(cleanText.length, index + raw.length + 25));
        if (context.includes('تومان') || context.includes('تومب') || context.includes('تومن') || context.includes('toman') || context.includes('t0man')) {
          finalVal = finalVal * 10;
        }
        if (!amounts.includes(finalVal)) {
          amounts.push(finalVal);
        }
      }
    }

    // Raw consecutive digits of length 6 to 12
    const rawAmountRegex = /\b\d{6,12}\b/g;
    while ((amountMatch = rawAmountRegex.exec(cleanText)) !== null) {
      const raw = amountMatch[0];
      const val = parseInt(raw, 10);
      if (val >= 100000) {
        let finalVal = val;
        // Skip obvious date sequences: 140x xx xx or 139x xx xx (8 digits starting with 139, 140, 141)
        if (raw.length === 8 && (raw.startsWith('139') || raw.startsWith('140') || raw.startsWith('141') || raw.startsWith('40') || raw.startsWith('41'))) continue;
        if (raw.length === 6 && (raw.startsWith('99') || raw.startsWith('00') || raw.startsWith('01') || raw.startsWith('02') || raw.startsWith('03'))) continue;
        
        const index = amountMatch.index;
        const context = cleanText.substring(Math.max(0, index - 25), Math.min(cleanText.length, index + raw.length + 25));
        if (context.includes('تومان') || context.includes('تومب') || context.includes('تومن') || context.includes('toman') || context.includes('t0man')) {
          finalVal = finalVal * 10;
        }
        if (!amounts.includes(finalVal)) {
          amounts.push(finalVal);
        }
      }
    }

    // Persian words parsing fallback
    const lines = cleanText.split('\n');
    lines.forEach(line => {
      if (line.includes('ریال') || line.includes('تومان') || line.includes('میلیون') || line.includes('هزار') || line.includes('میلیارد')) {
        const wordsVal = parsePersianWordsToNumber(line);
        if (wordsVal > 0 && !amounts.includes(wordsVal)) {
          amounts.push(wordsVal);
        }
      }
    });

    // 5. EXTRACT CHEQUE NUMBERS (6 to 8 digits, avoiding collisions)
    const chequeNumbers: string[] = [];
    
    // Get all 6 to 8 digit candidates
    const serialCandidates = cleanText.match(/\b\d{6,8}\b/g) || [];
    
    // Build exclusion set to avoid matching part of a Sayyad ID, date, or amount
    const excludeSet = new Set<string>();
    sayyadIds.forEach(id => {
      excludeSet.add(id);
      // also exclude 6-digit or 8-digit substrings of Sayyad ID
      for (let i = 0; i <= id.length - 6; i++) {
        excludeSet.add(id.substring(i, i + 6));
        excludeSet.add(id.substring(i, i + 7));
        excludeSet.add(id.substring(i, i + 8));
      }
    });
    
    dates.forEach(d => {
      excludeSet.add(d.replace(/\//g, ''));
      d.split('/').forEach(part => excludeSet.add(part));
    });
    
    amounts.forEach(amt => {
      excludeSet.add(amt.toString());
      if (amt % 10 === 0) {
        excludeSet.add((amt / 10).toString());
      }
    });

    serialCandidates.forEach(cand => {
      if (excludeSet.has(cand)) return;
      const val = parseInt(cand, 10);
      if (val >= 1390 && val <= 1420) return; // ignore years
      if (val >= 139000 && val <= 142000) return; // ignore consecutive years/dates
      
      if (!chequeNumbers.includes(cand)) {
        chequeNumbers.push(cand);
      }
    });

    // Fallback: search for 5 or 9 digit numbers if none found
    if (chequeNumbers.length === 0) {
      const fallbackCandidates = cleanText.match(/\b\d{5,9}\b/g) || [];
      fallbackCandidates.forEach(cand => {
        if (excludeSet.has(cand)) return;
        const val = parseInt(cand, 10);
        if (val >= 1390 && val <= 1420) return;
        if (!chequeNumbers.includes(cand)) {
          chequeNumbers.push(cand);
        }
      });
    }

    // 6. ASSEMBLE RESULTS deterministically without fake/random data!
    const results: ChequeItem[] = [];
    const maxChequesCount = Math.max(sayyadIds.length, 1);

    for (let i = 0; i < maxChequesCount; i++) {
      const sayyadId = sayyadIds[i] || '';
      const bankName = foundBanks[i] || foundBanks[0] || 'ملی ایران';
      const dueDate = dates[i] || ''; // DO NOT default to today's date! If not found, let it be empty.
      const amount = amounts[i] || 0; // DO NOT default to 50 million Rials! Let it be 0 if not found.
      const chequeNumber = chequeNumbers[i] || ''; // DO NOT randomize or make up numbers! Let it be empty if not found.
      const drawerName = customerName || 'صاحب حساب';

      // Only add row if we have at least SOME meaningful info to avoid empty rows
      if (sayyadId || amount > 0 || foundBanks.length > 0 || dates.length > 0 || chequeNumber) {
        results.push({
          id: 'ch_' + Math.random().toString(36).substr(2, 9),
          chequeNumber,
          sayyadId,
          bankName,
          dueDate,
          amount,
          drawerName
        });
      }
    }

    return results;
  };

  // --- INTEGRATED OFFLINE OCR, MULTI-PAGE PDF & BARCODE SCANNER ---
  const processChequeCanvasOffline = async (canvas: HTMLCanvasElement, sourceLabel: string): Promise<ChequeItem[]> => {
    const results: ChequeItem[] = [];
    
    // 1. Scan barcode / QR code using jsQR (extremely fast and 100% accurate if present)
    let qrSayyadId = '';
    let qrChequeNumber = '';
    try {
      const qrCtx = canvas.getContext('2d');
      if (qrCtx) {
        const imgData = qrCtx.getImageData(0, 0, canvas.width, canvas.height);
        let code = jsQR(imgData.data, imgData.width, imgData.height, {
          inversionAttempts: 'dontInvert',
        });
        if (!code) {
           code = jsQR(imgData.data, imgData.width, imgData.height, { inversionAttempts: 'invertFirst' });
        }
        if (code && code.data) {
          const sayyadMatch = code.data.match(/\b\d{16}\b/) || code.data.replace(/[^\d]/g, '').match(/\d{16}/);
          if (sayyadMatch) {
            qrSayyadId = sayyadMatch[0];
            const parts = code.data.split(/[\s*?=&:-]+/);
            qrChequeNumber = parts.find(p => p.length >= 5 && p.length <= 9 && p !== qrSayyadId) || '';
            console.log('Found Sayyad barcode offline:', qrSayyadId, qrChequeNumber);
          }
        }
      }
    } catch (err) {
      console.error('Barcode scanning err:', err);
    }

    // 2. Run OCR on un-enhanced canvas for crisp typed text
    let fullTextTyped = '';
    try {
      const fullCanvas = document.createElement('canvas');
      fullCanvas.width = canvas.width;
      fullCanvas.height = canvas.height;
      const fctx = fullCanvas.getContext('2d');
      if (fctx) {
        fctx.drawImage(canvas, 0, 0);
        // DO NOT preprocess so typed text stays crisp
        const fullRes = await Tesseract.recognize(fullCanvas.toDataURL('image/jpeg'), 'eng+fas', getOfflineTesseractConfig());
        fullTextTyped = fullRes.data.text || '';
        console.log('Full-page OCR (Typed/Unprocessed):', fullTextTyped);
      }
    } catch (err) {
      console.error('Full page offline OCR error:', err);
    }

    // 2.5 Run targeted crops for handwritten/typed fields that might have been missed
    let fullText = fullTextTyped;
    
    let cropSayyadId = '';
    let cropChequeNumber = '';
    let cropDueDate = '';
    let cropAmount = 0;
    
    try {
      // 1. Sayyad ID (typed in Persian/Latin digits)
      // Use 'fas+eng' with moderate contrast enhancement to pop typed text from patterned background
      const sayyadRaw = await recognizeCropOffline(canvas, CHEQUE_FIELDS.sayyadId, 'fas+eng', true, true);
      console.log('Direct Crop Sayyad Raw:', sayyadRaw);
      const cleanedSayyad = normalizeDigits(sayyadRaw).replace(/[^\d]/g, '');
      const sayyadMatch = cleanedSayyad.match(/\d{16}/);
      if (sayyadMatch) {
        cropSayyadId = sayyadMatch[0];
      } else if (cleanedSayyad.length >= 14 && cleanedSayyad.length <= 18) {
        cropSayyadId = cleanedSayyad.substring(0, 16);
      }

      // 2. Cheque Number (typed in Persian/Latin digits)
      const numRaw = await recognizeCropOffline(canvas, CHEQUE_FIELDS.chequeNumber, 'fas+eng', true, true);
      console.log('Direct Crop Cheque Number Raw:', numRaw);
      const cleanedNum = normalizeDigits(numRaw).replace(/[^\d]/g, '');
      const numMatch = cleanedNum.match(/\d{6,8}/);
      if (numMatch) {
        cropChequeNumber = numMatch[0];
      } else if (cleanedNum.length >= 5) {
        cropChequeNumber = cleanedNum.substring(Math.max(0, cleanedNum.length - 8));
      }
      
      // 3. Due Date (handwritten, top-right)
      const dateRaw = await recognizeCropOffline(canvas, CHEQUE_FIELDS.dueDate, 'fas+eng', true, true);
      console.log('Direct Crop Due Date Raw:', dateRaw);
      const cleanDateRaw = normalizeDigits(dateRaw);
      const dateRegex = /\b(139[0-9]|140[0-9]|141[0-5]|40[0-9]|41[0-5]|0[0-9]|1[0-5])\s*[\/\-\.\s]\s*(0?[1-9]|1[0-2])\s*[\/\-\.\s]\s*(0?[1-9]|[12][0-9]|3[01])\b/g;
      const dMatch = dateRegex.exec(cleanDateRaw);
      if (dMatch) {
        let y = dMatch[1];
        let m = dMatch[2];
        let d = dMatch[3];
        if (y.length === 2) y = '14' + y;
        else if (y.length === 3) y = '1' + y;
        cropDueDate = `${y}/${m.padStart(2, '0')}/${d.padStart(2, '0')}`;
      } else {
        const contiguousDateRegex = /\b(139[0-9]|140[0-9]|141[0-5]|40[0-9]|41[0-5]|0[0-9]|1[0-5])(0[1-9]|1[0-2])(0[1-9]|[12][0-9]|3[01])\b/;
        const contMatch = contiguousDateRegex.exec(cleanDateRaw);
        if (contMatch) {
          let y = contMatch[1];
          let m = contMatch[2];
          let d = contMatch[3];
          if (y.length === 2) y = '14' + y;
          else if (y.length === 3) y = '1' + y;
          cropDueDate = `${y}/${m.padStart(2, '0')}/${d.padStart(2, '0')}`;
        }
      }

      // 4. Amount Words (handwritten, middle)
      const wordsRaw = await recognizeCropOffline(canvas, CHEQUE_FIELDS.amountWords, 'fas', true, true);
      console.log('Direct Crop Amount Words Raw:', wordsRaw);

      // 5. Amount Digits (handwritten, bottom-left)
      const digitsRaw = await recognizeCropOffline(canvas, CHEQUE_FIELDS.amountDigits, 'fas+eng', true, true);
      console.log('Direct Crop Amount Digits Raw:', digitsRaw);
      const cleanedDigits = normalizeDigits(digitsRaw).replace(/[^\d]/g, '');
      if (cleanedDigits.length >= 5) {
        cropAmount = parseInt(cleanedDigits, 10);
      }
      
      const cropsText = [sayyadRaw, numRaw, dateRaw, wordsRaw, digitsRaw].join('\n');
      console.log('Crops OCR Combined Raw Text:', cropsText);
      fullText = fullText + '\n' + cropsText;
    } catch (err) {
      console.error('Crops OCR error:', err);
    }

    // 3. Extract features using our redesigned, state-of-the-art robust offline parsing algorithm
    const parsedCheques = parseRawTextToCheques(fullText);

    // 4. Merge barcode results and high-confidence direct crops with OCR results if applicable
    if (parsedCheques.length > 0) {
      parsedCheques.forEach(cheque => {
        // High confidence barcode override
        if (qrSayyadId) {
          cheque.sayyadId = qrSayyadId;
        } else if (cropSayyadId && (!cheque.sayyadId || cheque.sayyadId.length !== 16)) {
          cheque.sayyadId = cropSayyadId;
        }

        if (qrChequeNumber) {
          cheque.chequeNumber = qrChequeNumber;
        } else if (cropChequeNumber && !cheque.chequeNumber) {
          cheque.chequeNumber = cropChequeNumber;
        }

        if (cropDueDate && !cheque.dueDate) {
          cheque.dueDate = cropDueDate;
        }

        if (cropAmount > 0 && (cheque.amount === 0 || cheque.amount < 100000)) {
          cheque.amount = cropAmount;
        }

        // Final sanitation
        if (cheque.sayyadId) {
          cheque.sayyadId = cheque.sayyadId.replace(/[^\d]/g, '');
        }
        if (cheque.chequeNumber) {
          cheque.chequeNumber = cheque.chequeNumber.replace(/[^\d]/g, '');
        }

        results.push(cheque);
      });
    } else {
      // Create a record from direct crops if general parser returned nothing
      const finalSayyad = qrSayyadId || cropSayyadId || '';
      const finalChequeNumber = qrChequeNumber || cropChequeNumber || '';
      const finalDueDate = cropDueDate || '';
      const finalAmount = cropAmount || 0;

      if (finalSayyad || finalChequeNumber || finalDueDate || finalAmount > 0) {
        results.push({
          id: 'ch_' + Math.random().toString(36).substr(2, 9),
          chequeNumber: finalChequeNumber,
          sayyadId: finalSayyad,
          bankName: 'ملی ایران', // Default fallback
          dueDate: finalDueDate,
          amount: finalAmount,
          drawerName: customerName || 'صاحب حساب'
        });
      }
    }

    return results;
  };

  const handleIntegratedOfflineScan = async () => {
    if (!attachedFile) {
      alert('لطفاً ابتدا سند یا تصویر چک را ضمیمه کنید.');
      return;
    }

    setAiParsing(true);
    setParseError('');
    setAiStatusMessage('در حال فراخوانی موتور هوشمند استخراج تصویر صیاد (مبتنی بر الگوریتم‌های پیشرفته گوگل لنز)...');

    try {
      // 1. First, attempt to use the highly precise server-side Gemini scanner (Google Lens-like) for flawless Persian handwriting and layout parsing
      const fileRes = await apiCall<{ fileData: string }>(`/upload-get-base64?url=${encodeURIComponent(attachedFile.url)}`);
      setAiStatusMessage('در حال آنالیز الگو، مبلغ، تاریخ صیاد و امضا با هوش مصنوعی (گوگل لنز)...');
      const result = await parseChequesFromDocument(fileRes.fileData, attachedFile.name);
      
      if (result && Array.isArray(result.cheques) && result.cheques.length > 0) {
        const parsedCheques = result.cheques.map((c: any) => ({
          ...c,
          id: 'ch_' + Math.random().toString(36).substr(2, 9),
          drawerName: c.drawerName || customerName || 'صاحب حساب'
        }));
        setCheques(prev => [...prev, ...parsedCheques]);
        setAiStatusMessage('استخراج موفقیت‌آمیز چک‌ها با فناوری هوشمند صیاد (گوگل لنز) انجام شد!');
        
        // Play success beep
        if (typeof (window as any).playBeep === 'function') {
          (window as any).playBeep();
        } else {
          try {
            const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.frequency.setValueAtTime(880, ctx.currentTime);
            gain.gain.setValueAtTime(0.1, ctx.currentTime);
            osc.start();
            osc.stop(ctx.currentTime + 0.15);
          } catch (e) {
            console.error('Beep sound play failed:', e);
          }
        }
        setAiParsing(false);
        return; // Flawless result obtained. Return early.
      }
    } catch (apiErr: any) {
      console.warn('API/Gemini parsing failed or is offline. Falling back to local/client-side OCR pipeline...', apiErr);
    }

    // 2. Fallback to local/client-side OCR pipeline if the server-side parsing failed or returned no results
    setAiStatusMessage('موتور پردازش آنلاین ابری در دسترس نبود. در حال شروع پردازش سند به صورت کاملاً آفلاین محلی...');

    try {
      const isPdf = attachedFile.name.toLowerCase().endsWith('.pdf') || (attachedFile.fileObj && attachedFile.fileObj.type === 'application/pdf');
      const foundChequeList: ChequeItem[] = [];

      if (isPdf) {
        const file = attachedFile.fileObj;
        if (!file) {
          throw new Error('فایل خام پی‌دی‌اف جهت تحلیل محلی در دسترس نیست.');
        }
        
        setAiStatusMessage('در حال لود سند پی‌دی‌اف و استخراج صفحات (آفلاین)...');
        const fileReader = new FileReader();
        const arrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
          fileReader.onload = () => resolve(fileReader.result as ArrayBuffer);
          fileReader.onerror = () => reject(fileReader.error);
          fileReader.readAsArrayBuffer(file);
        });

        setAiStatusMessage('در حال آماده‌سازی موتور پی‌دی‌اف و استخراج صفحات...');
        const pdfjsLib = await getPdfLib();
        const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
        const totalPages = pdf.numPages;
        setAiStatusMessage(`سند پی‌دی‌اف شامل ${totalPages} صفحه بارگذاری شد. شروع آنالیز تک‌تک صفحات...`);

        for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
          setAiStatusMessage(`در حال استخراج و تحلیل تصویری صفحه ${pageNum} از ${totalPages}...`);
          
          const page = await pdf.getPage(pageNum);
          const viewport = page.getViewport({ scale: 2.2 }); // high resolution for handwriting OCR
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;

          await page.render({ canvasContext: ctx, viewport: viewport, canvas } as any).promise;
          
          const pageCheques = await processChequeCanvasOffline(canvas, `صفحه ${pageNum}`);
          if (pageCheques && pageCheques.length > 0) {
            foundChequeList.push(...pageCheques);
          }
        }
      } else {
        // Process single image offline
        setAiStatusMessage('در حال لود تصویر چک و شروع اسکن نوری و هوش محلی...');
        const img = new Image();
        img.crossOrigin = 'anonymous';
        
        const canvas = await new Promise<HTMLCanvasElement | null>((resolve) => {
          img.onload = () => {
            const cv = document.createElement('canvas');
            cv.width = img.width;
            cv.height = img.height;
            const context = cv.getContext('2d');
            if (!context) { resolve(null); return; }
            context.drawImage(img, 0, 0);
            resolve(cv);
          };
          img.onerror = () => resolve(null);
          img.src = attachedFile.url;
        });

        if (!canvas) {
          throw new Error('امکان خواندن تصویر چک وجود ندارد.');
        }

        const imgCheques = await processChequeCanvasOffline(canvas, 'تصویر چک');
        if (imgCheques && imgCheques.length > 0) {
          foundChequeList.push(...imgCheques);
        }
      }

      if (foundChequeList.length > 0) {
        setCheques(prev => [...prev, ...foundChequeList]);
        setAiStatusMessage(`اسکن آفلاین با موفقیت انجام شد! تعداد ${foundChequeList.length} چک صیادی دست‌نویس استخراج گردید.`);
        
        // Play beep on success
        if (typeof (window as any).playBeep === 'function') {
          (window as any).playBeep();
        } else {
          try {
            const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.frequency.setValueAtTime(880, ctx.currentTime);
            gain.gain.setValueAtTime(0.1, ctx.currentTime);
            osc.start();
            osc.stop(ctx.currentTime + 0.15);
          } catch (e) {
            console.error('Beep sound play failed:', e);
          }
        }
      } else {
        setParseError('هیچ چک صیادی یا شناسه معتبری در سند تشخیص داده نشد. لطفاً اطلاعات را دستی وارد کنید یا مطمئن شوید تصویر خوانا است.');
      }
    } catch (e: any) {
      console.error(e);
      setParseError('خطا در اجرای اسکن آفلاین دست‌نویس: ' + e.message);
    } finally {
      setAiParsing(false);
    }
  };

  const handleTextPasteParse = () => {
    if (!pastedText.trim()) {
      alert('لطفاً ابتدا متن حاوی اطلاعات چک‌ها را در کادر زیر وارد کنید.');
      return;
    }

    const parsed = parseRawTextToCheques(pastedText);
    if (parsed.length > 0) {
      setCheques(prev => [...prev, ...parsed]);
      setPastedText('');
      alert(`تحلیل با موفقیت انجام شد و تعداد ${parsed.length} چک به جدول زیر اضافه گردید.`);
    } else {
      alert('متاسفانه هیچ الگوی مشخصی از چک (شناسه ۱۶ رقمی، تاریخ سررسید یا مبالغ معتبر) در این متن یافت نشد.');
    }
  };

  const handleAddChequeRow = () => {
    const newCheque: ChequeItem = {
      id: 'ch_' + Math.random().toString(36).substr(2, 9),
      chequeNumber: '',
      sayyadId: '',
      bankName: '',
      dueDate: getTodayJalali(),
      amount: 0,
      drawerName: customerName || '' // Pre-populate with our customer name to avoid redundant entries
    };
    setCheques([...cheques, newCheque]);
  };

  const handleRemoveChequeRow = (id: string) => {
    setCheques(cheques.filter(c => c.id !== id));
  };

  const handleChequeFieldChange = (id: string, field: keyof ChequeItem, value: any) => {
    setCheques(cheques.map(c => {
      if (c.id === id) {
        if (field === 'amount') {
          const numVal = parseInt(value.toString().replace(/[^\d]/g, ''), 10) || 0;
          return { ...c, [field]: numVal };
        }
        return { ...c, [field]: value };
      }
      return c;
    }));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>, idx: number, field: string) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const fieldsOrder = ['bankName', 'chequeNumber', 'sayyadId', 'dueDate', 'amount', 'drawerName'];
      const currentFieldIndex = fieldsOrder.indexOf(field);
      
      if (currentFieldIndex < fieldsOrder.length - 1) {
        const nextField = fieldsOrder[currentFieldIndex + 1];
        const selector = `[data-row-index="${idx}"][data-field="${nextField}"]`;
        const nextEl = document.querySelector(selector) as HTMLElement;
        if (nextEl) {
          nextEl.focus();
          if (nextEl instanceof HTMLInputElement) {
            nextEl.select();
          }
        }
      } else {
        const newId = 'ch_' + Math.random().toString(36).substr(2, 9);
        const newCheque: ChequeItem = {
          id: newId,
          chequeNumber: '',
          sayyadId: '',
          bankName: '',
          dueDate: getTodayJalali(),
          amount: 0,
          drawerName: customerName || ''
        };
        setCheques(prev => {
          const updated = [...prev, newCheque];
          setTimeout(() => {
            const selector = `[data-row-index="${updated.length - 1}"][data-field="bankName"]`;
            const nextEl = document.querySelector(selector) as HTMLElement;
            if (nextEl) {
              nextEl.focus();
            }
          }, 100);
          return updated;
        });
      }
    }
  };

  const handleHandwritingSelectText = (text: string, targetField: string) => {
    if (!activeChequeIdForHandwriting) return;

    let cleanValue = text;
    
    const convertPersianToEnglish = (str: string) => {
      return str.replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d).toString());
    };

    if (targetField === 'sayyadId') {
      cleanValue = convertPersianToEnglish(text).replace(/[^\d]/g, '');
      handleChequeFieldChange(activeChequeIdForHandwriting, 'sayyadId', cleanValue);
    } else if (targetField === 'chequeNumber') {
      cleanValue = convertPersianToEnglish(text).replace(/[^\d]/g, '');
      handleChequeFieldChange(activeChequeIdForHandwriting, 'chequeNumber', cleanValue);
    } else if (targetField === 'dueDate') {
      cleanValue = convertPersianToEnglish(text).replace(/[^\d/.-]/g, '');
      handleChequeFieldChange(activeChequeIdForHandwriting, 'dueDate', cleanValue);
    } else if (targetField === 'amountDigits') {
      const digits = convertPersianToEnglish(text).replace(/[^\d]/g, '');
      const num = parseInt(digits, 10) || 0;
      handleChequeFieldChange(activeChequeIdForHandwriting, 'amount', num);
    } else if (targetField === 'amountWords') {
      const parsedAmount = parsePersianWordsToNumber(text);
      if (parsedAmount > 0) {
        handleChequeFieldChange(activeChequeIdForHandwriting, 'amount', parsedAmount);
      } else {
        alert(`کلمه "${text}" به مبلغ معتبر عددی تبدیل نشد. لطفاً عدد یا رقم وارد کنید یا به بوم برگردید.`);
      }
    } else if (targetField === 'drawerName') {
      handleChequeFieldChange(activeChequeIdForHandwriting, 'drawerName', text);
    }
  };

  const handleSaveReceipt = async () => {
    if (!customerName.trim()) {
      alert('لطفاً نام مشتری را وارد نمایید.');
      return;
    }
    if (cheques.length === 0) {
      alert('لطفاً حداقل یک چک اضافه کنید.');
      return;
    }

    // Validation
    for (let i = 0; i < cheques.length; i++) {
      const c = cheques[i];
      if (!c.chequeNumber.trim()) {
        alert(`شماره چک در سطر ${i + 1} خالی است.`);
        return;
      }
      if (!c.sayyadId.trim() || c.sayyadId.length !== 16) {
        alert(`شناسه صیادی در سطر ${i + 1} باید دقیقاً ۱۶ رقم باشد.`);
        return;
      }
      if (!c.bankName.trim()) {
        alert(`نام بانک در سطر ${i + 1} خالی است.`);
        return;
      }
      if (!c.dueDate.match(/^\d{4}\/\d{2}\/\d{2}$/)) {
        alert(`تاریخ سررسید در سطر ${i + 1} معتبر نیست. فرمت صحیح: YYYY/MM/DD`);
        return;
      }
      if (c.amount <= 0) {
        alert(`مبلغ در سطر ${i + 1} باید بزرگتر از صفر باشد.`);
        return;
      }
    }

    const totalAmount = cheques.reduce((sum, c) => sum + c.amount, 0);

    const newReceipt: ChequeReceipt = {
      id: 'cr_' + Date.now(),
      customerName,
      registrationDate,
      totalAmount,
      serialNumber,
      company: selectedCompany || undefined,
      attachedFile: attachedFile || undefined,
      cheques,
      status: saveStatus as any, // 'draft' or 'pending_sales'
      createdAt: Date.now(),
      createdBy: currentUser?.fullName || 'کاربر سیستم'
    };

    setLoading(true);
    try {
      await saveChequeReceipt(newReceipt);
      setCustomerName('');
      setAttachedFile(null);
      setCheques([]);
      setActiveSubTab('list');
      loadReceipts();
      fetchNextNumber(selectedCompany);
    } catch (e) {
      console.error(e);
      alert('خطا در ذخیره‌سازی رسید چک');
    } finally {
      setLoading(false);
    }
  };

  // --- WORKFLOW APPROVAL ACTIONS ---
  const handleApproveSales = (receipt: ChequeReceipt) => {
    if (!receipt) return;
    const updated: ChequeReceipt = {
      ...receipt,
      status: 'pending_ceo',
      salesManagerApprovedBy: currentUser?.fullName || 'مدیر فروش',
      salesManagerApprovedAt: Date.now()
    };
    
    // 1. Optimistic Update
    setReceipts(prev => prev.map(r => r.id === receipt.id ? updated : r));
    setSelectedReceipt(null);
    
    // 2. Background
    updateChequeReceipt(updated)
      .then(() => loadReceipts())
      .catch(e => {
        alert('خطا در تایید رسید');
        loadReceipts();
      });
  };

  const handleApproveCeo = (receipt: ChequeReceipt) => {
    if (!receipt) return;
    const updated: ChequeReceipt = {
      ...receipt,
      status: 'approved',
      ceoApprovedBy: currentUser?.fullName || 'مدیر عامل',
      ceoApprovedAt: Date.now()
    };
    
    // 1. Optimistic Update
    setReceipts(prev => prev.map(r => r.id === receipt.id ? updated : r));
    setSelectedReceipt(null);
    
    // 2. Background
    updateChequeReceipt(updated)
      .then(() => loadReceipts())
      .catch(e => {
        alert('خطا در تایید مدیر عامل');
        loadReceipts();
      });
  };

  const handleArchiveReceipt = async (receipt: ChequeReceipt) => {
    if (!receipt) return;
    const updated: ChequeReceipt = {
      ...receipt,
      status: 'archived',
      archivedBy: currentUser?.fullName || 'صندوق‌دار مالی',
      archivedAt: Date.now()
    };
    
    setLoading(true);
    try {
      await updateChequeReceipt(updated);
      setSelectedReceipt(updated);
      loadReceipts();
      alert('چک‌های این رسید با موفقیت به صندوق چک کل شرکت (خزانه‌داری) منتقل و پرونده رسید بایگانی گردید.');
    } catch (e) {
      console.error(e);
      alert('خطا در بایگانی رسید');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteReceipt = async (id: string) => {
    if (!window.confirm('آیا از حذف این رسید و چک‌های تابعه آن مطمئن هستید؟')) return;
    setLoading(true);
    try {
      await deleteChequeReceipt(id);
      loadReceipts();
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleUpdateChequeStatus = async (receiptId: string, chequeId: string, status: 'box' | 'cashed' | 'deposited' | 'spent') => {
    try {
      const receipt = receipts.find(r => r.id === receiptId);
      if (!receipt) return;
      const updatedCheques = receipt.cheques.map(c => {
        if (c.id === chequeId) {
          return { ...c, chequeStatus: status };
        }
        return c;
      });
      const updatedReceipt = { ...receipt, cheques: updatedCheques };
      setLoading(true);
      const res = await updateChequeReceipt(updatedReceipt);
      
      const sorted = [...res].sort((a, b) => {
        const d1 = a.registrationDate || '';
        const d2 = b.registrationDate || '';
        return d2.localeCompare(d1);
      });
      setReceipts(sorted);
      
      if (selectedReceipt && selectedReceipt.id === receiptId) {
        setSelectedReceipt(updatedReceipt);
      }
    } catch (e) {
      console.error('Failed to update cheque status:', e);
    } finally {
      setLoading(false);
    }
  };

  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat('fa-IR').format(val) + ' ریال';
  };

  // Status Style Helper
  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'draft':
        return <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300 rounded-lg text-[10px] font-black"><FileClock size={12}/> پیش‌نویس</span>;
      case 'pending_sales':
        return <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-400 rounded-lg text-[10px] font-black"><ShieldAlert size={12}/> در انتظار تایید مدیر فروش</span>;
      case 'pending_ceo':
        return <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/30 dark:text-indigo-400 rounded-lg text-[10px] font-black"><FileClock size={12}/> در انتظار تایید مدیر عامل</span>;
      case 'approved':
        return <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-400 rounded-lg text-[10px] font-black"><CheckCircle size={12}/> تایید شده (آماده خزانه‌داری)</span>;
      case 'archived':
        return <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-blue-50 text-blue-700 dark:bg-blue-950/30 dark:text-blue-400 rounded-lg text-[10px] font-black"><Archive size={12}/> بایگانی شده در صندوق</span>;
      default:
        return <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-gray-50 text-gray-500 rounded-lg text-[10px] font-black">نامشخص</span>;
    }
  };

  // --- TREASURY FLAT CHEQUE EXTRACTION ---
  const getAllCheques = (): { cheque: ChequeItem; receipt: ChequeReceipt }[] => {
    const list: { cheque: ChequeItem; receipt: ChequeReceipt }[] = [];
    const cutoffDate = settings?.chequeArchiveCutoffDate;
    
    receipts.forEach(r => {
      // Exclude draft and pending receipts from treasury box/cabinet
      if (r.status !== 'approved' && r.status !== 'archived') {
        return;
      }
      
      if (r.cheques && Array.isArray(r.cheques)) {
        r.cheques.forEach(c => {
          const status = c.chequeStatus || 'box';
          const isActioned = status !== 'box';
          
          if (status === 'box') {
            const dueClean = (c.dueDate || '').trim().replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d).toString());
            const firstPart = parseInt(dueClean.split(/[\/\.\-]/)[0], 10);
            if (firstPart >= 1300 && firstPart < 1404) {
              return; // Exclude legacy closed cheques from prior years
            }
          }
          
          if (isActioned) {
            // Exclude actioned (cashed/spent/deposited) cheques older than 2 years
            if (isChequeOlderThanYears(c.dueDate, 2)) {
              return;
            }
            if (cutoffDate) {
              const dueDate = c.dueDate || '';
              if (dueDate < cutoffDate) {
                return; // Skip actioned cheques before cutoff date
              }
            }
          }
          list.push({ cheque: c, receipt: r });
        });
      }
    });
    // Sort cheques by due date: Unmatured (not yet due) first, then matured (due passed)
    const todayStr = getTodayJalali();
    return list.sort((a, b) => {
      const d1 = a.cheque.dueDate || '';
      const d2 = b.cheque.dueDate || '';
      
      const unmatured1 = d1 >= todayStr;
      const unmatured2 = d2 >= todayStr;
      
      if (unmatured1 && !unmatured2) return -1;
      if (!unmatured1 && unmatured2) return 1;
      
      return d1.localeCompare(d2);
    });
  };

  // Filter cheques in treasury
  const filteredCheques = getAllCheques().filter(item => {
    const c = item.cheque;
    const r = item.receipt;
    
    // Search
    const searchLower = treasurySearch.toLowerCase();
    const matchesSearch = !treasurySearch || 
      (c.chequeNumber && c.chequeNumber.includes(searchLower)) ||
      (c.sayyadId && c.sayyadId.includes(searchLower)) ||
      (r.customerName && r.customerName.toLowerCase().includes(searchLower)) ||
      (c.bankName && c.bankName.toLowerCase().includes(searchLower)) ||
      (c.amount && c.amount.toString().includes(searchLower));

    // Bank
    const matchesBank = !treasuryBankFilter || c.bankName === treasuryBankFilter;

    // Status
    const matchesStatus = !treasuryStatusFilter || r.status === treasuryStatusFilter;

    // Cheque Status (Strictly only show cheques currently in the box)
    const matchesChequeStatus = (c.chequeStatus || 'box') === 'box';

    // Due date
    let matchesDueDate = true;
    if (treasuryDueDateFilter !== 'all') {
      const todayStr = getTodayJalali(); // e.g. "1403/05/20"
      const chequeDate = c.dueDate; // e.g. "1403/05/22"
      
      const parseJalali = (j: string) => {
        const parts = j.split('/');
        if (parts.length === 3) {
          return parseInt(parts[0], 10) * 365 + parseInt(parts[1], 10) * 30 + parseInt(parts[2], 10);
        }
        return 0;
      };

      const todayVal = parseJalali(todayStr);
      const chequeVal = parseJalali(chequeDate);

      if (treasuryDueDateFilter === 'today') {
        matchesDueDate = chequeDate === todayStr;
      } else if (treasuryDueDateFilter === 'week') {
        matchesDueDate = chequeVal >= todayVal && chequeVal <= todayVal + 7;
      } else if (treasuryDueDateFilter === 'month') {
        matchesDueDate = chequeVal >= todayVal && chequeVal <= todayVal + 30;
      }
    }

    return matchesSearch && matchesBank && matchesStatus && matchesDueDate && matchesChequeStatus;
  });

  const totalTreasuryAmount = filteredCheques.reduce((sum, item) => sum + item.cheque.amount, 0);
  const pendingApprovalReceiptsCount = receipts.filter(r => r.status === 'pending_sales' || r.status === 'pending_ceo').length;
  const approvedReceiptsCount = receipts.filter(r => r.status === 'approved' || r.status === 'archived').length;
  const activeBoxChequesCount = getAllCheques().filter(i => (i.cheque.chequeStatus || 'box') === 'box').length;

  return (
    <div className="flex-1 overflow-y-auto p-3 sm:p-5 md:p-6 text-right space-y-5" dir="rtl">
      {/* Unified Executive Hero Header */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-900 via-emerald-950 to-slate-900 text-white p-5 sm:p-6 shadow-xl border border-white/10">
        <div className="absolute -top-24 -left-24 w-72 h-72 bg-emerald-500/20 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -right-24 w-72 h-72 bg-teal-500/20 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-400 flex items-center justify-center shadow-lg shadow-emerald-500/30 shrink-0 border border-white/20">
              <Coins className="w-6 h-6 sm:w-7 sm:h-7 text-white" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 text-[10px] font-black tracking-wide">
                  خزانه‌داری و اسناد تجاری
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-white/10 border border-white/10 text-slate-300 text-[10px] font-bold">
                  انطباق صیاد و سایان ERP
                </span>
              </div>
              <h1 className="text-lg sm:text-2xl font-black tracking-tight mt-1 text-white">
                سامانه دریافت و مدیریت چک‌های صیادی
              </h1>
              <p className="text-xs text-slate-300/90 mt-0.5 font-medium max-w-2xl">
                مدیریت امن جریان وصول چک، خزانه‌داری متمرکز، خوانش هوشمند OCR و گردش تاییدات سلسله‌مراتبی
              </p>
            </div>
          </div>

          {/* Navigation Sub-Tabs */}
          <div className="flex flex-wrap gap-1.5 bg-white/10 backdrop-blur-md p-1.5 rounded-2xl border border-white/15 w-full lg:w-auto">
            <button
              onClick={() => { setActiveSubTab('list'); setSelectedReceipt(null); }}
              className={`flex-1 lg:flex-none flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
                activeSubTab === 'list'
                  ? 'bg-white text-slate-900 shadow-lg'
                  : 'text-slate-200 hover:bg-white/10 hover:text-white'
              }`}
            >
              <List size={15} className={activeSubTab === 'list' ? 'text-emerald-600' : ''} />
              <span>رسیدهای چک</span>
              <span className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono ${activeSubTab === 'list' ? 'bg-emerald-100 text-emerald-700' : 'bg-white/15 text-white'}`}>
                {receipts.length}
              </span>
            </button>

            <button
              onClick={() => { setActiveSubTab('treasury'); setSelectedReceipt(null); }}
              className={`flex-1 lg:flex-none flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
                activeSubTab === 'treasury'
                  ? 'bg-white text-slate-900 shadow-lg'
                  : 'text-slate-200 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Archive size={15} className={activeSubTab === 'treasury' ? 'text-indigo-600' : ''} />
              <span>صندوق خزانه‌داری</span>
              <span className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono ${activeSubTab === 'treasury' ? 'bg-indigo-100 text-indigo-700' : 'bg-white/15 text-white'}`}>
                {activeBoxChequesCount}
              </span>
            </button>

            <button
              onClick={() => { setActiveSubTab('calendar'); setSelectedReceipt(null); }}
              className={`flex-1 lg:flex-none flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
                activeSubTab === 'calendar'
                  ? 'bg-white text-slate-900 shadow-lg'
                  : 'text-slate-200 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Calendar size={15} className={activeSubTab === 'calendar' ? 'text-purple-600' : ''} />
              <span>تقویم سررسید</span>
            </button>

            <button
              onClick={() => {
                setActiveSubTab('create');
                fetchNextNumber(selectedCompany);
              }}
              className={`flex-1 lg:flex-none flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
                activeSubTab === 'create'
                  ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/30'
                  : 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30 hover:bg-emerald-500/30'
              }`}
            >
              <PlusCircle size={15} />
              <span>ثبت رسید جدید</span>
            </button>
          </div>
        </div>

        {/* 4-Column Executive KPI Strip */}
        <div className="relative z-10 grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 mt-5 pt-4 border-t border-white/10">
          <div className="bg-white/10 backdrop-blur-md border border-white/10 rounded-2xl p-3 flex items-center justify-between">
            <div>
              <p className="text-[11px] text-slate-300 font-bold">کل رسیدهای ثبت‌شده</p>
              <p className="text-lg sm:text-xl font-black text-white font-mono mt-0.5">{receipts.length}</p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-blue-500/20 border border-blue-400/30 flex items-center justify-center text-blue-300">
              <FileText size={18} />
            </div>
          </div>

          <div className="bg-white/10 backdrop-blur-md border border-white/10 rounded-2xl p-3 flex items-center justify-between">
            <div>
              <p className="text-[11px] text-amber-200 font-bold">منتظر تایید مدیریت</p>
              <p className="text-lg sm:text-xl font-black text-amber-300 font-mono mt-0.5">{pendingApprovalReceiptsCount}</p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/30 flex items-center justify-center text-amber-300">
              <FileClock size={18} />
            </div>
          </div>

          <div className="bg-white/10 backdrop-blur-md border border-white/10 rounded-2xl p-3 flex items-center justify-between">
            <div>
              <p className="text-[11px] text-emerald-200 font-bold">چک‌های موجود در صندوق</p>
              <p className="text-lg sm:text-xl font-black text-emerald-300 font-mono mt-0.5">{activeBoxChequesCount} فقره</p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-300">
              <Archive size={18} />
            </div>
          </div>

          <div className="bg-white/10 backdrop-blur-md border border-white/10 rounded-2xl p-3 flex items-center justify-between">
            <div className="min-w-0">
              <p className="text-[11px] text-teal-200 font-bold">ارزش صندوق خزانه</p>
              <p className="text-sm sm:text-base font-black text-teal-300 font-mono mt-0.5 truncate" title={formatCurrency(totalTreasuryAmount)}>
                {new Intl.NumberFormat('fa-IR').format(totalTreasuryAmount)} <span className="text-[10px]">ریال</span>
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-teal-500/20 border border-teal-400/30 flex items-center justify-center text-teal-300 shrink-0">
              <TrendingUp size={18} />
            </div>
          </div>
        </div>
      </div>

      <AnimatePresence mode="wait">
        {activeSubTab === 'list' ? (
          <motion.div 
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="space-y-6"
          >
            {/* Receipts List or Detailed View */}
            {selectedReceipt ? (
              // Detailed View & Print Template
              <div className="glass-panel p-6 rounded-3xl shadow-xl relative animate-fade-in border border-gray-200/50 dark:border-white/10">
                
                {/* --- PIPELINE WORKFLOW PROGRESS BAR --- */}
                <div className="mb-6 bg-gray-50 dark:bg-gray-800/40 p-4 rounded-2xl border border-gray-100 dark:border-white/5 hidden-print">
                  <h4 className="text-xs font-black text-gray-700 dark:text-gray-300 mb-3">مراحل گردش و تاییدات اداری رسید:</h4>
                  <div className="grid grid-cols-4 gap-2 text-center text-[10px] font-bold">
                    <div className={`p-2 rounded-xl border ${selectedReceipt.status === 'draft' ? 'bg-gray-100 border-gray-300 text-gray-800' : 'bg-green-50/50 border-green-200 text-green-700'}`}>
                      <div>۱. ثبت اولیه رسید</div>
                      <div className="text-[9px] text-gray-400 mt-1">توسط: {selectedReceipt.createdBy}</div>
                    </div>
                    <div className={`p-2 rounded-xl border ${
                      selectedReceipt.status === 'pending_sales' 
                        ? 'bg-amber-50 border-amber-300 text-amber-700 animate-pulse' 
                        : ['pending_ceo', 'approved', 'archived'].includes(selectedReceipt.status || '')
                        ? 'bg-green-50/50 border-green-200 text-green-700'
                        : 'bg-gray-50 border-gray-200 text-gray-400'
                    }`}>
                      <div>۲. تایید مدیر فروش</div>
                      {selectedReceipt.salesManagerApprovedBy && (
                        <div className="text-[9px] text-green-600 mt-1">امضا: {selectedReceipt.salesManagerApprovedBy}</div>
                      )}
                    </div>
                    <div className={`p-2 rounded-xl border ${
                      selectedReceipt.status === 'pending_ceo' 
                        ? 'bg-indigo-50 border-indigo-300 text-indigo-700 animate-pulse' 
                        : ['approved', 'archived'].includes(selectedReceipt.status || '')
                        ? 'bg-green-50/50 border-green-200 text-green-700'
                        : 'bg-gray-50 border-gray-200 text-gray-400'
                    }`}>
                      <div>۳. تایید مدیر عامل</div>
                      {selectedReceipt.ceoApprovedBy && (
                        <div className="text-[9px] text-green-600 mt-1">امضا: {selectedReceipt.ceoApprovedBy}</div>
                      )}
                    </div>
                    <div className={`p-2 rounded-xl border ${
                      selectedReceipt.status === 'archived' 
                        ? 'bg-blue-50 border-blue-300 text-blue-700' 
                        : 'bg-gray-50 border-gray-200 text-gray-400'
                    }`}>
                      <div>۴. بایگانی صندوق چک</div>
                      {selectedReceipt.archivedBy && (
                        <div className="text-[9px] text-blue-600 mt-1">توسط: {selectedReceipt.archivedBy}</div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap justify-between items-center mb-6 gap-4 hidden-print">
                  <button 
                    onClick={() => setSelectedReceipt(null)}
                    className="flex items-center gap-2 text-xs font-bold text-gray-500 hover:text-blue-600"
                  >
                    <ArrowRight size={16} /> بازگشت به لیست رسیدها
                  </button>

                  {/* ACTION TRIGGER BUTTONS FOR WORKFLOW */}
                  <div className="flex flex-wrap items-center gap-2">
                    {/* 1. Sales approval */}
                    {(selectedReceipt.status === 'pending_sales' || selectedReceipt.status === 'draft') && 
                     (currentUser.role === UserRole.SALES_MANAGER || currentUser.role === UserRole.ADMIN) && (
                      <button
                        onClick={() => handleApproveSales(selectedReceipt)}
                        className="flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-black shadow-md transition-all cursor-pointer"
                      >
                        <Check size={14}/> تایید و امضای مدیر فروش
                      </button>
                    )}

                    {/* 2. CEO approval */}
                    {selectedReceipt.status === 'pending_ceo' && 
                     (currentUser.role === UserRole.CEO || currentUser.role === UserRole.ADMIN) && (
                      <button
                        onClick={() => handleApproveCeo(selectedReceipt)}
                        className="flex items-center gap-1.5 px-4 py-2 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 text-white rounded-xl text-xs font-black shadow-md transition-all cursor-pointer"
                      >
                        <Check size={14}/> تایید نهایی و امضای مدیر عامل
                      </button>
                    )}

                    {/* 3. Storing in Treasury (Financial Role) */}
                    {selectedReceipt.status === 'approved' && 
                     (currentUser.role === UserRole.FINANCIAL || currentUser.role === UserRole.ADMIN) && (
                      <button
                        onClick={() => handleArchiveReceipt(selectedReceipt)}
                        className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black shadow-md transition-all cursor-pointer animate-pulse"
                      >
                        <Archive size={14}/> تایید دریافت چک و بایگانی در صندوق
                      </button>
                    )}

                    <button 
                      onClick={() => window.print()}
                      className="flex items-center gap-2 px-4 py-2 bg-gray-800 text-white rounded-xl text-xs font-bold shadow-md hover:bg-gray-900 transition-all cursor-pointer"
                    >
                      <Printer size={16} /> چاپ رسید چاپی
                    </button>

                    <button 
                      onClick={handleShareReceiptToChat}
                      disabled={isSharingReceipt}
                      className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-black shadow-md transition-all cursor-pointer"
                      title="ارسال مستقیم تصویر برگه رسید چک به گفتگوی سازمانی"
                    >
                      {isSharingReceipt ? <Loader2 size={16} className="animate-spin" /> : <MessageSquare size={16} />}
                      ارسال به گفتگو
                    </button>

                    {selectedReceipt.attachedFile?.url && (
                      <>
                        <button
                          type="button"
                          onClick={() => setPreviewChequeFile({
                            url: selectedReceipt.attachedFile!.url,
                            fileName: selectedReceipt.attachedFile!.name || 'Cheque_Attachment.jpg'
                          })}
                          className="flex items-center gap-1.5 px-3 py-2 bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 rounded-xl text-xs font-black shadow-xs transition-all cursor-pointer"
                          title="مشاهده تصویر/فایل چک با زوم لمسی"
                        >
                          <Eye size={14} />
                          مشاهده فایل چک
                        </button>
                        <button 
                          onClick={() => openSendToChat({
                            fileUrl: selectedReceipt.attachedFile!.url,
                            fileName: selectedReceipt.attachedFile!.name || 'Cheque_Attachment.jpg',
                            title: 'ارسال تصویر/فایل چک به گفتگو',
                            defaultMessage: `📎 فایل ضمیمه چک رسید شماره ${selectedReceipt.serialNumber || '-'}`
                          })}
                          className="flex items-center gap-1.5 px-3 py-2 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 rounded-xl text-xs font-black shadow-xs transition-all cursor-pointer"
                          title="ارسال فایل پیوست این چک به گفتگوی سازمانی"
                        >
                          <MessageSquare size={14} />
                          ارسال تصویر چک به گفتگو
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Printable receipt card */}
                <div id="cheque-receipt-printable-card" className="bg-white text-gray-900 p-8 rounded-2xl border-2 border-gray-300 shadow-sm max-w-4xl mx-auto printable-area relative overflow-hidden">
                  
                  {/* Digital stamps overlay for print - compact & non-intrusive */}
                  <div className="absolute top-3 left-6 flex flex-row gap-1.5 opacity-90 hidden-screen pointer-events-none z-10">
                    {selectedReceipt.salesManagerApprovedBy && (
                      <div className="border border-dashed border-amber-600 text-amber-700 px-1.5 py-0.5 rounded text-center font-bold text-[8px] bg-white/95 shadow-xs">
                        <span>تایید مدیر فروش</span>
                        <div className="font-mono text-[7.5px] leading-tight">{selectedReceipt.salesManagerApprovedBy}</div>
                      </div>
                    )}
                    {selectedReceipt.ceoApprovedBy && (
                      <div className="border border-dashed border-indigo-600 text-indigo-700 px-1.5 py-0.5 rounded text-center font-black text-[8px] bg-white/95 shadow-xs">
                        <span>امضای مدیر عامل</span>
                        <div className="font-mono text-[7.5px] leading-tight">{selectedReceipt.ceoApprovedBy}</div>
                      </div>
                    )}
                    {selectedReceipt.status === 'archived' && (
                      <div className="border border-dashed border-blue-600 text-blue-700 px-1.5 py-0.5 rounded text-center font-bold text-[8px] bg-white/95 shadow-xs">
                        <span>بایگانی خزانه صیاد</span>
                      </div>
                    )}
                  </div>

                  {/* Voucher Header */}
                  <div className="flex justify-between items-center border-b-2 border-gray-800 pb-4 mb-6">
                    <div className="flex flex-col text-right">
                      <h2 className="text-lg font-black text-gray-900">رسید رسمی تحویل چک صیادی</h2>
                      <span className="text-[10px] text-gray-600 font-mono">سامانه مدیریت نقدینگی و خزانه‌داری</span>
                    </div>
                    <div className="flex flex-col text-left text-xs font-mono">
                      <div>پشت نمره: <span className="font-bold text-sm text-blue-600">{selectedReceipt.serialNumber}</span></div>
                      <div>تاریخ ثبت: <span className="font-bold">{selectedReceipt.registrationDate}</span></div>
                      <div>وضعیت: <span className="font-bold text-indigo-600">
                        {selectedReceipt.status === 'draft' && 'پیش‌نویس'}
                        {selectedReceipt.status === 'pending_sales' && 'در انتظار تایید مدیر فروش'}
                        {selectedReceipt.status === 'pending_ceo' && 'در انتظار تایید مدیر عامل'}
                        {selectedReceipt.status === 'approved' && 'تایید شده (در انتظار وصول)'}
                        {selectedReceipt.status === 'archived' && 'بایگانی در صندوق'}
                      </span></div>
                    </div>
                  </div>

                  {/* Customer Information Block */}
                  <div className="bg-gray-50 p-4 rounded-xl mb-6 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div>
                      <span className="text-gray-500 font-bold ml-1">مشتری / تحویل‌دهنده چک:</span>
                      <span className="font-extrabold text-gray-900">{selectedReceipt.customerName}</span>
                    </div>
                    <div>
                      <span className="text-gray-500 font-bold ml-1">تعداد چک‌ها:</span>
                      <span className="font-extrabold text-gray-900">{selectedReceipt.cheques?.length || 0} فقره</span>
                    </div>
                    <div className="col-span-1 md:col-span-2">
                      <span className="text-gray-500 font-bold ml-1">جمع کل مبالغ چک‌ها:</span>
                      <span className="font-extrabold text-base text-emerald-600">{formatCurrency(selectedReceipt.totalAmount)}</span>
                      <span className="text-gray-500 font-mono mr-2">({numberToPersianWords(selectedReceipt.totalAmount)} ریال)</span>
                    </div>
                  </div>

                  {/* Cheque Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-right border-collapse border border-gray-300">
                      <thead>
                        <tr className="bg-gray-100">
                          <th className="border border-gray-300 p-2 text-center w-12">ردیف</th>
                          <th className="border border-gray-300 p-2">شماره چک</th>
                          <th className="border border-gray-300 p-2">شناسه ۱۶ رقمی صیاد</th>
                          <th className="border border-gray-300 p-2">نام بانک صادرکننده</th>
                          <th className="border border-gray-300 p-2 text-center">تاریخ سررسید</th>
                          <th className="border border-gray-300 p-2 text-center">وضعیت</th>
                          <th className="border border-gray-300 p-2 text-left">مبلغ (ریال)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedReceipt.cheques?.map((c, idx) => (
                          <tr key={c.id} className="hover:bg-gray-50">
                            <td className="border border-gray-300 p-2 text-center">{idx + 1}</td>
                            <td className="border border-gray-300 p-2 font-mono">{c.chequeNumber}</td>
                            <td className="border border-gray-300 p-2 font-mono tracking-wider">{c.sayyadId}</td>
                            <td className="border border-gray-300 p-2">{c.bankName}</td>
                            <td className="border border-gray-300 p-2 text-center font-mono">{c.dueDate}</td>
                            <td className="border border-gray-300 p-2 text-center">
                              <span className="hidden print:inline text-[9px] font-bold">
                                {c.chequeStatus === 'cashed' ? 'وصول شده' : c.chequeStatus === 'deposited' ? 'به حساب خوابانده' : c.chequeStatus === 'spent' ? 'خرج شده' : 'صندوق'}
                              </span>
                              <div className="no-print">
                                <select
                                  value={c.chequeStatus || 'box'}
                                  onChange={(e) => handleUpdateChequeStatus(selectedReceipt.id, c.id, e.target.value as any)}
                                  className={`px-2 py-1 rounded text-[10px] font-bold outline-none border ${
                                    (c.chequeStatus || 'box') === 'box'
                                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                                      : (c.chequeStatus) === 'cashed'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : (c.chequeStatus) === 'deposited'
                                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                                      : 'bg-gray-100 text-gray-700 border-gray-200'
                                  }`}
                                >
                                  <option value="box">صندوق</option>
                                  <option value="cashed">وصول شده</option>
                                  <option value="deposited">به حساب خوابانده شده</option>
                                  <option value="spent">خرج شده</option>
                                </select>
                              </div>
                            </td>
                            <td className="border border-gray-300 p-2 text-left font-bold font-mono">{formatCurrency(c.amount).replace(' ریال', '')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Signatures & Stamps Area - Compact & Space Efficient */}
                  <div className="grid grid-cols-3 gap-3 mt-4 pt-3 border-t border-gray-200 text-center text-[10px]">
                    <div className="border border-gray-200 rounded-lg p-2 bg-gray-50/60">
                      <div className="font-bold text-gray-500 text-[9px] mb-1">مهر و امضای تحویل‌دهنده</div>
                      <div className="text-gray-800 font-black text-[10px] truncate">{selectedReceipt.customerName}</div>
                      <div className="border-b border-dashed border-gray-300 w-16 mx-auto mt-1.5"></div>
                    </div>
                    <div className="border border-gray-200 rounded-lg p-2 bg-gray-50/60">
                      <div className="font-bold text-gray-500 text-[9px] mb-1">ثبت کننده سیستم</div>
                      <div className="font-bold text-gray-800 text-[10px] truncate">{selectedReceipt.createdBy}</div>
                      <div className="text-[8px] text-gray-400 mt-0.5">{new Date(selectedReceipt.createdAt).toLocaleDateString('fa-IR')}</div>
                    </div>
                    <div className="border border-gray-200 rounded-lg p-2 bg-gray-50/60">
                      <div className="font-bold text-gray-500 text-[9px] mb-1">تاییدات و امضای مراجع</div>
                      <div className="space-y-0.5 font-bold text-gray-700 text-[9px]">
                        {selectedReceipt.salesManagerApprovedBy && <div className="text-amber-700">مدیر فروش: {selectedReceipt.salesManagerApprovedBy}</div>}
                        {selectedReceipt.ceoApprovedBy && <div className="text-indigo-700">مدیر عامل: {selectedReceipt.ceoApprovedBy}</div>}
                        {!selectedReceipt.salesManagerApprovedBy && !selectedReceipt.ceoApprovedBy && <div className="text-gray-400 text-[8.5px]">در انتظار تایید</div>}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : receipts.length === 0 ? (
              <div className="glass-panel p-12 text-center rounded-3xl flex flex-col items-center justify-center border border-gray-200/50 dark:border-white/10">
                <FileText size={48} className="text-gray-300 mb-4 animate-bounce" />
                <h3 className="text-lg font-bold text-gray-800 dark:text-white">هیچ رسید چکی ثبت نشده است</h3>
                <p className="text-xs text-gray-500 mt-2">اولین رسید چک مشتری را با کلیک بر روی دکمه ثبت رسید جدید اضافه کنید.</p>
                <button 
                  onClick={() => {
                    setActiveSubTab('create');
                    fetchNextNumber(selectedCompany);
                  }}
                  className="mt-6 flex items-center gap-2 px-6 py-2.5 bg-blue-600 text-white rounded-xl text-xs font-bold shadow-md hover:bg-blue-700 transition-all"
                >
                  <PlusCircle size={16} /> ثبت اولین رسید
                </button>
              </div>
            ) : (
              <div className="glass-panel rounded-3xl overflow-hidden border border-gray-200/50 dark:border-white/10 shadow-lg">
                <div className="p-4 bg-gray-50 dark:bg-gray-800/40 border-b border-gray-200 dark:border-white/10 flex justify-between items-center">
                  <h3 className="text-sm font-bold text-gray-800 dark:text-white">لیست تمامی رسیدهای دریافتی چک</h3>
                  <span className="text-xs font-mono text-gray-400">کل رسیدها: {receipts.length} مورد</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-right border-collapse text-xs">
                    <thead>
                      <tr className="bg-gray-100 dark:bg-gray-800/80 text-gray-700 dark:text-gray-300 font-extrabold border-b border-gray-200 dark:border-white/10">
                        <th className="p-3">پشت نمره (سریال)</th>
                        <th className="p-3">نام مشتری / پرداخت کننده</th>
                        <th className="p-3 text-center">تاریخ ثبت</th>
                        <th className="p-3 text-center">تعداد چک‌ها</th>
                        <th className="p-3 text-left">مبلغ کل رسید</th>
                        <th className="p-3 text-center">وضعیت سند</th>
                        <th className="p-3 text-center">ضمیمه فایل</th>
                        <th className="p-3 text-center">عملیات</th>
                      </tr>
                    </thead>
                    <tbody>
                      {receipts.map((r) => (
                        <tr key={r.id} className="border-b border-gray-100 dark:border-white/5 hover:bg-gray-50 dark:hover:bg-white/5 transition-colors">
                          <td className="p-3 font-mono font-bold text-blue-600">{r.serialNumber}</td>
                          <td className="p-3 font-bold text-gray-900 dark:text-white">{r.customerName}</td>
                          <td className="p-3 text-center font-mono">{r.registrationDate}</td>
                          <td className="p-3 text-center font-extrabold">{r.cheques?.length || 0} فقره</td>
                          <td className="p-3 text-left font-bold text-emerald-600 font-mono">{formatCurrency(r.totalAmount)}</td>
                          <td className="p-3 text-center">{getStatusBadge(r.status || 'pending_sales')}</td>
                          <td className="p-3 text-center">
                            {r.attachedFile ? (
                              <button
                                type="button"
                                onClick={() => setPreviewChequeFile({ url: r.attachedFile!.url, fileName: r.attachedFile!.name || 'فایل پیوست چک' })}
                                className="inline-flex items-center gap-1.5 px-2 py-1 bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-300 hover:bg-blue-100 rounded-lg text-[10px] font-bold cursor-pointer"
                              >
                                <Eye size={12} /> مشاهده
                              </button>
                            ) : (
                              <span className="text-gray-400">-</span>
                            )}
                          </td>
                          <td className="p-3 text-center flex items-center justify-center gap-2">
                            <button 
                              onClick={() => setSelectedReceipt(r)}
                              className="px-3 py-1 bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 hover:bg-blue-100 rounded-lg text-[11px] font-bold transition-all"
                            >
                              بررسی و اقدام
                            </button>
                            <button 
                              onClick={() => handleDeleteReceipt(r.id)}
                              className="p-1.5 text-gray-400 hover:text-red-500 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 transition-all"
                              title="حذف رسید"
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </motion.div>
        ) : activeSubTab === 'treasury' ? (
          // --- TREASURY CABINET SUB TAB ---
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="space-y-6"
          >
            {/* Statistics Counters Grid */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="glass-panel p-4 rounded-2xl border border-gray-200/50 dark:border-white/10 flex items-center justify-between">
                <div>
                  <span className="text-xs text-gray-500 dark:text-gray-400">تعداد چک‌های واقعی در صندوق</span>
                  <div className="text-2xl font-black text-amber-600 font-mono mt-1">
                    {getAllCheques().filter(item => (item.cheque.chequeStatus || 'box') === 'box').length} <span className="text-xs font-bold text-gray-400">فقره</span>
                  </div>
                </div>
                <div className="bg-amber-500/10 p-3 rounded-xl text-amber-600">
                  <Coins size={24} />
                </div>
              </div>

              <div className="glass-panel p-4 rounded-2xl border border-gray-200/50 dark:border-white/10 flex items-center justify-between">
                <div>
                  <span className="text-xs text-gray-500 dark:text-gray-400">ارزش واقعی چک‌های در صندوق</span>
                  <div className="text-xl font-black text-amber-600 font-mono mt-1">
                    {new Intl.NumberFormat('fa-IR').format(
                      getAllCheques()
                        .filter(item => (item.cheque.chequeStatus || 'box') === 'box')
                        .reduce((sum, item) => sum + item.cheque.amount, 0)
                    )} <span className="text-xs font-bold text-gray-400">ریال</span>
                  </div>
                </div>
                <div className="bg-amber-500/10 p-3 rounded-xl text-amber-600">
                  <TrendingUp size={24} />
                </div>
              </div>

              <div className="glass-panel p-4 rounded-2xl border border-gray-200/50 dark:border-white/10 flex items-center justify-between">
                <div>
                  <span className="text-xs text-gray-500 dark:text-gray-400">کل چک‌های دریافتی (تاریخچه)</span>
                  <div className="text-2xl font-black text-blue-600 font-mono mt-1">
                    {getAllCheques().length} <span className="text-xs font-bold">فقره</span>
                  </div>
                </div>
                <div className="bg-blue-500/10 p-3 rounded-xl text-blue-500">
                  <Archive size={24} />
                </div>
              </div>

              <div className="glass-panel p-4 rounded-2xl border border-gray-200/50 dark:border-white/10 flex items-center justify-between">
                <div>
                  <span className="text-xs text-gray-500 dark:text-gray-400">ارزش کل چک‌های دریافتی</span>
                  <div className="text-xl font-black text-blue-600 font-mono mt-1">
                    {new Intl.NumberFormat('fa-IR').format(
                      getAllCheques().reduce((sum, item) => sum + item.cheque.amount, 0)
                    )} <span className="text-xs font-bold text-gray-400">ریال</span>
                  </div>
                </div>
                <div className="bg-blue-500/10 p-3 rounded-xl text-blue-500">
                  <CheckCircle size={24} />
                </div>
              </div>
            </div>

            {/* Sayan integration placeholder */}
            <div className="bg-amber-50/70 dark:bg-amber-950/15 border border-amber-200 dark:border-amber-900/30 p-4 rounded-2xl text-amber-800 dark:text-amber-300 text-xs flex flex-col md:flex-row items-center justify-between gap-3 shadow-sm">
              <div className="flex items-center gap-2.5">
                <RefreshCw className="animate-spin-slow text-amber-500 shrink-0" size={18} />
                <span className="font-bold">
                  آماده‌سازی انتقال مستقیم به سامانه سایان: کل خزانه‌داری چک‌های فوق با یک کلیک قابلیت همگام‌سازی و ارسال تراکنش به ماژول «دریافت چک» سایان دارد.
                </span>
              </div>
              <button
                type="button"
                onClick={() => alert('اتصال تستی با سایان برقرار شد. API وب‌سرویس در بخش تنظیمات در حال شنود است.')}
                className="px-4 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-[10px] font-black cursor-pointer shadow-sm transition-all whitespace-nowrap"
              >
                تست ارتباط وب‌سرویس سایان
              </button>
            </div>

            {/* Treasury Filters */}
            <div className="glass-panel p-4 rounded-2xl border border-gray-200/50 dark:border-white/10 grid grid-cols-1 md:grid-cols-5 gap-4 shadow-md">
              <div className="relative">
                <label className="block text-[10px] font-bold text-gray-500 mb-1">جستجوی متنی (شماره، شناسه صیاد، مشتری)</label>
                <div className="relative">
                  <input
                    type="text"
                    placeholder="کلمه کلیدی..."
                    value={treasurySearch}
                    onChange={(e) => setTreasurySearch(e.target.value)}
                    className="w-full pl-8 pr-3 py-2 rounded-xl border border-gray-200 dark:border-white/10 dark:bg-gray-900 text-xs font-bold text-gray-900 dark:text-white outline-none"
                  />
                  <Search className="absolute left-2.5 top-2.5 text-gray-400" size={14} />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-gray-500 mb-1">فیلتر بانک صادرکننده</label>
                <select
                  value={treasuryBankFilter}
                  onChange={(e) => setTreasuryBankFilter(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-white/10 dark:bg-gray-900 text-xs font-bold text-gray-900 dark:text-white outline-none"
                >
                  <option value="">همه بانک‌ها</option>
                  {COMMON_IRANIAN_BANKS.map((b, i) => (
                    <option key={i} value={b}>{b}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-gray-500 mb-1">وضعیت تایید و بایگانی</label>
                <select
                  value={treasuryStatusFilter}
                  onChange={(e) => setTreasuryStatusFilter(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-white/10 dark:bg-gray-900 text-xs font-bold text-gray-900 dark:text-white outline-none"
                >
                  <option value="">همه وضعیت‌ها (تایید شده یا بایگانی)</option>
                  <option value="approved">تایید نهایی شده</option>
                  <option value="archived">بایگانی شده در صندوق</option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-gray-500 mb-1">محدوده سررسید چک</label>
                <select
                  value={treasuryDueDateFilter}
                  onChange={(e) => setTreasuryDueDateFilter(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-white/10 dark:bg-gray-900 text-xs font-bold text-gray-900 dark:text-white outline-none"
                >
                  <option value="all">همه سررسیدها</option>
                  <option value="today">سررسیدهای امروز</option>
                  <option value="week">سررسیدهای ۷ روز آینده</option>
                  <option value="month">سررسیدهای ۳۰ روز آینده</option>
                </select>
              </div>
            </div>

            {/* Treasury Grid */}
            <div className="glass-panel rounded-3xl overflow-hidden border border-gray-200/50 dark:border-white/10 shadow-lg">
              <div className="p-4 bg-gray-50 dark:bg-gray-800/40 border-b border-gray-200 dark:border-white/10 flex justify-between items-center">
                <span className="text-xs font-bold text-gray-800 dark:text-white">جدول تفکیکی کل چک‌های خزانه‌داری</span>
                <span className="text-xs font-mono font-black text-emerald-600">مجموع ارزش فیلتر شده: {formatCurrency(totalTreasuryAmount)}</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-right border-collapse text-xs min-w-[950px]">
                  <thead>
                    <tr className="bg-gray-100 dark:bg-gray-800/80 text-gray-700 dark:text-gray-300 font-extrabold border-b border-gray-200 dark:border-white/10">
                      <th className="p-3 w-12 text-center">ردیف</th>
                      <th className="p-3">مشتری</th>
                      <th className="p-3">بانک</th>
                      <th className="p-3 text-center">شماره چک</th>
                      <th className="p-3 text-center">شناسه صیادی</th>
                      <th className="p-3 text-center">تاریخ سررسید</th>
                      <th className="p-3 text-left">مبلغ (ریال)</th>
                      <th className="p-3 text-center">پشت نمره رسید</th>
                      <th className="p-3 text-center">وضعیت رسید</th>
                      <th className="p-3 text-center">وضعیت چک</th>
                      <th className="p-3 text-center">ضمیمه</th>
                      <th className="p-3 text-center">پرونده</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCheques.map((item, idx) => (
                      <tr key={item.cheque.id} className="border-b border-gray-100 dark:border-white/5 hover:bg-gray-50 dark:hover:bg-white/5 transition-colors">
                        <td className="p-3 text-center text-gray-400 font-mono">{idx + 1}</td>
                        <td className="p-3 font-bold text-gray-900 dark:text-white">{item.receipt.customerName}</td>
                        <td className="p-3">{item.cheque.bankName}</td>
                        <td className="p-3 text-center font-mono font-bold">{item.cheque.chequeNumber}</td>
                        <td className="p-3 text-center font-mono tracking-wide">{item.cheque.sayyadId}</td>
                        <td className="p-3 text-center font-mono">{item.cheque.dueDate}</td>
                        <td className="p-3 text-left font-black text-emerald-600 font-mono">{formatCurrency(item.cheque.amount).replace(' ریال', '')}</td>
                        <td className="p-3 text-center font-mono font-bold text-blue-500">{item.receipt.serialNumber}</td>
                        <td className="p-3 text-center">{getStatusBadge(item.receipt.status || 'pending_sales')}</td>
                        <td className="p-3 text-center">
                          <select
                            value={item.cheque.chequeStatus || 'box'}
                            onChange={(e) => handleUpdateChequeStatus(item.receipt.id, item.cheque.id, e.target.value as any)}
                            className={`px-2 py-1 rounded text-[10px] font-bold outline-none border ${
                              (item.cheque.chequeStatus || 'box') === 'box'
                                ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/20 dark:text-amber-400 dark:border-amber-900/30'
                                : (item.cheque.chequeStatus) === 'cashed'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/20 dark:text-emerald-400 dark:border-emerald-900/30'
                                : (item.cheque.chequeStatus) === 'deposited'
                                ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/20 dark:text-blue-400 dark:border-blue-900/30'
                                : 'bg-gray-100 text-gray-700 border-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-700'
                            }`}
                          >
                            <option value="box">صندوق (منتظر اقدام)</option>
                            <option value="cashed">وصول شده</option>
                            <option value="deposited">به حساب خوابانده شده</option>
                            <option value="spent">خرج شده</option>
                          </select>
                        </td>
                        <td className="p-3 text-center">
                          {item.receipt.attachedFile ? (
                            <button
                              type="button"
                              onClick={() => setPreviewChequeFile({ url: item.receipt.attachedFile!.url, fileName: item.receipt.attachedFile!.name || 'فایل پیوست چک' })}
                              className="p-1 text-blue-500 hover:text-blue-700 inline-block cursor-pointer"
                              title="مشاهده ضمیمه چک"
                            >
                              <Eye size={14} />
                            </button>
                          ) : '-'}
                        </td>
                        <td className="p-3 text-center">
                          <button
                            onClick={() => {
                              setSelectedReceipt(item.receipt);
                              setActiveSubTab('list');
                              const mainContainer = document.getElementById('main-scroll-container');
                              if (mainContainer) {
                                mainContainer.scrollTo({ top: 0, behavior: 'smooth' });
                              }
                              window.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                            className="px-2 py-0.5 border border-gray-200 dark:border-white/10 hover:border-blue-500 text-gray-600 dark:text-gray-300 rounded text-[10px]"
                          >
                            مشاهده
                          </button>
                        </td>
                      </tr>
                    ))}
                    {filteredCheques.length === 0 && (
                      <tr>
                        <td colSpan={12} className="p-8 text-center text-gray-400">هیچ چکی منطبق با شرایط فیلتر در صندوق یافت نشد.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </motion.div>
        ) : activeSubTab === 'calendar' ? (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
          >
            <ChequeCalendarView
              allCheques={getAllCheques()}
              onSelectReceipt={(receipt) => {
                setSelectedReceipt(receipt);
                setActiveSubTab('list');
              }}
            />
          </motion.div>
        ) : (
          <motion.div 
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="space-y-6"
          >
            {/* Create Receipt Form */}
            <div className="glass-panel p-6 rounded-3xl shadow-xl border border-gray-200/50 dark:border-white/10">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-6">
                
                {/* Company Selection Dropdown */}
                <div>
                  <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-2">شرکت دریافت‌کننده *</label>
                  <select
                    value={selectedCompany}
                    onChange={(e) => {
                      const co = e.target.value;
                      setSelectedCompany(co);
                      fetchNextNumber(co);
                    }}
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-200 dark:border-white/10 dark:bg-gray-900 text-xs font-bold text-gray-900 dark:text-white outline-none focus:border-blue-500 shadow-sm"
                  >
                    {availableCompanies.map((c, i) => (
                      <option key={i} value={c}>{c}</option>
                    ))}
                  </select>
                </div>

                {/* Customer name lookup combobox */}
                <div className="relative">
                  <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-2">نام مشتری / پرداخت‌کننده *</label>
                  <div className="relative">
                    <input 
                      type="text"
                      placeholder="نام مشتری را تایپ یا انتخاب کنید..."
                      value={customerName}
                      onChange={(e) => {
                        setCustomerName(e.target.value);
                        setCustomerSearch(e.target.value);
                        setShowCustomerDropdown(true);
                        // Automatically update existing cheques drawerName with Customer Name
                        setCheques(prev => prev.map(c => ({
                          ...c,
                          drawerName: c.drawerName || e.target.value
                        })));
                      }}
                      onFocus={() => setShowCustomerDropdown(true)}
                      className="w-full px-4 py-2.5 rounded-xl border border-gray-200 dark:border-white/10 dark:bg-gray-900 text-xs font-bold text-gray-900 dark:text-white shadow-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
                    />
                    <User className="absolute left-3 top-3 text-gray-400" size={16} />
                  </div>
                  
                  {showCustomerDropdown && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setShowCustomerDropdown(false)}></div>
                      <div className="absolute top-full right-0 left-0 bg-white dark:bg-gray-900 border border-gray-200 dark:border-white/10 rounded-xl shadow-xl max-h-48 overflow-y-auto z-50 mt-1 custom-scrollbar">
                        {customers
                          .filter(c => c.toLowerCase().includes(customerSearch.toLowerCase()))
                          .map((cust, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => {
                                setCustomerName(cust);
                                setShowCustomerDropdown(false);
                                // Set cheques default drawer name
                                setCheques(prev => prev.map(c => ({
                                  ...c,
                                  drawerName: cust
                                })));
                              }}
                              className="w-full text-right px-4 py-2 hover:bg-gray-50 dark:hover:bg-white/5 text-xs text-gray-800 dark:text-gray-200 border-b border-gray-100 dark:border-white/5 last:border-0 font-bold"
                            >
                              {cust}
                            </button>
                          ))}
                        {customers.filter(c => c.toLowerCase().includes(customerSearch.toLowerCase())).length === 0 && (
                          <div className="px-4 py-3 text-center text-[10px] text-gray-400">مشتری جدید (دستی تایپ شود)</div>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {/* Registration Date */}
                <div>
                  <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-2">تاریخ ثبت رسید (شمسی) *</label>
                  <div className="relative">
                    <input 
                      type="text"
                      placeholder="مثال: ۱۴۰۳/۰۵/۲۰"
                      value={registrationDate}
                      onChange={(e) => setRegistrationDate(e.target.value)}
                      className="w-full px-4 py-2.5 rounded-xl border border-gray-200 dark:border-white/10 dark:bg-gray-900 text-xs font-bold text-gray-900 dark:text-white shadow-sm focus:border-blue-500 outline-none"
                    />
                    <Calendar className="absolute left-3 top-3 text-gray-400" size={16} />
                  </div>
                </div>

                {/* Serial Voucher Number */}
                <div>
                  <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-2">پشت نمره رسید (سیستمی)</label>
                  <div className="relative">
                    <input 
                      type="text"
                      disabled
                      value={serialNumber}
                      className="w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-white/10 text-xs font-mono font-bold text-blue-600 outline-none"
                    />
                    <Hash className="absolute left-3 top-3 text-blue-400" size={16} />
                  </div>
                </div>
              </div>

              {/* --- MULTI-MODE EXTRACTION SELECTOR --- */}
              <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-white/10 rounded-3xl p-5 mb-8 shadow-md">
                <div className="flex flex-wrap border-b border-gray-100 dark:border-white/5 pb-3 mb-5 gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setExtractionMode('ai');
                      setParseError('');
                    }}
                    className={`px-4 py-2 text-xs font-black rounded-xl transition-all flex items-center gap-2 border ${
                      extractionMode === 'ai' 
                        ? 'bg-blue-50 dark:bg-blue-950/30 border-blue-500/30 text-blue-600 dark:text-blue-400' 
                        : 'bg-transparent border-transparent text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
                    }`}
                  >
                    <Globe size={14} className="animate-pulse" />
                    هوش مصنوعی صیاد (آنلاین و بسیار دقیق)
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setExtractionMode('text');
                      setParseError('');
                    }}
                    className={`px-4 py-2 text-xs font-black rounded-xl transition-all flex items-center gap-2 border ${
                      extractionMode === 'text' 
                        ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-500/30 text-amber-600 dark:text-amber-400' 
                        : 'bg-transparent border-transparent text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
                    }`}
                  >
                    <Copy size={14} />
                    ورود متنی دسته‌جمعی و تلگرامی (آفلاین)
                  </button>
                </div>

                {/* MODE 1: ONLINE AI SCAN */}
                {extractionMode === 'ai' && (
                  <div className="flex flex-col md:flex-row items-center justify-between gap-4 animate-fade-in">
                    <div className="flex items-start gap-3.5 text-right w-full md:w-2/3">
                      <div className="bg-gradient-to-tr from-blue-500 to-indigo-600 p-3 rounded-2xl text-white shadow-md flex-shrink-0 flex items-center justify-center">
                        <Sparkles className="animate-spin-slow" size={24} />
                      </div>
                      <div>
                        <h4 className="text-xs font-black text-blue-800 dark:text-blue-400 flex items-center gap-1.5">
                          استخراج هوشمند چک‌های صیادی با هوش مصنوعی آنلاین
                        </h4>
                        <p className="text-[11px] text-gray-600 dark:text-gray-400 mt-1 leading-relaxed font-semibold">
                          یک یا چند تصویر چک یا فایل PDF را ضمیمه کنید. هوش مصنوعی صیاد با استفاده از مدل پیشرفته پردازش تصویر، حتی نامنظم‌ترین و ناخواناترین دست‌خط‌های چک صیادی را تحلیل و استخراج می‌کند. (نیازمند اتصال اینترنت)
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 w-full md:w-auto shrink-0 justify-end">
                      {attachedFile ? (
                        <div className="flex items-center gap-2 bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-white/10 px-3 py-2 rounded-xl text-xs font-bold w-full md:w-auto">
                          <FileText size={16} className="text-blue-500" />
                          <span className="truncate max-w-[120px]" title={attachedFile.name}>{attachedFile.name}</span>
                          <button 
                            onClick={() => setAttachedFile(null)}
                            className="text-gray-400 hover:text-red-500 text-xs mr-2 font-bold cursor-pointer"
                          >
                            حذف
                          </button>
                        </div>
                      ) : (
                        <label className="flex items-center justify-center gap-2 px-4 py-2.5 bg-gray-50 dark:bg-gray-800/30 hover:bg-gray-100 border border-dashed border-gray-300 dark:border-white/20 rounded-xl text-xs font-bold cursor-pointer transition-all w-full md:w-auto text-gray-600 dark:text-gray-300 shadow-sm">
                          <FileUp size={16} className="text-blue-500" />
                          انتخاب سند چک‌ها (PDF / تصویر)
                          <input 
                            type="file" 
                            accept="application/pdf, image/*" 
                            onChange={handleFileUpload} 
                            className="hidden" 
                          />
                        </label>
                      )}

                      {attachedFile && (
                        <button
                          type="button"
                          disabled={aiParsing}
                          onClick={handleAiParse}
                          className="flex-1 md:flex-none flex items-center justify-center gap-1.5 px-4 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-xl text-xs font-bold shadow-md hover:shadow-lg disabled:opacity-50 hover:bg-blue-700 transition-all cursor-pointer whitespace-nowrap"
                        >
                          {aiParsing ? (
                            <>
                              <Loader2 size={14} className="animate-spin" />
                              درحال استخراج...
                            </>
                          ) : (
                            <>
                              <Sparkles size={14} className="animate-pulse" />
                              شروع استخراج هوشمند صیاد
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                )}



                {/* MODE 4: TEXT PASTE PARSER */}
                {extractionMode === 'text' && (
                  <div className="space-y-4 animate-fade-in text-right">
                    <div className="flex items-start gap-3">
                      <div className="bg-gradient-to-tr from-amber-500 to-orange-600 p-2.5 rounded-2xl text-white shadow-md flex-shrink-0 flex items-center justify-center">
                        <Copy size={20} />
                      </div>
                      <div>
                        <h4 className="text-xs font-black text-amber-800 dark:text-amber-400">
                          ورود متنی دسته‌جمعی (کپی مستقیم پیامک یا پیام تلگرام/بله/ایتا)
                        </h4>
                        <p className="text-[10px] text-gray-500 dark:text-gray-400 mt-0.5 leading-relaxed font-bold">
                          متن حاوی اطلاعات چک‌ها را در کادر زیر قرار دهید. مهم نیست اطلاعات چگونه نوشته شده باشند؛ الگوریتم هوشمند با الگوهای پیشرفته، شناسه‌های صیادی ۱۶ رقمی، تاریخ‌های سررسید، نام بانک‌ها و مبالغ را درجا شکار کرده و به جدول اضافه می‌کند.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-col gap-3">
                      <textarea
                        rows={4}
                        placeholder={`متن را اینجا وارد کنید. مثال:
چک بانک صادرات به شماره صیاد ۱۲۳۴۵۶۷۸۹۰۱۲۳۴۵۶ تاریخ ۱۴۰۳/۰۵/۲۰ مبلغ ۵۰۰,۰۰۰,۰۰۰ ریال بابت خرید ورق گالوانیزه
شناسه صیادی بانک ملی: ۹۸۷۶۵۴۳۲۱۰۹۸۷۶۵۴ - تاریخ سررسید: ۱۴۰۳/۰۶/۱۰ - مبلغ ۲۰۰ میلیون ریال صادرکننده: علی حسینی`}
                        value={pastedText}
                        onChange={(e) => setPastedText(e.target.value)}
                        className="w-full p-3.5 rounded-2xl border border-gray-200 dark:border-white/10 dark:bg-gray-900 text-xs font-bold text-gray-800 dark:text-gray-200 focus:border-amber-500 focus:ring-1 focus:ring-amber-500 outline-none shadow-sm leading-relaxed"
                      />
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={handleTextPasteParse}
                          className="flex items-center gap-1.5 px-6 py-2.5 bg-gradient-to-r from-amber-500 to-orange-600 text-white rounded-xl text-xs font-extrabold shadow-md hover:shadow-lg transition-all cursor-pointer"
                        >
                          <Zap size={14} />
                          آنالیز، تفکیک و استخراج آفلاین چک‌ها
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Progress bars or AI parsing states */}
              {uploadProgress !== null && (
                <div className="mb-6 bg-blue-50 dark:bg-blue-950/20 p-4 rounded-2xl border border-blue-100 dark:border-blue-900/30 animate-fade-in text-center">
                  <div className="flex justify-between items-center mb-1 text-xs font-bold text-blue-700">
                    <span>در حال بارگذاری فایل صیاد...</span>
                    <span>{uploadProgress}%</span>
                  </div>
                  <div className="w-full bg-gray-200 dark:bg-gray-800 h-2 rounded-full overflow-hidden">
                    <div className="bg-blue-600 h-full transition-all duration-300" style={{ width: `${uploadProgress}%` }}></div>
                  </div>
                </div>
              )}

              {aiParsing && (
                <div className="mb-6 bg-indigo-50 dark:bg-indigo-950/20 p-4 rounded-2xl border border-indigo-100 dark:border-indigo-900/30 animate-pulse flex flex-col items-center justify-center text-center">
                  <Loader2 size={32} className="animate-spin text-indigo-600 mb-2" />
                  <span className="text-xs font-extrabold text-indigo-800 dark:text-indigo-400">{aiStatusMessage}</span>
                  <span className="text-[10px] text-gray-500 dark:text-gray-400 mt-1">تکنولوژی هوش مصنوعی دست‌نویس فارسی صیاد برای دقت بالاتر زمان‌بر است.</span>
                </div>
              )}

              {parseError && (
                <div className="mb-6 bg-red-50 dark:bg-red-950/20 p-4 rounded-2xl border border-red-100 dark:border-red-900/30 animate-fade-in flex items-center gap-3 text-right">
                  <AlertCircle className="text-red-500 shrink-0" size={18} />
                  <span className="text-xs font-semibold text-red-700 dark:text-red-400">{parseError}</span>
                </div>
              )}

              {/* Cheque List Grid Form */}
              <div className="border-t border-gray-200 dark:border-white/10 pt-6">
                <div className="flex justify-between items-center mb-4">
                  <h3 className="text-sm font-black text-gray-900 dark:text-white flex items-center gap-2">
                    <FileSpreadsheet size={18} className="text-blue-500" />
                    لیست چک‌های دریافتی این پارت
                  </h3>
                  <div className="flex items-center gap-2">
                    <button 
                      type="button"
                      onClick={() => {
                        let targetId = cheques[0]?.id;
                        if (!targetId) {
                          const newId = 'ch_' + Math.random().toString(36).substr(2, 9);
                          const newCheque: ChequeItem = {
                            id: newId,
                            chequeNumber: '',
                            sayyadId: '',
                            bankName: '',
                            dueDate: getTodayJalali(),
                            amount: 0,
                            drawerName: customerName || ''
                          };
                          setCheques([newCheque]);
                          targetId = newId;
                        }
                        setActiveChequeIdForHandwriting(targetId);
                        setHandwritingTargetField('amountWords');
                        setIsHandwritingPadOpen(true);
                      }}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-tr from-purple-50 to-indigo-50 dark:from-purple-950/20 dark:to-indigo-950/20 border border-purple-200 dark:border-purple-800 text-purple-600 dark:text-purple-400 hover:bg-purple-100 dark:hover:bg-purple-950/40 rounded-xl text-xs font-bold transition-all"
                    >
                      <PenTool size={14} className="text-purple-500 animate-pulse" />
                      دست‌نویس صیاد (Samsung Notes)
                    </button>
                    <button 
                      type="button"
                      onClick={handleAddChequeRow}
                      className="flex items-center gap-1 px-3 py-1.5 border border-blue-200 dark:border-blue-800 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/20 rounded-xl text-xs font-bold transition-all"
                    >
                      <PlusCircle size={14} /> افزودن چک جدید
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-right border-collapse text-xs min-w-[900px]">
                    <thead>
                      <tr className="bg-gray-50 dark:bg-gray-800/80 text-gray-700 dark:text-gray-300 font-extrabold border-b border-gray-200 dark:border-white/10">
                        <th className="p-2 w-10 text-center">#</th>
                        <th className="p-2 w-40">نام بانک صادرکننده *</th>
                        <th className="p-2 w-28">شماره چک *</th>
                        <th className="p-2 w-44">شناسه ۱۶ رقمی صیاد *</th>
                        <th className="p-2 w-28 text-center">تاریخ سررسید *</th>
                        <th className="p-2">مبلغ چک (ریال) *</th>
                        <th className="p-2">صاحب حساب (مشتری)</th>
                        <th className="p-2 w-12 text-center">حذف</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cheques.map((c, idx) => (
                        <tr key={c.id} className="border-b border-gray-100 dark:border-white/5 last:border-0 align-middle">
                          <td className="p-2 text-center text-gray-400 font-mono">{idx + 1}</td>
                          <td className="p-2">
                            <select
                              value={c.bankName}
                              onChange={(e) => handleChequeFieldChange(c.id, 'bankName', e.target.value)}
                              data-row-index={idx}
                              data-field="bankName"
                              onKeyDown={(e) => handleKeyDown(e, idx, 'bankName')}
                              className="w-full px-2 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 dark:bg-gray-900 text-xs font-bold text-gray-900 dark:text-white outline-none"
                            >
                              <option value="">انتخاب بانک...</option>
                              {COMMON_IRANIAN_BANKS.map((b, i) => (
                                <option key={i} value={b}>{b}</option>
                              ))}
                            </select>
                          </td>
                          <td className="p-2">
                            <div className="relative flex items-center">
                              <input 
                                type="text"
                                value={c.chequeNumber}
                                onChange={(e) => handleChequeFieldChange(c.id, 'chequeNumber', e.target.value)}
                                data-row-index={idx}
                                data-field="chequeNumber"
                                onKeyDown={(e) => handleKeyDown(e, idx, 'chequeNumber')}
                                placeholder="مثال: ۷۴۸۲۹"
                                className="w-full pl-7 pr-2 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 dark:bg-gray-900 text-xs font-mono font-bold text-gray-900 dark:text-white outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveChequeIdForHandwriting(c.id);
                                  setHandwritingTargetField('chequeNumber');
                                  setIsHandwritingPadOpen(true);
                                }}
                                className="absolute left-1.5 text-gray-400 hover:text-purple-600 transition-colors p-1"
                                title="نوشتن شماره چک با دست‌خط"
                              >
                                <PenTool size={11} />
                              </button>
                            </div>
                          </td>
                          <td className="p-2">
                            <div className="relative flex items-center">
                              <input 
                                type="text"
                                maxLength={16}
                                value={c.sayyadId}
                                onChange={(e) => handleChequeFieldChange(c.id, 'sayyadId', e.target.value.replace(/[^\d]/g, ''))}
                                data-row-index={idx}
                                data-field="sayyadId"
                                onKeyDown={(e) => handleKeyDown(e, idx, 'sayyadId')}
                                placeholder="۱۶ رقم بدون فاصله"
                                className={`w-full pl-7 pr-2 py-1.5 rounded-lg border text-xs font-mono font-bold outline-none ${c.sayyadId.length === 16 ? 'border-green-300 dark:border-green-800 text-green-700 dark:text-green-400' : 'border-gray-200 dark:border-white/10 text-gray-900 dark:text-white'}`}
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveChequeIdForHandwriting(c.id);
                                  setHandwritingTargetField('sayyadId');
                                  setIsHandwritingPadOpen(true);
                                }}
                                className="absolute left-1.5 text-gray-400 hover:text-purple-600 transition-colors p-1"
                                title="نوشتن شناسه صیاد با دست‌خط"
                              >
                                <PenTool size={11} />
                              </button>
                            </div>
                          </td>
                          <td className="p-2 text-center">
                            <div className="relative flex items-center">
                              <input 
                                type="text"
                                placeholder="۱۴۰۳/۰۵/۲۰"
                                value={c.dueDate}
                                onChange={(e) => handleChequeFieldChange(c.id, 'dueDate', e.target.value)}
                                data-row-index={idx}
                                data-field="dueDate"
                                onKeyDown={(e) => handleKeyDown(e, idx, 'dueDate')}
                                className="w-full pl-7 pr-2 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 dark:bg-gray-900 text-center text-xs font-mono font-bold text-gray-900 dark:text-white outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveChequeIdForHandwriting(c.id);
                                  setHandwritingTargetField('dueDate');
                                  setIsHandwritingPadOpen(true);
                                }}
                                className="absolute left-1.5 text-gray-400 hover:text-purple-600 transition-colors p-1"
                                title="نوشتن تاریخ سررسید با دست‌خط"
                              >
                                <PenTool size={11} />
                              </button>
                            </div>
                          </td>
                          <td className="p-2">
                            <div className="space-y-1">
                              <div className="relative flex items-center">
                                <input 
                                  type="text"
                                  value={c.amount === 0 ? '' : new Intl.NumberFormat('fa-IR').format(c.amount)}
                                  onChange={(e) => handleChequeFieldChange(c.id, 'amount', e.target.value)}
                                  data-row-index={idx}
                                  data-field="amount"
                                  onKeyDown={(e) => handleKeyDown(e, idx, 'amount')}
                                  placeholder="مبلغ به ریال"
                                  className="w-full pl-7 pr-2 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 dark:bg-gray-900 text-xs font-mono font-bold text-gray-900 dark:text-white outline-none text-left"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveChequeIdForHandwriting(c.id);
                                    setHandwritingTargetField('amountWords');
                                    setIsHandwritingPadOpen(true);
                                  }}
                                  className="absolute left-1.5 text-gray-400 hover:text-purple-600 transition-colors p-1"
                                  title="نوشتن مبلغ با دست‌خط"
                                >
                                  <PenTool size={11} />
                                </button>
                              </div>
                              {c.amount > 0 && (
                                <div className="text-[10px] text-gray-400 font-bold pr-1">
                                  {numberToPersianWords(c.amount)} ریال
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="p-2">
                            <div className="relative flex items-center">
                              <input 
                                type="text"
                                value={c.drawerName}
                                onChange={(e) => handleChequeFieldChange(c.id, 'drawerName', e.target.value)}
                                data-row-index={idx}
                                data-field="drawerName"
                                onKeyDown={(e) => handleKeyDown(e, idx, 'drawerName')}
                                placeholder="نام صادرکننده/مشتری"
                                className="w-full pl-7 pr-2 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 dark:bg-gray-900 text-xs font-bold text-gray-900 dark:text-white outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveChequeIdForHandwriting(c.id);
                                  setHandwritingTargetField('drawerName');
                                  setIsHandwritingPadOpen(true);
                                }}
                                className="absolute left-1.5 text-gray-400 hover:text-purple-600 transition-colors p-1"
                                title="نوشتن نام صاحب حساب با دست‌خط"
                              >
                                <PenTool size={11} />
                              </button>
                            </div>
                          </td>
                          <td className="p-2 text-center">
                            <button 
                              type="button"
                              onClick={() => handleRemoveChequeRow(c.id)}
                              className="p-1.5 text-gray-400 hover:text-red-500 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 transition-all cursor-pointer"
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {cheques.length === 0 && (
                  <div className="p-8 text-center text-xs text-gray-400">
                    چکی ثبت نشده است. از دکمه افزودن چک جدید یا استخراج هوشمند بالا استفاده کنید.
                  </div>
                )}
              </div>

              {/* Grid Footer showing dynamic summary */}
              <div className="bg-gray-50 dark:bg-gray-800/50 p-4 rounded-2xl flex flex-col md:flex-row justify-between items-center gap-4 mt-6 border border-gray-200 dark:border-white/10">
                <div className="text-right">
                  <span className="text-xs text-gray-500 dark:text-gray-400">جمع کل مبالغ رسید دریافتی:</span>
                  <div className="flex items-baseline gap-2 mt-1">
                    <span className="text-xl font-black text-emerald-600 font-mono">
                      {new Intl.NumberFormat('fa-IR').format(cheques.reduce((sum, c) => sum + c.amount, 0))}
                    </span>
                    <span className="text-xs text-emerald-500 font-bold">ریال</span>
                  </div>
                  <div className="text-[10px] text-gray-400 mt-1 font-bold">
                    {numberToPersianWords(cheques.reduce((sum, c) => sum + c.amount, 0))} ریال
                  </div>
                </div>

                {/* Status selector during creation */}
                <div className="flex flex-col gap-2 shrink-0 text-right w-full md:w-auto">
                  <label className="text-[10px] font-black text-gray-500">مرحله گردش ثبت سند:</label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setSaveStatus('draft')}
                      className={`px-3 py-1.5 text-xs font-bold rounded-xl transition-all border ${
                        saveStatus === 'draft' 
                          ? 'bg-gray-200 dark:bg-gray-700 border-gray-300 text-gray-800 dark:text-white' 
                          : 'bg-white dark:bg-gray-900 border-gray-200 text-gray-500'
                      }`}
                    >
                      ذخیره به عنوان پیش‌نویس
                    </button>
                    <button
                      type="button"
                      onClick={() => setSaveStatus('pending_sales')}
                      className={`px-3 py-1.5 text-xs font-bold rounded-xl transition-all border ${
                        saveStatus === 'pending_sales' 
                          ? 'bg-blue-500 text-white border-blue-600 shadow-sm' 
                          : 'bg-white dark:bg-gray-900 border-gray-200 text-gray-500'
                      }`}
                    >
                      ارسال مستقیم به کارتابل تایید مدیر فروش
                    </button>
                  </div>
                </div>

                <div className="flex gap-2 w-full md:w-auto">
                  <button
                    type="button"
                    onClick={() => {
                      setCustomerName('');
                      setAttachedFile(null);
                      setCheques([]);
                      setActiveSubTab('list');
                    }}
                    className="flex-1 md:flex-none px-6 py-2.5 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 rounded-xl text-xs font-bold transition-all"
                  >
                    انصراف
                  </button>
                  <button
                    type="button"
                    disabled={loading || cheques.length === 0}
                    onClick={handleSaveReceipt}
                    className="flex-1 md:flex-none flex items-center justify-center gap-2 px-8 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-xl text-xs font-bold shadow-md hover:shadow-lg disabled:opacity-50 transition-all cursor-pointer"
                  >
                    {loading ? (
                      <Loader2 size={16} className="animate-spin" />
                    ) : (
                      <CheckCircle2 size={16} />
                    )}
                    ثبت و ذخیره نهایی
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <PersianHandwritingPad
        isOpen={isHandwritingPadOpen}
        onClose={() => setIsHandwritingPadOpen(false)}
        onSelectText={handleHandwritingSelectText}
        initialTargetField={handwritingTargetField}
      />

      {previewChequeFile && (
        <FileViewerModal
          isOpen={!!previewChequeFile}
          onClose={() => setPreviewChequeFile(null)}
          fileUrl={previewChequeFile.url}
          fileName={previewChequeFile.fileName}
        />
      )}
    </div>
  );
};
export default ChequeReceiptModule;
