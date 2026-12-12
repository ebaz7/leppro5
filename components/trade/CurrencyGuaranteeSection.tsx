import React, { useState } from 'react';
import { ShieldCheck, Plus, Trash2, CheckCircle2, XCircle, AlertTriangle } from 'lucide-react';
import { formatNumberString, deformatNumberString, formatCurrency } from '../../constants';
import { TradeDatePicker } from '../TradeDatePicker';
import { getGuaranteeDueStatus } from '../../utils/guaranteeAlertUtils';

interface GuaranteeCheque {
    amount: number;
    bank: string;
    chequeNumber: string;
    dueDate: string;
    isDelivered?: boolean;
}

interface Props {
    guarantees: GuaranteeCheque[];
    onAdd: (g: GuaranteeCheque) => void;
    onDelete: (index: number) => void;
    onToggleDelivery: (index: number) => void;
    companyBanks: string[];
}

const CurrencyGuaranteeSection: React.FC<Props> = ({ 
    guarantees = [], 
    onAdd, 
    onDelete, 
    onToggleDelivery,
    companyBanks 
}) => {
    const [chequeNumber, setChequeNumber] = useState('');
    const [chequeBank, setChequeBank] = useState('');
    const [amountStr, setAmountStr] = useState('');
    const [dueDate, setDueDate] = useState('');

    const handleLocalAdd = () => {
        if (!chequeNumber.trim()) {
            alert('لطفاً شماره چک را وارد نمایید.');
            return;
        }
        if (!chequeBank) {
            alert('لطفاً نام بانک را انتخاب نمایید.');
            return;
        }
        const numericAmount = deformatNumberString(amountStr);
        if (numericAmount <= 0) {
            alert('لطفاً مبلغ معتبری وارد نمایید.');
            return;
        }

        onAdd({
            chequeNumber: chequeNumber.trim(),
            bank: chequeBank,
            amount: numericAmount,
            dueDate: dueDate.trim() || '-',
            isDelivered: false
        });

        // Reset state
        setChequeNumber('');
        setChequeBank('');
        setAmountStr('');
        setDueDate('');
    };

    // Check if any active guarantee needs urgent fund deposit
    const urgentItems = guarantees.filter(g => {
        if (g.isDelivered) return false;
        const due = getGuaranteeDueStatus(g.dueDate, g.isDelivered);
        return due.needsFundAlert;
    });

    return (
        <div id="currency-guarantees-management" className="glass-panel p-6 rounded-xl shadow-sm border space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold text-gray-800 dark:text-slate-100 flex items-center gap-2 text-sm md:text-base">
                    <ShieldCheck size={20} className="text-purple-600 dark:text-purple-400"/> 
                    چک‌های ضمانت ارزی ثبت‌شده (رفع تعهد)
                </h3>
                {urgentItems.length > 0 && (
                    <div className="flex items-center gap-1.5 px-3 py-1 bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700 rounded-lg text-xs font-bold animate-pulse">
                        <AlertTriangle size={14} className="text-amber-600 dark:text-amber-400" />
                        <span>هشدار: {urgentItems.length} چک در آستانه سررسید یا منقضی - تامین موجودی ریالی در حساب</span>
                    </div>
                )}
            </div>
            
            {/* Input fields form */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 items-end bg-purple-50/50 dark:bg-purple-950/20 p-4 rounded-xl border border-purple-100 dark:border-purple-800/40">
                <div className="space-y-1">
                    <label className="text-xs font-bold text-gray-700 dark:text-slate-200">شماره چک *</label>
                    <input 
                        type="text"
                        placeholder="شماره چک ضمانت..."
                        className="w-full border border-gray-300 dark:border-slate-700 rounded-lg p-2 text-xs md:text-sm dir-ltr outline-none bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-bold focus:border-purple-500" 
                        value={chequeNumber} 
                        onChange={e => setChequeNumber(e.target.value)} 
                    />
                </div>
                
                <div className="space-y-1">
                    <label className="text-xs font-bold text-gray-700 dark:text-slate-200">نام بانک (شرکت) *</label>
                    <select 
                        className="w-full border border-gray-300 dark:border-slate-700 rounded-lg p-2 text-xs md:text-sm outline-none bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-bold cursor-pointer focus:border-purple-500" 
                        value={chequeBank} 
                        onChange={e => setChequeBank(e.target.value)}
                    >
                        <option value="">انتخاب کنید...</option>
                        {companyBanks.length > 0 ? (
                            companyBanks.map((b, idx) => (
                                <option key={`${b}-${idx}`} value={b}>{b}</option>
                            ))
                        ) : (
                            <option disabled>بانکی تعریف نشده است</option>
                        )}
                    </select>
                </div>

                <div className="space-y-1">
                    <label className="text-xs font-bold text-gray-700 dark:text-slate-200">مبلغ چک (ریال) *</label>
                    <input 
                        type="text"
                        placeholder="مبلغ به ریال"
                        className="w-full border border-gray-300 dark:border-slate-700 rounded-lg p-2 text-xs md:text-sm dir-ltr outline-none bg-white dark:bg-slate-900 font-mono focus:border-purple-500 font-bold text-purple-700 dark:text-purple-300" 
                        value={amountStr} 
                        onChange={e => setAmountStr(formatNumberString(deformatNumberString(e.target.value).toString()))} 
                    />
                </div>
                
                <div className="space-y-1">
                    <label className="text-xs font-bold text-gray-700 dark:text-slate-200">تاریخ سررسید چک</label>
                    <TradeDatePicker 
                        value={dueDate} 
                        onChange={val => setDueDate(val)} 
                        placeholder="انتخاب سررسید..."
                    />
                </div>
                
                <button 
                    type="button"
                    data-cta-btn="true"
                    onClick={handleLocalAdd} 
                    className="bg-purple-600 hover:bg-purple-700 active:bg-purple-800 text-white p-2 rounded-lg text-xs md:text-sm font-bold h-[38px] flex items-center justify-center gap-1 transition-all shadow-sm shadow-purple-600/10"
                >
                    <Plus size={16} /> ثبت و ایجاد ردیف
                </button>
            </div>

            {/* List / Table of added guarantees */}
            <div className="border border-slate-100 dark:border-slate-800 rounded-xl overflow-hidden mt-4">
                <table className="w-full text-right text-xs">
                    <thead>
                        <tr className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-150 dark:border-slate-800 text-slate-600 dark:text-slate-200 font-extrabold select-none">
                            <th className="p-3 text-center w-12">ردیف</th>
                            <th className="p-3 text-center">شماره چک</th>
                            <th className="p-3 text-center">بانک</th>
                            <th className="p-3 text-center">مبلغ ضمانت (ریال)</th>
                            <th className="p-3 text-center">تاریخ سررسید</th>
                            <th className="p-3 text-center">وضعیت تسویه</th>
                            <th className="p-3 text-center w-16">حذف</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {guarantees.map((item, index) => {
                            const dueInfo = getGuaranteeDueStatus(item.dueDate, item.isDelivered);
                            return (
                                <tr key={`${item.chequeNumber}_${index}`} className={`hover:bg-slate-50/50 dark:hover:bg-slate-800/50 text-slate-800 dark:text-slate-100 ${item.isDelivered ? 'opacity-70' : dueInfo.needsFundAlert ? 'bg-amber-50/40 dark:bg-amber-950/20' : ''}`}>
                                    <td className="p-3 text-center font-bold text-slate-400 dark:text-slate-400">{index + 1}</td>
                                    <td className="p-3 text-center font-mono font-bold">{item.chequeNumber}</td>
                                    <td className="p-3 text-center font-bold text-slate-700 dark:text-slate-200">{item.bank}</td>
                                    <td className="p-3 text-center font-mono font-semibold text-purple-700 dark:text-purple-300">{formatCurrency(item.amount)}</td>
                                    <td className="p-3 text-center">
                                        <div className="flex flex-col items-center gap-0.5">
                                            <span className="font-mono text-slate-700 dark:text-slate-200 font-bold dir-ltr">{item.dueDate || '-'}</span>
                                            {!item.isDelivered && item.dueDate && item.dueDate !== '-' && (
                                                <span className={`text-[10px] px-1.5 py-0.5 rounded border ${dueInfo.badgeClass}`}>
                                                    {dueInfo.statusLabel}
                                                </span>
                                            )}
                                        </div>
                                    </td>
                                    <td className="p-3 text-center select-none">
                                        <button
                                            type="button"
                                            onClick={() => onToggleDelivery(index)}
                                            className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-[10px] font-black transition-all ${
                                                item.isDelivered 
                                                    ? 'bg-green-100 dark:bg-green-950/60 text-green-700 dark:text-green-300 hover:bg-green-200 border border-green-200 dark:border-green-800' 
                                                    : 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 hover:bg-red-200 border border-red-200 dark:border-red-800'
                                            }`}
                                        >
                                            {item.isDelivered ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                                            {item.isDelivered ? 'عودت داده شد (رفع تعهد)' : 'نزد سازمان (در جریان)'}
                                        </button>
                                    </td>
                                    <td className="p-3 text-center">
                                        <button 
                                            type="button"
                                            onClick={() => onDelete(index)} 
                                            className="text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 transition-colors p-1 hover:bg-red-50 dark:hover:bg-red-950/40 rounded"
                                            title="حذف ضمانت‌نامه"
                                        >
                                            <Trash2 size={15}/>
                                        </button>
                                    </td>
                                </tr>
                            );
                        })}
                        {guarantees.length === 0 && (
                            <tr>
                                <td colSpan={7} className="p-8 text-center text-slate-400 dark:text-slate-400 font-extrabold text-xs">
                                    هیچ چک ضمانت ارزی ثبت نشده است. اطلاعات چک را بالا وارد کنید و ثبت نمایید.
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

export default CurrencyGuaranteeSection;
