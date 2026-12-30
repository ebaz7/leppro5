import React, { useState } from 'react';
import { Plus, X } from 'lucide-react';

const normalizeGroupIdToken = (raw: string): string => {
  let clean = String(raw || '')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[−–—]/g, '-')
    .trim();
  if (clean.endsWith('-')) {
    clean = '-' + clean.slice(0, -1).trim();
  }
  return clean;
};

export const parseGroupIdList = (raw?: string | string[] | null): string[] => {
  if (!raw) return [];
  const source = Array.isArray(raw) ? raw : String(raw).split(/[,،;\n\r]+/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of source) {
    const clean = normalizeGroupIdToken(item);
    if (!clean) continue;
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
};

export const joinGroupIdList = (list: string[]): string => parseGroupIdList(list).join(', ');

interface MultiGroupIdInputProps {
  label: string;
  value: string;
  onChange: (nextCommaSeparated: string) => void;
  placeholder?: string;
  accent?: 'emerald' | 'blue' | 'green' | 'slate';
  helperText?: string;
}

const ACCENT_STYLES = {
  emerald: {
    label: 'text-emerald-700 dark:text-emerald-300',
    chip: 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-100',
    btn: 'bg-emerald-600 hover:bg-emerald-700 text-white',
    ring: 'focus-within:border-emerald-500 focus-within:ring-1 focus-within:ring-emerald-500'
  },
  blue: {
    label: 'text-blue-700 dark:text-blue-300',
    chip: 'bg-blue-50 dark:bg-blue-950/50 border-blue-300 dark:border-blue-700 text-blue-900 dark:text-blue-100',
    btn: 'bg-blue-600 hover:bg-blue-700 text-white',
    ring: 'focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-500'
  },
  green: {
    label: 'text-green-700 dark:text-green-300',
    chip: 'bg-green-50 dark:bg-green-950/50 border-green-300 dark:border-green-700 text-green-900 dark:text-green-100',
    btn: 'bg-green-600 hover:bg-green-700 text-white',
    ring: 'focus-within:border-green-500 focus-within:ring-1 focus-within:ring-green-500'
  },
  slate: {
    label: 'text-slate-700 dark:text-slate-300',
    chip: 'bg-slate-100 dark:bg-zinc-800 border-slate-300 dark:border-zinc-600 text-slate-900 dark:text-slate-100',
    btn: 'bg-slate-700 hover:bg-slate-800 text-white',
    ring: 'focus-within:border-indigo-500 focus-within:ring-1 focus-within:ring-indigo-500'
  }
} as const;

export const MultiGroupIdInput: React.FC<MultiGroupIdInputProps> = ({
  label,
  value,
  onChange,
  placeholder = 'شناسه گروه یا کانال را وارد کنید',
  accent = 'slate',
  helperText
}) => {
  const [draft, setDraft] = useState('');
  const styles = ACCENT_STYLES[accent];
  const ids = parseGroupIdList(value);

  const commitDraft = (overrideRaw?: string) => {
    const rawToAdd = overrideRaw !== undefined ? overrideRaw : draft;
    const incoming = parseGroupIdList(rawToAdd);
    if (incoming.length === 0) return;
    const merged = parseGroupIdList([...ids, ...incoming]);
    onChange(joinGroupIdList(merged));
    setDraft('');
  };

  const handleRemove = (target: string) => {
    const next = ids.filter((id) => id !== target);
    onChange(joinGroupIdList(next));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',' || e.key === '،' || e.key === ';') {
      e.preventDefault();
      commitDraft();
    } else if (e.key === 'Backspace' && !draft && ids.length > 0) {
      handleRemove(ids[ids.length - 1]);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (/[,،;\n\r]/.test(text)) {
      e.preventDefault();
      commitDraft(text);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className={`text-[11px] font-extrabold ${styles.label}`}>
          {label}
        </label>
        {ids.length > 0 && (
          <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
            {ids.length.toLocaleString('fa-IR')} گروه ثبت‌شده
          </span>
        )}
      </div>

      <div className={`rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-2 space-y-2 transition-all ${styles.ring}`}>
        {ids.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {ids.map((id) => (
              <span
                key={id}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-mono font-bold dir-ltr ${styles.chip}`}
              >
                <span>{id}</span>
                <button
                  type="button"
                  onClick={() => handleRemove(id)}
                  className="p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                  aria-label={`حذف ${id}`}
                  title="حذف گروه"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            onBlur={() => {
              if (draft.trim()) commitDraft();
            }}
            placeholder={placeholder}
            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono bg-transparent text-slate-900 dark:text-white outline-none dir-ltr text-left min-h-[36px]"
          />
          <button
            type="button"
            onClick={() => commitDraft()}
            disabled={!draft.trim()}
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-black inline-flex items-center gap-1 shrink-0 min-h-[36px] cursor-pointer disabled:opacity-40 transition-colors ${styles.btn}`}
            title="افزودن شناسه گروه"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>افزودن</span>
          </button>
        </div>
      </div>

      {helperText && (
        <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-relaxed">
          {helperText}
        </p>
      )}
    </div>
  );
};

export default MultiGroupIdInput;
