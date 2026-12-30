import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Clock, X, Check, RotateCcw } from 'lucide-react';

interface ClockTimePickerProps {
    value?: string;
    onChange: (value: string) => void;
    placeholder?: string;
    label?: string;
    className?: string;
    compact?: boolean;
    disabled?: boolean;
    allowClear?: boolean;
    id?: string;
    ariaLabel?: string;
}

const toEnglishDigits = (str: string): string =>
    str
        .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

const pad2 = (n: number): string => String(Math.max(0, n)).padStart(2, '0');

export const parseTimeHHMM = (raw?: string): { hour: number; minute: number; valid: boolean } => {
    if (!raw || typeof raw !== 'string') return { hour: 7, minute: 0, valid: false };
    const clean = toEnglishDigits(raw).trim();
    const match = clean.match(/^(\d{1,2}):(\d{1,2})$/);
    if (!match) return { hour: 7, minute: 0, valid: false };
    const h = parseInt(match[1], 10);
    const m = parseInt(match[2], 10);
    if (Number.isNaN(h) || Number.isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) {
        return { hour: 7, minute: 0, valid: false };
    }
    return { hour: h, minute: m, valid: true };
};

const getNowHHMM = () => {
    const now = new Date();
    return { hour: now.getHours(), minute: now.getMinutes() };
};

const OUTER_HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; // outer ring: 01..12
const INNER_HOURS = [0, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]; // inner ring: 00, 13..23
const MINUTES_TICKS = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

const DIAL_SIZE = 256;
const CENTER = DIAL_SIZE / 2;
const OUTER_RADIUS = 102;
const INNER_RADIUS = 66;
const MINUTE_RADIUS = 100;

const polar = (cx: number, cy: number, radius: number, angleDeg: number) => {
    const rad = ((angleDeg - 90) * Math.PI) / 180;
    return {
        x: cx + radius * Math.cos(rad),
        y: cy + radius * Math.sin(rad),
    };
};

/**
 * 24-hour interactive Persian analog clock picker.
 * Opens as a centered portal modal so it works cleanly inside scrollable forms
 * on Desktop Web, Mobile Web, and Android without AM/PM confusion.
 */
export const ClockTimePicker: React.FC<ClockTimePickerProps> = ({
    value,
    onChange,
    placeholder = '--:--',
    label,
    className = '',
    compact = false,
    disabled = false,
    allowClear = true,
    id,
    ariaLabel,
}) => {
    const [open, setOpen] = useState(false);
    const [mode, setMode] = useState<'hour' | 'minute'>('hour');
    const [hour, setHour] = useState<number>(7);
    const [minute, setMinute] = useState<number>(0);

    const parsed = useMemo(() => parseTimeHHMM(value), [value]);

    const openPicker = () => {
        if (disabled) return;
        if (parsed.valid) {
            setHour(parsed.hour);
            setMinute(parsed.minute);
        } else {
            const ph = parseTimeHHMM(placeholder);
            if (ph.valid) {
                setHour(ph.hour);
                setMinute(ph.minute);
            } else {
                const now = getNowHHMM();
                setHour(now.hour);
                setMinute(now.minute);
            }
        }
        setMode('hour');
        setOpen(true);
    };

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                setOpen(false);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open]);

    const isInnerHour = hour === 0 || hour >= 13;
    const handAngle = useMemo(() => {
        if (mode === 'hour') {
            return (hour % 12) * 30;
        }
        return minute * 6;
    }, [mode, hour, minute]);

    const handLength = mode === 'hour' ? (isInnerHour ? INNER_RADIUS : OUTER_RADIUS) : MINUTE_RADIUS;
    const handEnd = polar(CENTER, CENTER, handLength, handAngle);

    const handleConfirm = () => {
        onChange(`${pad2(hour)}:${pad2(minute)}`);
        setOpen(false);
    };

    const handleClear = () => {
        onChange('');
        setOpen(false);
    };

    const handleSetNow = () => {
        const now = getNowHHMM();
        setHour(now.hour);
        setMinute(now.minute);
    };

    const displayText = parsed.valid ? `${pad2(parsed.hour)}:${pad2(parsed.minute)}` : '';

    return (
        <>
            <button
                id={id}
                type="button"
                disabled={disabled}
                aria-label={ariaLabel || label || 'انتخاب ساعت'}
                onClick={openPicker}
                data-clock-picker="true"
                className={`w-full flex items-center justify-between gap-1.5 border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:border-blue-500 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 rounded-lg transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    compact ? 'px-2 py-1.5 text-xs' : 'px-2.5 py-2 text-sm'
                } ${className}`}
            >
                <span
                    dir="ltr"
                    className={`font-mono font-bold tracking-wider flex-1 text-center ${
                        displayText ? 'text-gray-900 dark:text-gray-100' : 'text-gray-400 dark:text-zinc-500'
                    }`}
                >
                    {displayText || placeholder}
                </span>
                <Clock size={compact ? 13 : 15} className="text-blue-600 dark:text-blue-400 shrink-0" />
            </button>

            {open &&
                typeof document !== 'undefined' &&
                createPortal(
                    <div
                        className="fixed inset-0 z-[1000005] bg-black/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-fade-in touch-manipulation"
                        onClick={() => setOpen(false)}
                        dir="rtl"
                    >
                        <div
                            className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-700 rounded-2xl shadow-2xl w-full max-w-[330px] overflow-hidden"
                            onClick={(e) => e.stopPropagation()}
                        >
                            {/* Top header with digital 24h display */}
                            <div className="bg-gradient-to-l from-blue-600 to-indigo-600 text-white px-4 py-3">
                                <div className="flex items-center justify-between mb-2">
                                    <span className="text-xs font-bold flex items-center gap-1.5 opacity-95">
                                        <Clock size={14} />
                                        {label || 'انتخاب ساعت (۲۴ ساعته)'}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => setOpen(false)}
                                        className="p-1 rounded-lg hover:bg-white/20 transition-colors cursor-pointer"
                                        aria-label="بستن"
                                    >
                                        <X size={16} />
                                    </button>
                                </div>
                                <div className="flex items-center justify-center gap-1.5" dir="ltr">
                                    <button
                                        type="button"
                                        onClick={() => setMode('hour')}
                                        className={`w-16 h-12 rounded-xl font-mono text-3xl font-black flex items-center justify-center transition-all cursor-pointer ${
                                            mode === 'hour'
                                                ? 'bg-white text-blue-700 shadow-md scale-[1.03]'
                                                : 'bg-white/15 text-white/90 hover:bg-white/25'
                                        }`}
                                        title="انتخاب ساعت"
                                    >
                                        {pad2(hour)}
                                    </button>
                                    <span className="text-3xl font-black text-white/80 select-none">:</span>
                                    <button
                                        type="button"
                                        onClick={() => setMode('minute')}
                                        className={`w-16 h-12 rounded-xl font-mono text-3xl font-black flex items-center justify-center transition-all cursor-pointer ${
                                            mode === 'minute'
                                                ? 'bg-white text-blue-700 shadow-md scale-[1.03]'
                                                : 'bg-white/15 text-white/90 hover:bg-white/25'
                                        }`}
                                        title="انتخاب دقیقه"
                                    >
                                        {pad2(minute)}
                                    </button>
                                </div>
                                <div className="text-center text-[10px] font-bold text-white/85 mt-1.5">
                                    {mode === 'hour'
                                        ? 'روی ساعت مورد نظر بزنید (حلقه بیرونی ۱ تا ۱۲ — حلقه داخلی ۰۰ و ۱۳ تا ۲۳)'
                                        : 'روی دقیقه مورد نظر بزنید'}
                                </div>
                            </div>

                            {/* Analog Clock Face */}
                            <div className="p-4 flex flex-col items-center gap-3">
                                <div
                                    className="relative select-none touch-none rounded-full bg-slate-100 dark:bg-zinc-800 shadow-inner border border-slate-200 dark:border-zinc-700"
                                    style={{ width: DIAL_SIZE, height: DIAL_SIZE }}
                                >
                                    {/* Clock hand SVG */}
                                    <svg
                                        width={DIAL_SIZE}
                                        height={DIAL_SIZE}
                                        className="absolute inset-0 pointer-events-none"
                                    >
                                        <line
                                            x1={CENTER}
                                            y1={CENTER}
                                            x2={handEnd.x}
                                            y2={handEnd.y}
                                            stroke="#2563eb"
                                            strokeWidth={2.5}
                                            strokeLinecap="round"
                                        />
                                        <circle cx={CENTER} cy={CENTER} r={4.5} fill="#2563eb" />
                                        <circle cx={handEnd.x} cy={handEnd.y} r={16} fill="#2563eb" fillOpacity={0.18} />
                                    </svg>

                                    {mode === 'hour' ? (
                                        <>
                                            {/* Outer Ring: 1..12 */}
                                            {OUTER_HOURS.map((h, i) => {
                                                const pt = polar(CENTER, CENTER, OUTER_RADIUS, i * 30);
                                                const active = hour === h;
                                                return (
                                                    <button
                                                        key={`outer-${h}`}
                                                        type="button"
                                                        onClick={() => {
                                                            setHour(h);
                                                            setMode('minute');
                                                        }}
                                                        style={{ left: pt.x, top: pt.y }}
                                                        className={`absolute -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full font-mono text-xs font-black flex items-center justify-center transition-all cursor-pointer ${
                                                            active
                                                                ? 'bg-blue-600 text-white shadow-md scale-110 z-10'
                                                                : 'text-gray-800 dark:text-gray-100 hover:bg-blue-100 dark:hover:bg-blue-900/50'
                                                        }`}
                                                    >
                                                        {pad2(h)}
                                                    </button>
                                                );
                                            })}
                                            {/* Inner Ring: 00, 13..23 */}
                                            {INNER_HOURS.map((h, i) => {
                                                const pt = polar(CENTER, CENTER, INNER_RADIUS, i * 30);
                                                const active = hour === h;
                                                return (
                                                    <button
                                                        key={`inner-${h}`}
                                                        type="button"
                                                        onClick={() => {
                                                            setHour(h);
                                                            setMode('minute');
                                                        }}
                                                        style={{ left: pt.x, top: pt.y }}
                                                        className={`absolute -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full font-mono text-[11px] font-bold flex items-center justify-center transition-all cursor-pointer ${
                                                            active
                                                                ? 'bg-blue-600 text-white shadow-md scale-110 z-10'
                                                                : 'text-slate-600 dark:text-zinc-300 hover:bg-blue-100 dark:hover:bg-blue-900/50'
                                                        }`}
                                                    >
                                                        {pad2(h)}
                                                    </button>
                                                );
                                            })}
                                        </>
                                    ) : (
                                        <>
                                            {/* Minute ticks: 00..55 */}
                                            {MINUTES_TICKS.map((m, i) => {
                                                const pt = polar(CENTER, CENTER, MINUTE_RADIUS, i * 30);
                                                const active = minute === m;
                                                return (
                                                    <button
                                                        key={`min-${m}`}
                                                        type="button"
                                                        onClick={() => setMinute(m)}
                                                        style={{ left: pt.x, top: pt.y }}
                                                        className={`absolute -translate-x-1/2 -translate-y-1/2 w-9 h-9 rounded-full font-mono text-xs font-black flex items-center justify-center transition-all cursor-pointer ${
                                                            active
                                                                ? 'bg-blue-600 text-white shadow-md scale-110 z-10'
                                                                : 'text-gray-800 dark:text-gray-100 hover:bg-blue-100 dark:hover:bg-blue-900/50'
                                                        }`}
                                                    >
                                                        {pad2(m)}
                                                    </button>
                                                );
                                            })}
                                            {/* Fine +/- 1 minute helper in the center of minute dial */}
                                            <div
                                                className="absolute -translate-x-1/2 -translate-y-1/2 flex items-center gap-1 bg-white dark:bg-zinc-900 px-2 py-1 rounded-full shadow-sm border border-gray-200 dark:border-zinc-700"
                                                style={{ left: CENTER, top: CENTER }}
                                                dir="ltr"
                                            >
                                                <button
                                                    type="button"
                                                    onClick={() => setMinute((prev) => (prev + 59) % 60)}
                                                    className="w-6 h-6 rounded-full bg-gray-100 dark:bg-zinc-800 hover:bg-blue-100 text-xs font-black cursor-pointer"
                                                    title="-۱ دقیقه"
                                                >
                                                    −
                                                </button>
                                                <span className="font-mono text-xs font-black w-6 text-center text-gray-800 dark:text-gray-100">
                                                    {pad2(minute)}
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={() => setMinute((prev) => (prev + 1) % 60)}
                                                    className="w-6 h-6 rounded-full bg-gray-100 dark:bg-zinc-800 hover:bg-blue-100 text-xs font-black cursor-pointer"
                                                    title="+۱ دقیقه"
                                                >
                                                    +
                                                </button>
                                            </div>
                                        </>
                                    )}
                                </div>

                                {/* Quick presets */}
                                <div className="w-full flex items-center justify-between gap-1.5" dir="ltr">
                                    {mode === 'hour' ? (
                                        <>
                                            {[7, 8, 15, 16, 23].map((h) => (
                                                <button
                                                    key={`qh-${h}`}
                                                    type="button"
                                                    onClick={() => {
                                                        setHour(h);
                                                        setMode('minute');
                                                    }}
                                                    className={`flex-1 py-1 rounded-lg text-[11px] font-mono font-bold border transition-colors cursor-pointer ${
                                                        hour === h
                                                            ? 'bg-blue-600 text-white border-blue-600'
                                                            : 'bg-gray-50 dark:bg-zinc-800 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-zinc-700 hover:bg-blue-50'
                                                    }`}
                                                >
                                                    {pad2(h)}
                                                </button>
                                            ))}
                                        </>
                                    ) : (
                                        <>
                                            {[0, 15, 30, 45].map((m) => (
                                                <button
                                                    key={`qm-${m}`}
                                                    type="button"
                                                    onClick={() => setMinute(m)}
                                                    className={`flex-1 py-1 rounded-lg text-[11px] font-mono font-bold border transition-colors cursor-pointer ${
                                                        minute === m
                                                            ? 'bg-blue-600 text-white border-blue-600'
                                                            : 'bg-gray-50 dark:bg-zinc-800 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-zinc-700 hover:bg-blue-50'
                                                    }`}
                                                >
                                                    :{pad2(m)}
                                                </button>
                                            ))}
                                        </>
                                    )}
                                </div>
                            </div>

                            {/* Footer Actions */}
                            <div className="px-4 py-3 border-t border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-900 flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5">
                                    <button
                                        type="button"
                                        onClick={handleSetNow}
                                        className="px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-zinc-700 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-zinc-800 text-[11px] font-bold cursor-pointer"
                                    >
                                        اکنون
                                    </button>
                                    {allowClear && (
                                        <button
                                            type="button"
                                            onClick={handleClear}
                                            className="px-2 py-1.5 rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                                            title="پاک کردن ساعت"
                                        >
                                            <RotateCcw size={12} />
                                            پاک
                                        </button>
                                    )}
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <button
                                        type="button"
                                        onClick={() => setOpen(false)}
                                        className="px-3 py-1.5 rounded-lg border border-gray-300 dark:border-zinc-700 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-zinc-800 text-xs font-bold cursor-pointer"
                                    >
                                        انصراف
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleConfirm}
                                        className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center gap-1 shadow-sm cursor-pointer"
                                    >
                                        <Check size={14} />
                                        تأیید
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>,
                    document.body
                )}
        </>
    );
};
