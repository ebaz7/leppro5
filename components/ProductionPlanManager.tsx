import React, { useState, useMemo, useEffect } from 'react';
import {
    Cpu,
    Plus,
    Trash2,
    X,
    Save,
    Calendar,
    CheckCircle2,
    FileText,
    Send,
    AlertTriangle,
    Lock,
    Unlock,
    Layers,
    PackageCheck,
    Users,
    Printer,
    Download
} from 'lucide-react';
import {
    ProductionMachine,
    ProductionLineGroup,
    ProductionPlanConfig,
    ProductionYarnRun,
    SystemSettings
} from '../types';
import toast from 'react-hot-toast';
import { getEffectiveApiUrl } from '../services/apiService';
import { exportReportHtmlSmart, generatePdfFromHtml, printHtmlInPage } from '../utils/pdfGenerator';
import { saveBlobAndOpenFile } from '../services/fileService';
import { SmartBotRecipientPicker } from './SmartBotRecipientPicker';

interface ProductionPlanManagerProps {
    dateFrom: string;
    dateTo: string;
    currentPlan: ProductionPlanConfig | null;
    settings?: SystemSettings;
    availableGroups: string[]; // List of master groups from Sayan
    availableItems?: string[]; // List of live item/yarn names from Sayan
    onPlanUpdated?: (updatedPlan: ProductionPlanConfig, newIdealTargets?: any) => void;
    className?: string;
}

const DEFAULT_LINE_GROUPS: ProductionLineGroup[] = [
    {
        groupName: 'dty یا پلی استر',
        machines: [
            { id: 'm_dty_1', code: 'DTY-01', name: 'دستگاه DTY شماره ۱ (بارمگ)', yarnCount: 150, positionsCount: 288, defectivePositions: 0, speedMpm: 800, efficiencyPct: 100, active: true },
            { id: 'm_dty_2', code: 'DTY-02', name: 'دستگاه DTY شماره ۲ (بارمگ)', yarnCount: 150, positionsCount: 288, defectivePositions: 0, speedMpm: 800, efficiencyPct: 100, active: true },
            { id: 'm_dty_3', code: 'DTY-03', name: 'دستگاه DTY شماره ۳ (تکستچره)', yarnCount: 75, positionsCount: 240, defectivePositions: 0, speedMpm: 750, efficiencyPct: 100, active: true },
            { id: 'm_dty_4', code: 'DTY-04', name: 'دستگاه DTY شماره ۴ (تکستچره)', yarnCount: 300, positionsCount: 216, defectivePositions: 0, speedMpm: 700, efficiencyPct: 100, active: true }
        ]
    },
    {
        groupName: 'POY',
        machines: [
            { id: 'm_poy_1', code: 'POY-01', name: 'خط ریسندگی POY شماره ۱', yarnCount: 250, positionsCount: 144, defectivePositions: 0, speedMpm: 2800, efficiencyPct: 100, active: true },
            { id: 'm_poy_2', code: 'POY-02', name: 'خط ریسندگی POY شماره ۲', yarnCount: 130, positionsCount: 144, defectivePositions: 0, speedMpm: 3000, efficiencyPct: 100, active: true }
        ]
    },
    {
        groupName: 'کش',
        machines: [
            { id: 'm_el_1', code: 'EL-01', name: 'دستگاه بافت کش شماره ۱', yarnCount: 150, positionsCount: 120, defectivePositions: 0, speedMpm: 450, efficiencyPct: 100, active: true },
            { id: 'm_el_2', code: 'EL-02', name: 'دستگاه بافت کش شماره ۲', yarnCount: 150, positionsCount: 120, defectivePositions: 0, speedMpm: 450, efficiencyPct: 100, active: true }
        ]
    },
    {
        groupName: 'اسپاندکس (کاور)',
        machines: [
            { id: 'm_sp_1', code: 'SP-01', name: 'دستگاه کاورینگ اسپاندکس ۱', yarnCount: 70, positionsCount: 128, defectivePositions: 0, speedMpm: 550, efficiencyPct: 100, active: true },
            { id: 'm_sp_2', code: 'SP-02', name: 'دستگاه کاورینگ اسپاندکس ۲', yarnCount: 140, positionsCount: 128, defectivePositions: 0, speedMpm: 500, efficiencyPct: 100, active: true }
        ]
    },
    {
        groupName: 'پلی استر شوایتر',
        machines: [
            { id: 'm_sch_1', code: 'SCH-01', name: 'دستگاه شوایتر شماره ۱', yarnCount: 150, positionsCount: 48, defectivePositions: 0, speedMpm: 600, efficiencyPct: 100, active: true }
        ]
    }
];

function escapeHtml(value: unknown): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function resolveEffectivePlanDays(
    ...candidates: Array<number | undefined | null>
): number {
    for (const c of candidates) {
        const n = Number(c);
        if (Number.isFinite(n) && n >= 1) return Math.round(n);
    }
    return 1;
}

export function calculateYarnRunEfficiencyPct(run: {
    positionsCount?: number;
    defectivePositions?: number;
    efficiencyPct?: number;
    manualEfficiency?: boolean;
}): number {
    const pos = Math.max(0, Number(run?.positionsCount) || 0);
    const def = Math.min(pos, Math.max(0, Number(run?.defectivePositions) || 0));
    const healthy = Math.max(0, pos - def);
    const autoEff = pos > 0 ? Number(((healthy / pos) * 100).toFixed(2)) : 0;
    if (run?.manualEfficiency === true && run.efficiencyPct !== undefined && run.efficiencyPct !== null) {
        return Math.min(100, Math.max(0, Number(run.efficiencyPct) || 0));
    }
    return autoEff;
}

/**
 * Standard Textile Capacity Formula per Yarn Run:
 * Daily Production (kg) = ((yarnCount * 60 * 24 * positionsCount * speedMpm) / 9,000,000) * (efficiencyPct / 100)
 * Note: When efficiency is auto-calculated as (positionsCount - defectivePositions) / positionsCount * 100,
 * this automatically yields output for healthy active positions.
 */
export function calculateYarnRunDailyCapacity(run: ProductionYarnRun): number {
    if (!run || run.active === false) return 0;
    const yarn = Number(run.yarnCount) || 0;
    const pos = Math.max(0, Number(run.positionsCount) || 0);
    const spd = Number(run.speedMpm) || 0;
    const eff = calculateYarnRunEfficiencyPct(run) / 100;
    if (yarn <= 0 || pos <= 0 || spd <= 0 || eff <= 0) return 0;
    return ((yarn * 60 * 24 * pos * spd) / 9000000) * eff;
}

export function normalizeProductionMachine(machine: ProductionMachine): ProductionMachine {
    const hasRuns = Array.isArray(machine.yarnRuns) && machine.yarnRuns.length > 0;
    const totalPositions = Math.max(0, Number(machine.positionsCount) || 0);

    if (hasRuns) {
        const runs = machine.yarnRuns!.map((r, idx) => {
            const pos = Math.max(0, Number(r.positionsCount) || 0);
            const def = Math.min(pos, Math.max(0, Number(r.defectivePositions) || 0));
            const eff = calculateYarnRunEfficiencyPct({ ...r, positionsCount: pos, defectivePositions: def });
            return {
                ...r,
                id: r.id || `${machine.id}_run_${idx + 1}`,
                yarnName: r.yarnName || `نخ ${idx + 1} (${r.yarnCount || machine.yarnCount || 150} دنییر)`,
                yarnCount: Number(r.yarnCount) || 0,
                positionsCount: pos,
                defectivePositions: def,
                speedMpm: Number(r.speedMpm) || 0,
                efficiencyPct: eff,
                active: r.active !== false
            };
        });

        const activeRuns = runs.filter(r => r.active !== false);
        const basisRuns = activeRuns.length > 0 ? activeRuns : runs;
        const allocatedPos = basisRuns.reduce((s, r) => s + r.positionsCount, 0);
        const totalDef = basisRuns.reduce((s, r) => s + (r.defectivePositions || 0), 0);
        const healthyPos = Math.max(0, allocatedPos - totalDef);
        const machineEff = allocatedPos > 0 ? Number(((healthyPos / allocatedPos) * 100).toFixed(2)) : 100;

        return {
            ...machine,
            positionsCount: totalPositions > 0 ? totalPositions : allocatedPos,
            defectivePositions: totalDef,
            yarnCount: basisRuns[0]?.yarnCount ?? machine.yarnCount ?? 150,
            speedMpm: basisRuns[0]?.speedMpm ?? machine.speedMpm ?? 750,
            efficiencyPct: machineEff,
            yarnRuns: runs
        };
    }

    const legacyDef = Math.min(totalPositions, Math.max(0, Number(machine.defectivePositions) || 0));
    const legacyManualEff =
        machine.efficiencyPct !== undefined &&
        machine.efficiencyPct !== null &&
        legacyDef === 0 &&
        Number(machine.efficiencyPct) !== 100;
    const legacyEff = calculateYarnRunEfficiencyPct({
        positionsCount: totalPositions,
        defectivePositions: legacyDef,
        efficiencyPct: machine.efficiencyPct,
        manualEfficiency: legacyManualEff
    });

    const initialRun: ProductionYarnRun = {
        id: `${machine.id}_run_1`,
        yarnName: machine.name ? `نخ ${machine.yarnCount || 150} (${machine.code || 'اصلی'})` : `نخ ${machine.yarnCount || 150}`,
        yarnCount: Number(machine.yarnCount) || 0,
        positionsCount: totalPositions,
        defectivePositions: legacyDef,
        speedMpm: Number(machine.speedMpm) || 0,
        efficiencyPct: legacyEff,
        manualEfficiency: legacyManualEff,
        active: machine.active !== false
    };

    return {
        ...machine,
        positionsCount: totalPositions,
        defectivePositions: legacyDef,
        efficiencyPct: legacyEff,
        yarnRuns: [initialRun]
    };
}

export function normalizeLineGroups(groups: ProductionLineGroup[] | undefined | null): ProductionLineGroup[] {
    const source = Array.isArray(groups) && groups.length > 0 ? groups : DEFAULT_LINE_GROUPS;
    return source.map(g => ({
        ...g,
        machines: (g.machines || []).map(m => normalizeProductionMachine(m))
    }));
}

export function calculateMachineDailyCapacity(machine: ProductionMachine): number {
    if (!machine || machine.active === false) return 0;
    if (Array.isArray(machine.yarnRuns) && machine.yarnRuns.length > 0) {
        return machine.yarnRuns.reduce((sum, run) => sum + calculateYarnRunDailyCapacity(run), 0);
    }
    const yarn = Number(machine.yarnCount) || 0;
    const pos = Math.max(0, Number(machine.positionsCount) || 0);
    const spd = Number(machine.speedMpm) || 0;
    const eff = calculateYarnRunEfficiencyPct(machine) / 100;
    if (yarn <= 0 || pos <= 0 || spd <= 0 || eff <= 0) return 0;
    return ((yarn * 60 * 24 * pos * spd) / 9000000) * eff;
}

export function calculateMachinePeriodCapacity(
    machine: ProductionMachine,
    fallbackDays: number = 1,
    lineDays?: number
): number {
    if (!machine || machine.active === false) return 0;
    if (Array.isArray(machine.yarnRuns) && machine.yarnRuns.length > 0) {
        return machine.yarnRuns.reduce((sum, run) => {
            if (run.active === false) return sum;
            const daily = calculateYarnRunDailyCapacity(run);
            const effDays = resolveEffectivePlanDays(run.daysCount, machine.daysCount, lineDays, fallbackDays);
            return sum + daily * effDays;
        }, 0);
    }
    const daily = calculateMachineDailyCapacity(machine);
    const effDays = resolveEffectivePlanDays(machine.daysCount, lineDays, fallbackDays);
    return daily * effDays;
}

async function blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
            const res = String(reader.result || '');
            resolve(res.split(',')[1] || '');
        };
        reader.onerror = () => reject(new Error('خطا در تبدیل PDF به باینری'));
        reader.readAsDataURL(blob);
    });
}

export const ProductionPlanManager: React.FC<ProductionPlanManagerProps> = ({
    dateFrom,
    dateTo,
    currentPlan,
    settings,
    availableGroups,
    availableItems = [],
    onPlanUpdated,
    className = ''
}) => {
    const calculatedDays = useMemo(() => {
        if (!dateFrom || !dateTo) return 1;
        if (dateFrom === dateTo) return 1;
        try {
            const p1 = dateFrom.split('/').map(Number);
            const p2 = dateTo.split('/').map(Number);
            if (p1.length === 3 && p2.length === 3) {
                const diffDays = (p2[0] - p1[0]) * 365 + (p2[1] - p1[1]) * 30 + (p2[2] - p1[2]) + 1;
                return Math.max(1, diffDays);
            }
        } catch (_) {}
        return 1;
    }, [dateFrom, dateTo]);

    const [planDays, setPlanDays] = useState<number>(() => currentPlan?.daysCount || calculatedDays || 1);
    const [planScope, setPlanScope] = useState<'daily' | 'monthly' | 'custom'>(() => {
        if (currentPlan?.scopeType === 'monthly') return 'monthly';
        if (currentPlan?.scopeType === 'custom') return 'custom';
        return calculatedDays > 1 ? 'custom' : 'daily';
    });

    const [lineGroups, setLineGroups] = useState<ProductionLineGroup[]>(() =>
        normalizeLineGroups(currentPlan?.lineGroups)
    );

    const [selectedGroupIndex, setSelectedGroupIndex] = useState<number>(0);
    const [isSaving, setIsSaving] = useState(false);
    const [newGroupNameInput, setNewGroupNameInput] = useState('');
    const [showAddGroupModal, setShowAddGroupModal] = useState(false);

    // Reporting & Bot dispatch controls
    const [reportScope, setReportScope] = useState<'factory' | 'line' | 'machine'>('factory');
    const [reportMachineKey, setReportMachineKey] = useState<string>('');
    const [isSendingBot, setIsSendingBot] = useState(false);
    const [isExportingPdf, setIsExportingPdf] = useState(false);
    const [botTargetMode, setBotTargetMode] = useState<'default' | 'custom'>('default');
    const [botPlatforms, setBotPlatforms] = useState<('telegram' | 'bale' | 'whatsapp')[]>(['bale', 'telegram', 'whatsapp']);
    const [customTeleIds, setCustomTeleIds] = useState<string[]>([]);
    const [customBaleIds, setCustomBaleIds] = useState<string[]>([]);
    const [customWaIds, setCustomWaIds] = useState<string[]>([]);
    const [botCustomNote, setBotCustomNote] = useState<string>('');

    // Sync local state when a new currentPlan is loaded from server (e.g., date range changed)
    useEffect(() => {
        if (currentPlan && Array.isArray(currentPlan.lineGroups) && currentPlan.lineGroups.length > 0) {
            setLineGroups(normalizeLineGroups(currentPlan.lineGroups));
            if (currentPlan.daysCount) {
                setPlanDays(Math.max(1, Number(currentPlan.daysCount) || 1));
            }
            if (currentPlan.scopeType === 'monthly' || currentPlan.scopeType === 'custom' || currentPlan.scopeType === 'daily') {
                setPlanScope(currentPlan.scopeType);
            }
        }
    }, [currentPlan]);

    const currentGroup = lineGroups[selectedGroupIndex] || lineGroups[0];

    // Flatten list of all machines for single-machine report selector
    const allMachinesIndex = useMemo(() => {
        const list: { key: string; groupIndex: number; groupName: string; machine: ProductionMachine }[] = [];
        lineGroups.forEach((grp, gIdx) => {
            (grp.machines || []).forEach(m => {
                list.push({
                    key: `${gIdx}::${m.id}`,
                    groupIndex: gIdx,
                    groupName: grp.groupName,
                    machine: m
                });
            });
        });
        return list;
    }, [lineGroups]);

    useEffect(() => {
        if (allMachinesIndex.length > 0 && !allMachinesIndex.some(x => x.key === reportMachineKey)) {
            setReportMachineKey(allMachinesIndex[0].key);
        }
    }, [allMachinesIndex, reportMachineKey]);

    // Grand Totals & Hierarchical Stats Calculation
    const overallPlanStats = useMemo(() => {
        let totalDailyKg = 0;
        let totalPeriodKg = 0;
        let activeMachinesCount = 0;
        let totalMachinesCount = 0;
        let totalPositions = 0;
        let totalDefectivePositions = 0;

        const groupBreakdown: Record<
            string,
            {
                dailyKg: number;
                periodKg: number;
                machinesCount: number;
                effectiveDays: number;
                totalPositions: number;
                defectivePositions: number;
                avgEfficiencyPct: number;
            }
        > = {};

        const productSummaryMap = new Map<string, { yarnName: string; dailyKg: number; periodKg: number; positions: number; defective: number; lines: Set<string> }>();

        lineGroups.forEach(grp => {
            const lineEffDays = resolveEffectivePlanDays(grp.daysCount, planDays);
            let grpDaily = 0;
            let grpPeriod = 0;
            let grpCount = 0;
            let grpPositions = 0;
            let grpDefective = 0;

            (grp.machines || []).forEach(rawM => {
                const m = normalizeProductionMachine(rawM);
                totalMachinesCount += 1;
                if (m.active !== false) {
                    activeMachinesCount += 1;
                    grpCount += 1;
                    const runs = m.yarnRuns || [];
                    runs.forEach(run => {
                        if (run.active === false) return;
                        const runDaily = calculateYarnRunDailyCapacity(run);
                        const runEffDays = resolveEffectivePlanDays(run.daysCount, m.daysCount, grp.daysCount, planDays);
                        const runPeriod = runDaily * runEffDays;
                        const runPos = Math.max(0, Number(run.positionsCount) || 0);
                        const runDef = Math.min(runPos, Math.max(0, Number(run.defectivePositions) || 0));

                        grpDaily += runDaily;
                        grpPeriod += runPeriod;
                        grpPositions += runPos;
                        grpDefective += runDef;

                        const pName = (run.yarnName || `نخ ${run.yarnCount || 0}`).trim();
                        const existing = productSummaryMap.get(pName) || {
                            yarnName: pName,
                            dailyKg: 0,
                            periodKg: 0,
                            positions: 0,
                            defective: 0,
                            lines: new Set<string>()
                        };
                        existing.dailyKg += runDaily;
                        existing.periodKg += runPeriod;
                        existing.positions += runPos;
                        existing.defective += runDef;
                        existing.lines.add(grp.groupName);
                        productSummaryMap.set(pName, existing);
                    });
                }
            });

            totalDailyKg += grpDaily;
            totalPeriodKg += grpPeriod;
            totalPositions += grpPositions;
            totalDefectivePositions += grpDefective;

            const grpAvgEff = grpPositions > 0 ? Number((((grpPositions - grpDefective) / grpPositions) * 100).toFixed(2)) : 100;
            groupBreakdown[grp.groupName] = {
                dailyKg: grpDaily,
                periodKg: grpPeriod,
                machinesCount: grpCount,
                effectiveDays: lineEffDays,
                totalPositions: grpPositions,
                defectivePositions: grpDefective,
                avgEfficiencyPct: grpAvgEff
            };
        });

        const factoryAvgEff =
            totalPositions > 0
                ? Number((((totalPositions - totalDefectivePositions) / totalPositions) * 100).toFixed(2))
                : 100;

        return {
            totalDailyKg,
            totalPeriodKg,
            activeMachinesCount,
            totalMachinesCount,
            totalPositions,
            totalDefectivePositions,
            factoryAvgEff,
            groupBreakdown,
            productSummary: Array.from(productSummaryMap.values()).sort((a, b) => b.periodKg - a.periodKg)
        };
    }, [lineGroups, planDays]);

    // Sync line-level daysCount
    const handleUpdateGroupDays = (grpIdx: number, rawVal: string) => {
        const parsed = rawVal.trim() === '' ? undefined : Math.max(1, Math.min(365, parseInt(rawVal, 10) || 1));
        setLineGroups(prev => {
            const next = [...prev];
            if (!next[grpIdx]) return prev;
            next[grpIdx] = { ...next[grpIdx], daysCount: parsed };
            return next;
        });
    };

    // Update a machine-level field
    const handleUpdateMachine = (grpIdx: number, machineId: string, field: keyof ProductionMachine, value: any) => {
        setLineGroups(prev => {
            const next = [...prev];
            const grp = { ...next[grpIdx] };
            grp.machines = grp.machines.map(rawM => {
                if (rawM.id !== machineId) return rawM;
                const updated: ProductionMachine = { ...rawM, [field]: value };
                // Re-normalize rolled-up summary fields
                return normalizeProductionMachine(updated);
            });
            next[grpIdx] = grp;
            return next;
        });
    };

    // Update a single yarn run row inside a machine (with auto-efficiency from defectivePositions!)
    const handleUpdateYarnRun = (
        grpIdx: number,
        machineId: string,
        runId: string,
        field: keyof ProductionYarnRun,
        value: any
    ) => {
        setLineGroups(prev => {
            const next = [...prev];
            const grp = { ...next[grpIdx] };
            grp.machines = grp.machines.map(rawM => {
                if (rawM.id !== machineId) return rawM;
                const m = normalizeProductionMachine(rawM);
                const nextRuns = (m.yarnRuns || []).map(run => {
                    if (run.id !== runId) return run;
                    const updatedRun: ProductionYarnRun = { ...run, [field]: value };

                    if (field === 'positionsCount' || field === 'defectivePositions') {
                        const pos = Math.max(0, Number(updatedRun.positionsCount) || 0);
                        const def = Math.min(pos, Math.max(0, Number(updatedRun.defectivePositions) || 0));
                        updatedRun.positionsCount = pos;
                        updatedRun.defectivePositions = def;
                        if (updatedRun.manualEfficiency !== true) {
                            updatedRun.efficiencyPct = pos > 0 ? Number((((pos - def) / pos) * 100).toFixed(2)) : 0;
                        }
                    } else if (field === 'efficiencyPct') {
                        const num = Math.min(100, Math.max(0, Number(value) || 0));
                        updatedRun.efficiencyPct = num;
                        updatedRun.manualEfficiency = true;
                    } else if (field === 'manualEfficiency' && value === false) {
                        updatedRun.manualEfficiency = false;
                        updatedRun.efficiencyPct = calculateYarnRunEfficiencyPct({
                            ...updatedRun,
                            manualEfficiency: false
                        });
                    }
                    return updatedRun;
                });

                return normalizeProductionMachine({ ...m, yarnRuns: nextRuns });
            });
            next[grpIdx] = grp;
            return next;
        });
    };

    // Add a new yarn run row to an existing machine
    const handleAddYarnRun = (grpIdx: number, machineId: string) => {
        setLineGroups(prev => {
            const next = [...prev];
            const grp = { ...next[grpIdx] };
            grp.machines = grp.machines.map(rawM => {
                if (rawM.id !== machineId) return rawM;
                const m = normalizeProductionMachine(rawM);
                const existingRuns = m.yarnRuns || [];
                const usedPositions = existingRuns
                    .filter(r => r.active !== false)
                    .reduce((s, r) => s + (Number(r.positionsCount) || 0), 0);
                const remainingPositions = Math.max(0, (Number(m.positionsCount) || 0) - usedPositions);
                const defaultPos = remainingPositions > 0 ? remainingPositions : Math.max(12, Math.round((Number(m.positionsCount) || 144) / 2));

                const newRun: ProductionYarnRun = {
                    id: `${m.id}_run_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    yarnName: `نخ ${existingRuns.length + 1} (${m.code || grp.groupName})`,
                    yarnCount: existingRuns[0]?.yarnCount || m.yarnCount || 150,
                    positionsCount: defaultPos,
                    defectivePositions: 0,
                    speedMpm: existingRuns[0]?.speedMpm || m.speedMpm || 750,
                    efficiencyPct: 100,
                    manualEfficiency: false,
                    active: true
                };
                return normalizeProductionMachine({
                    ...m,
                    yarnRuns: [...existingRuns, newRun]
                });
            });
            next[grpIdx] = grp;
            return next;
        });
        toast.success('ردیف نخ جدید به دستگاه اضافه شد.');
    };

    // Delete a yarn run row from a machine
    const handleDeleteYarnRun = (grpIdx: number, machineId: string, runId: string) => {
        setLineGroups(prev => {
            const next = [...prev];
            const grp = { ...next[grpIdx] };
            grp.machines = grp.machines.map(rawM => {
                if (rawM.id !== machineId) return rawM;
                const m = normalizeProductionMachine(rawM);
                const remainingRuns = (m.yarnRuns || []).filter(r => r.id !== runId);
                if (remainingRuns.length === 0) {
                    toast.error('هر دستگاه باید حداقل یک ردیف نخ داشته باشد.');
                    return m;
                }
                return normalizeProductionMachine({
                    ...m,
                    yarnRuns: remainingRuns
                });
            });
            next[grpIdx] = grp;
            return next;
        });
    };

    // Add new machine to current group
    const handleAddMachine = (grpIdx: number) => {
        const grp = lineGroups[grpIdx];
        if (!grp) return;
        const newNum = (grp.machines?.length || 0) + 1;
        const newId = `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const code = `${grp.groupName.substring(0, 3).toUpperCase()}-${String(newNum).padStart(2, '0')}`;
        const newMachine = normalizeProductionMachine({
            id: newId,
            code,
            name: `دستگاه جدید شماره ${newNum}`,
            yarnCount: 150,
            positionsCount: 240,
            defectivePositions: 0,
            speedMpm: 750,
            efficiencyPct: 100,
            active: true,
            yarnRuns: [
                {
                    id: `${newId}_run_1`,
                    yarnName: `نخ ۱۵۰ دنییر (${code})`,
                    yarnCount: 150,
                    positionsCount: 240,
                    defectivePositions: 0,
                    speedMpm: 750,
                    efficiencyPct: 100,
                    manualEfficiency: false,
                    active: true
                }
            ]
        });
        setLineGroups(prev => {
            const next = [...prev];
            next[grpIdx] = {
                ...next[grpIdx],
                machines: [...(next[grpIdx].machines || []), newMachine]
            };
            return next;
        });
        toast.success(`دستگاه جدید به خط ${grp.groupName} افزوده شد.`);
    };

    const handleDeleteMachine = (grpIdx: number, machineId: string) => {
        setLineGroups(prev => {
            const next = [...prev];
            next[grpIdx] = {
                ...next[grpIdx],
                machines: next[grpIdx].machines.filter(m => m.id !== machineId)
            };
            return next;
        });
        toast('دستگاه حذف شد.');
    };

    const handleAddNewGroup = () => {
        const cleanName = newGroupNameInput.trim();
        if (!cleanName) {
            toast.error('لطفاً نام گروه کالایی یا خط تولید را وارد نمایید.');
            return;
        }
        if (lineGroups.some(g => g.groupName.toLowerCase() === cleanName.toLowerCase())) {
            toast.error('این گروه کالایی قبلاً در لیست وجود دارد.');
            return;
        }

        const newId = `m_${Date.now()}_1`;
        const code = `${cleanName.substring(0, 3).toUpperCase()}-01`;
        const newGroup: ProductionLineGroup = {
            groupName: cleanName,
            machines: [
                normalizeProductionMachine({
                    id: newId,
                    code,
                    name: `دستگاه شماره ۱ (${cleanName})`,
                    yarnCount: 150,
                    positionsCount: 216,
                    defectivePositions: 0,
                    speedMpm: 700,
                    efficiencyPct: 100,
                    active: true,
                    yarnRuns: [
                        {
                            id: `${newId}_run_1`,
                            yarnName: `نخ اصلی (${cleanName})`,
                            yarnCount: 150,
                            positionsCount: 216,
                            defectivePositions: 0,
                            speedMpm: 700,
                            efficiencyPct: 100,
                            manualEfficiency: false,
                            active: true
                        }
                    ]
                })
            ]
        };

        setLineGroups(prev => [...prev, newGroup]);
        setSelectedGroupIndex(lineGroups.length);
        setNewGroupNameInput('');
        setShowAddGroupModal(false);
        toast.success(`گروه کالایی «${cleanName}» به پلن تولید اضافه شد.`);
    };

    const handleDeleteGroup = (grpIdx: number) => {
        const grp = lineGroups[grpIdx];
        if (!grp) return;
        if (!window.confirm(`آیا از حذف کامل خط و گروه کالایی «${grp.groupName}» اطمینان دارید؟`)) return;

        setLineGroups(prev => prev.filter((_, idx) => idx !== grpIdx));
        setSelectedGroupIndex(0);
        toast.success(`گروه «${grp.groupName}» حذف گردید.`);
    };

    const handleSavePlan = async (isDefaultOnly = false) => {
        setIsSaving(true);
        try {
            const planPayload: ProductionPlanConfig = {
                scopeType: planScope,
                dateFrom: dateFrom || '',
                dateTo: dateTo || dateFrom || '',
                daysCount: planDays,
                title: isDefaultOnly
                    ? 'تنظیمات پیش‌فرض خطوط و ماشین‌آلات تولید'
                    : `پلن تولید دوره ${dateFrom || ''} تا ${dateTo || dateFrom || ''} (${planDays} روزه)`,
                lineGroups
            };

            const res = await fetch(getEffectiveApiUrl('/api/sayan/production-plan/save'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    plan: planPayload,
                    dateFrom: isDefaultOnly ? null : dateFrom,
                    dateTo: isDefaultOnly ? null : (dateTo || dateFrom),
                    isDefault: isDefaultOnly,
                    applyToIdealTargets: true
                })
            });

            const data = await res.json();
            if (data.success) {
                toast.success('پلن تولید و ظرفیت‌های ایده‌آل با موفقیت ذخیره و اعمال گردید ✓', { duration: 5000 });
                if (onPlanUpdated) {
                    onPlanUpdated(data.plan, data.idealTargets);
                }
            } else {
                toast.error(data.error || 'خطا در ذخیره پلن تولید');
            }
        } catch (e: any) {
            console.error('Save production plan error:', e);
            toast.error('خطا در برقراری ارتباط با سرور: ' + e.message);
        } finally {
            setIsSaving(false);
        }
    };

    // Build Executive / Managerial Paginated A4 Landscape HTML + Caption
    const buildPlanReportPayload = (
        overrideScope?: 'factory' | 'line' | 'machine',
        overrideMachineKey?: string
    ) => {
        const scope = overrideScope || reportScope;
        const machineKey = overrideMachineKey || reportMachineKey;

        let targetGroups: ProductionLineGroup[] = [];
        let scopeBadge = 'کل کارخانه';
        let scopeTitle = 'گزارش مدیریتی برنامه‌ریزی و ظرفیت تولید کل کارخانه';
        let fileSlug = 'Full_Factory';

        if (scope === 'line' && currentGroup) {
            targetGroups = [currentGroup];
            scopeBadge = `خط ${currentGroup.groupName}`;
            scopeTitle = `گزارش مدیریتی پلن و ظرفیت خط تولید: ${currentGroup.groupName}`;
            fileSlug = `Line_${currentGroup.groupName}`;
        } else if (scope === 'machine') {
            const match = allMachinesIndex.find(x => x.key === machineKey) || allMachinesIndex[0];
            if (match) {
                const parentGrp = lineGroups[match.groupIndex];
                targetGroups = [{
                    groupName: parentGrp.groupName,
                    daysCount: parentGrp.daysCount,
                    machines: [match.machine]
                }];
                scopeBadge = `دستگاه ${match.machine.code || 'تکی'}`;
                scopeTitle = `گزارش فنی و ظرفیت دستگاه ${match.machine.code} (${match.machine.name}) — خط ${parentGrp.groupName}`;
                fileSlug = `Machine_${match.machine.code || 'Unit'}`;
            }
        } else {
            targetGroups = lineGroups;
        }

        let summaryDailyKg = 0;
        let summaryPeriodKg = 0;
        let summaryPositions = 0;
        let summaryDefective = 0;
        let summaryMachines = 0;
        let summaryActiveRuns = 0;

        const itemRollup = new Map<string, { name: string; dailyKg: number; periodKg: number; pos: number; def: number; lines: Set<string> }>();
        const lineOverviewList: {
            groupName: string;
            activeMachines: number;
            runsCount: number;
            pos: number;
            def: number;
            healthy: number;
            effPct: number;
            lineEffDays: number;
            dailyKg: number;
            periodKg: number;
        }[] = [];

        const sectionsHtml = targetGroups.map(grp => {
            const lineEffDays = resolveEffectivePlanDays(grp.daysCount, planDays);
            let lineDailyKg = 0;
            let linePeriodKg = 0;
            let linePositions = 0;
            let lineDefective = 0;
            let lineActiveMachines = 0;
            let lineRunsCount = 0;

            const rowsHtml = (grp.machines || []).map((rawM, mIdx) => {
                const m = normalizeProductionMachine(rawM);
                const mRuns = m.yarnRuns || [];
                const machineEffDays = resolveEffectivePlanDays(m.daysCount, grp.daysCount, planDays);
                const mActive = m.active !== false;
                if (mActive) {
                    summaryMachines++;
                    lineActiveMachines++;
                }

                let mDaily = 0;
                let mPeriod = 0;
                let mPos = 0;
                let mDef = 0;

                const yarnRowsHtml = mRuns.map((run, rIdx) => {
                    const rActive = mActive && run.active !== false;
                    const runDaily = rActive ? calculateYarnRunDailyCapacity(run) : 0;
                    const runDays = resolveEffectivePlanDays(run.daysCount, m.daysCount, grp.daysCount, planDays);
                    const runPeriod = runDaily * runDays;
                    const pos = Math.max(0, Number(run.positionsCount) || 0);
                    const def = Math.min(pos, Math.max(0, Number(run.defectivePositions) || 0));
                    const healthy = Math.max(0, pos - def);
                    const effPct = calculateYarnRunEfficiencyPct(run);

                    if (rActive) {
                        summaryActiveRuns++;
                        lineRunsCount++;
                        mDaily += runDaily;
                        mPeriod += runPeriod;
                        mPos += pos;
                        mDef += def;

                        const itemKey = (run.yarnName || `نخ ${run.yarnCount || 0}`).trim();
                        const prevItem = itemRollup.get(itemKey) || { name: itemKey, dailyKg: 0, periodKg: 0, pos: 0, def: 0, lines: new Set<string>() };
                        prevItem.dailyKg += runDaily;
                        prevItem.periodKg += runPeriod;
                        prevItem.pos += pos;
                        prevItem.def += def;
                        prevItem.lines.add(grp.groupName);
                        itemRollup.set(itemKey, prevItem);
                    }

                    return `
                        <tr class="${rActive ? (mIdx % 2 === 0 ? 'row-even' : 'row-odd') : 'inactive-row'}">
                            ${rIdx === 0 ? `<td rowspan="${mRuns.length}" class="machine-cell num-col"><strong>${(mIdx + 1).toLocaleString('fa-IR')}</strong></td>` : ''}
                            ${rIdx === 0 ? `
                                <td rowspan="${mRuns.length}" class="machine-cell text-right">
                                    <div class="machine-title-line">
                                        <span class="code-badge">${escapeHtml(m.code)}</span>
                                        <span class="machine-name">${escapeHtml(m.name)}</span>
                                    </div>
                                    <div class="machine-meta">کل پوزیشن: ${Number(m.positionsCount || 0).toLocaleString('fa-IR')} &bull; بازه: ${machineEffDays.toLocaleString('fa-IR')} روز</div>
                                </td>` : ''}
                            <td class="text-right yarn-col"><strong>${escapeHtml(run.yarnName || `نخ ${run.yarnCount}`)}</strong>${!rActive ? ' <span class="badge-off">(توقف)</span>' : ''}</td>
                            <td class="mono nowrap">${Number(run.yarnCount || 0).toLocaleString('fa-IR')}</td>
                            <td class="mono nowrap">${pos.toLocaleString('fa-IR')}</td>
                            <td class="mono nowrap ${def > 0 ? 'text-rose' : 'text-muted'}">${def.toLocaleString('fa-IR')}</td>
                            <td class="mono nowrap">${healthy.toLocaleString('fa-IR')}</td>
                            <td class="mono nowrap"><strong>${effPct.toFixed(1)}%</strong>${run.manualEfficiency ? '<span class="eff-manual">*</span>' : ''}</td>
                            <td class="mono nowrap">${Number(run.speedMpm || 0).toLocaleString('fa-IR')}</td>
                            <td class="mono nowrap">${runDays.toLocaleString('fa-IR')} روز</td>
                            <td class="mono nowrap text-emerald"><strong>${Math.round(runDaily).toLocaleString('fa-IR')}</strong></td>
                            <td class="mono nowrap text-indigo"><strong>${Math.round(runPeriod).toLocaleString('fa-IR')}</strong></td>
                        </tr>
                    `;
                }).join('');

                if (mActive) {
                    lineDailyKg += mDaily;
                    linePeriodKg += mPeriod;
                    linePositions += mPos;
                    lineDefective += mDef;
                }

                const mSubRow = mRuns.length > 1
                    ? `<tr class="machine-subtotal">
                        <td colspan="4" class="text-right">جمع کل دستگاه ${escapeHtml(m.code)} (${escapeHtml(m.name)})</td>
                        <td class="mono nowrap">${mPos.toLocaleString('fa-IR')}</td>
                        <td class="mono nowrap ${mDef > 0 ? 'text-rose' : ''}">${mDef.toLocaleString('fa-IR')}</td>
                        <td class="mono nowrap">${Math.max(0, mPos - mDef).toLocaleString('fa-IR')}</td>
                        <td class="mono nowrap">${mPos > 0 ? (((mPos - mDef) / mPos) * 100).toFixed(1) : '0.0'}%</td>
                        <td colspan="2"></td>
                        <td class="mono nowrap">${Math.round(mDaily).toLocaleString('fa-IR')}</td>
                        <td class="mono nowrap">${Math.round(mPeriod).toLocaleString('fa-IR')}</td>
                    </tr>`
                    : '';

                return yarnRowsHtml + mSubRow;
            }).join('');

            summaryDailyKg += lineDailyKg;
            summaryPeriodKg += linePeriodKg;
            summaryPositions += linePositions;
            summaryDefective += lineDefective;
            const lineHealthy = Math.max(0, linePositions - lineDefective);
            const lineEffPctNum = linePositions > 0 ? ((lineHealthy / linePositions) * 100) : 100;

            lineOverviewList.push({
                groupName: grp.groupName,
                activeMachines: lineActiveMachines,
                runsCount: lineRunsCount,
                pos: linePositions,
                def: lineDefective,
                healthy: lineHealthy,
                effPct: lineEffPctNum,
                lineEffDays,
                dailyKg: lineDailyKg,
                periodKg: linePeriodKg
            });

            return `
                <section class="line-section">
                    <div class="line-header">
                        <div class="line-header-right">
                            <span class="line-badge">${escapeHtml(grp.groupName)}</span>
                            <span class="line-meta">${lineActiveMachines.toLocaleString('fa-IR')} دستگاه فعال &bull; بازه پیش‌فرض خط: ${lineEffDays.toLocaleString('fa-IR')} روز &bull; پوزیشن سالم: ${lineHealthy.toLocaleString('fa-IR')} از ${linePositions.toLocaleString('fa-IR')} (بازدهی ${lineEffPctNum.toFixed(1)}%)</span>
                        </div>
                        <div class="line-totals">
                            <span>روزانه: <strong>${Math.round(lineDailyKg).toLocaleString('fa-IR')} kg</strong></span>
                            <span class="sep">|</span>
                            <span>کل دوره: <strong>${Math.round(linePeriodKg).toLocaleString('fa-IR')} kg</strong></span>
                        </div>
                    </div>
                    <table>
                        <thead>
                            <tr>
                                <th style="width:3%">#</th>
                                <th style="width:18%">دستگاه</th>
                                <th style="width:20%">نام نخ / کالا</th>
                                <th style="width:6%">نمره</th>
                                <th style="width:7%">پوزیشن</th>
                                <th style="width:6%">معیوب</th>
                                <th style="width:6%">سالم</th>
                                <th style="width:7%">بازدهی</th>
                                <th style="width:7%">سرعت</th>
                                <th style="width:6%">بازه</th>
                                <th style="width:7%">روزانه (kg)</th>
                                <th style="width:7%">دوره (kg)</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${rowsHtml}
                        </tbody>
                    </table>
                </section>
            `;
        }).join('');

        const summaryHealthy = Math.max(0, summaryPositions - summaryDefective);
        const overallEff = summaryPositions > 0 ? ((summaryHealthy / summaryPositions) * 100).toFixed(2) : '100.00';

        // Executive Cross-Line Overview Table (shown for multi-line / full factory report)
        const executiveLinesSummaryHtml = (scope === 'factory' && lineOverviewList.length > 1)
            ? `
                <section class="exec-overview">
                    <div class="section-heading">خلاصه مدیریتی مقایسه خطوط تولید کارخانه</div>
                    <table>
                        <thead>
                            <tr>
                                <th style="width:4%">#</th>
                                <th style="width:20%">خط تولید / گروه کالایی</th>
                                <th style="width:8%">دستگاه فعال</th>
                                <th style="width:7%">ردیف نخ</th>
                                <th style="width:9%">پوزیشن کل</th>
                                <th style="width:7%">معیوب</th>
                                <th style="width:8%">سالم</th>
                                <th style="width:8%">بازدهی خط</th>
                                <th style="width:7%">بازه خط</th>
                                <th style="width:9%">روزانه (kg)</th>
                                <th style="width:9%">دوره (kg)</th>
                                <th style="width:4%">سهم</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${lineOverviewList.map((lo, idx) => {
                                const sharePct = summaryPeriodKg > 0 ? (lo.periodKg / summaryPeriodKg) * 100 : 0;
                                return `
                                    <tr>
                                        <td class="mono">${(idx + 1).toLocaleString('fa-IR')}</td>
                                        <td class="text-right"><strong>${escapeHtml(lo.groupName)}</strong></td>
                                        <td class="mono nowrap">${lo.activeMachines.toLocaleString('fa-IR')}</td>
                                        <td class="mono nowrap">${lo.runsCount.toLocaleString('fa-IR')}</td>
                                        <td class="mono nowrap">${lo.pos.toLocaleString('fa-IR')}</td>
                                        <td class="mono nowrap ${lo.def > 0 ? 'text-rose' : 'text-muted'}">${lo.def.toLocaleString('fa-IR')}</td>
                                        <td class="mono nowrap">${lo.healthy.toLocaleString('fa-IR')}</td>
                                        <td class="mono nowrap"><strong>${lo.effPct.toFixed(1)}%</strong></td>
                                        <td class="mono nowrap">${lo.lineEffDays.toLocaleString('fa-IR')} روز</td>
                                        <td class="mono nowrap text-emerald"><strong>${Math.round(lo.dailyKg).toLocaleString('fa-IR')}</strong></td>
                                        <td class="mono nowrap text-indigo"><strong>${Math.round(lo.periodKg).toLocaleString('fa-IR')}</strong></td>
                                        <td class="mono nowrap">${sharePct.toFixed(0)}%</td>
                                    </tr>
                                `;
                            }).join('')}
                        </tbody>
                        <tfoot>
                            <tr class="grand-total-row">
                                <td colspan="2" class="text-right">جمع کل ظرفیت مهندسی کارخانه</td>
                                <td class="mono nowrap">${summaryMachines.toLocaleString('fa-IR')}</td>
                                <td class="mono nowrap">${summaryActiveRuns.toLocaleString('fa-IR')}</td>
                                <td class="mono nowrap">${summaryPositions.toLocaleString('fa-IR')}</td>
                                <td class="mono nowrap text-rose">${summaryDefective.toLocaleString('fa-IR')}</td>
                                <td class="mono nowrap">${summaryHealthy.toLocaleString('fa-IR')}</td>
                                <td class="mono nowrap">${overallEff}%</td>
                                <td class="mono nowrap">${planDays.toLocaleString('fa-IR')} روز</td>
                                <td class="mono nowrap">${Math.round(summaryDailyKg).toLocaleString('fa-IR')}</td>
                                <td class="mono nowrap">${Math.round(summaryPeriodKg).toLocaleString('fa-IR')}</td>
                                <td class="mono nowrap">100%</td>
                            </tr>
                        </tfoot>
                    </table>
                </section>
            `
            : '';

        const itemsSummaryRows = Array.from(itemRollup.values())
            .sort((a, b) => b.periodKg - a.periodKg)
            .map((it, i) => `
                <tr>
                    <td class="mono">${(i + 1).toLocaleString('fa-IR')}</td>
                    <td class="text-right"><strong>${escapeHtml(it.name)}</strong></td>
                    <td class="text-right text-muted">${escapeHtml(Array.from(it.lines).join('، '))}</td>
                    <td class="mono nowrap">${it.pos.toLocaleString('fa-IR')}</td>
                    <td class="mono nowrap ${it.def > 0 ? 'text-rose' : 'text-muted'}">${it.def.toLocaleString('fa-IR')}</td>
                    <td class="mono nowrap">${Math.max(0, it.pos - it.def).toLocaleString('fa-IR')}</td>
                    <td class="mono nowrap text-emerald"><strong>${Math.round(it.dailyKg).toLocaleString('fa-IR')}</strong></td>
                    <td class="mono nowrap text-indigo"><strong>${Math.round(it.periodKg).toLocaleString('fa-IR')}</strong></td>
                </tr>
            `).join('');

        const dateRangeText = dateFrom ? (dateTo && dateTo !== dateFrom ? `${dateFrom} تا ${dateTo}` : dateFrom) : 'بازه فعال سیستم';
        const nowShamsi = `${new Date().toLocaleDateString('fa-IR')} — ${new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })}`;
        const companyTitle = settings?.appName ? String(settings.appName) : 'گزارش رسمی برنامه‌ریزی و مهندسی تولید';

        const html = `<!DOCTYPE html>
<html dir="rtl" lang="fa">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(scopeTitle)}</title>
<style>
    @page {
        size: A4 landscape;
        margin: 9mm 9mm 11mm 9mm;
    }
    * { box-sizing: border-box; }
    body {
        font-family: 'Vazirmatn', 'Tahoma', Arial, sans-serif;
        direction: rtl;
        color: #0f172a;
        background: #ffffff;
        margin: 0;
        padding: 0;
        font-size: 9.5px;
        line-height: 1.4;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
    }
    .exec-banner {
        border: 1.5px solid #1e293b;
        border-top: 5px solid #1e3a8a;
        border-radius: 8px;
        background: #f8fafc;
        padding: 10px 14px;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 12px;
        margin-bottom: 10px;
        break-inside: avoid;
        page-break-inside: avoid;
    }
    .exec-brand {
        font-size: 9px;
        font-weight: 800;
        color: #1e40af;
        margin-bottom: 2px;
    }
    .doc-title {
        font-size: 14px;
        font-weight: 900;
        color: #0f172a;
        margin: 0 0 4px 0;
    }
    .doc-sub {
        font-size: 9px;
        color: #475569;
        margin: 0;
    }
    .exec-meta-box {
        text-align: left;
        border-right: 1px solid #cbd5e1;
        padding-right: 12px;
        font-size: 9px;
        color: #334155;
        white-space: nowrap;
    }
    .scope-pill {
        display: inline-block;
        background: #1e3a8a;
        color: #ffffff;
        font-weight: 800;
        font-size: 9px;
        padding: 2px 8px;
        border-radius: 4px;
        margin-bottom: 4px;
    }
    .kpi-grid {
        display: grid;
        grid-template-columns: repeat(5, 1fr);
        gap: 8px;
        margin-bottom: 12px;
        break-inside: avoid;
        page-break-inside: avoid;
    }
    .kpi-card {
        border: 1px solid #cbd5e1;
        border-top: 3px solid #3b82f6;
        background: #ffffff;
        border-radius: 7px;
        padding: 7px 9px;
        break-inside: avoid;
        page-break-inside: avoid;
    }
    .kpi-card.emerald { border-top-color: #059669; }
    .kpi-card.indigo { border-top-color: #4338ca; }
    .kpi-card.amber { border-top-color: #d97706; }
    .kpi-card.rose { border-top-color: #e11d48; }
    .kpi-label { font-size: 8.5px; color: #64748b; font-weight: 700; display: block; }
    .kpi-val { font-size: 12.5px; font-weight: 900; color: #0f172a; margin-top: 3px; display: block; }
    .kpi-sub { font-size: 8px; color: #475569; margin-top: 2px; display: block; }

    .section-heading {
        font-size: 10.5px;
        font-weight: 900;
        color: #0f172a;
        border-right: 4px solid #1e40af;
        padding-right: 7px;
        margin: 0 0 6px 0;
        break-after: avoid;
        page-break-after: avoid;
    }
    .exec-overview { margin-bottom: 14px; break-inside: avoid; page-break-inside: avoid; }
    .line-section { margin-bottom: 14px; }
    .line-header {
        background: #eff6ff;
        border: 1px solid #93c5fd;
        border-bottom: none;
        border-radius: 6px 6px 0 0;
        padding: 6px 10px;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        break-inside: avoid;
        page-break-inside: avoid;
        break-after: avoid;
        page-break-after: avoid;
    }
    .line-header-right { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
    .line-badge {
        background: #1e3a8a;
        color: #ffffff;
        font-weight: 900;
        font-size: 10px;
        padding: 2px 8px;
        border-radius: 4px;
    }
    .line-meta { font-size: 9px; color: #334155; font-weight: 600; }
    .line-totals { font-size: 9.5px; color: #065f46; white-space: nowrap; }
    .line-totals .sep { color: #94a3b8; margin: 0 5px; }

    table {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
    }
    thead { display: table-header-group; }
    tfoot { display: table-row-group; }
    tr {
        break-inside: avoid;
        page-break-inside: avoid;
    }
    th, td {
        border: 1px solid #cbd5e1;
        padding: 4px 4px;
        text-align: center;
        vertical-align: middle;
        word-wrap: break-word;
        overflow-wrap: break-word;
    }
    th {
        background: #f1f5f9;
        font-weight: 900;
        color: #0f172a;
        font-size: 8.8px;
        border-bottom: 1.5px solid #94a3b8;
    }
    .row-even td { background: #ffffff; }
    .row-odd td { background: #f8fafc; }
    .machine-cell { background: #f8fafc !important; }
    .num-col { font-size: 9px; color: #334155; }
    .machine-title-line { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
    .code-badge {
        font-family: Tahoma, Arial, sans-serif;
        font-weight: 900;
        color: #1d4ed8;
        font-size: 8.8px;
        background: #dbeafe;
        padding: 1px 4px;
        border-radius: 3px;
        direction: ltr;
    }
    .machine-name { font-weight: 800; font-size: 9px; color: #0f172a; }
    .machine-meta { font-size: 8px; color: #64748b; margin-top: 2px; }
    .yarn-col { font-size: 9px; }
    .machine-subtotal td {
        background: #ecfdf5 !important;
        font-weight: 800;
        color: #065f46;
        font-size: 8.8px;
        border-top: 1px solid #6ee7b7;
    }
    .grand-total-row td {
        background: #e0e7ff !important;
        font-weight: 900;
        color: #1e1b4b;
        font-size: 9.2px;
        border-top: 2px solid #4338ca;
    }
    .inactive-row td { opacity: 0.55; background: #f1f5f9 !important; }
    .badge-off { color: #b91c1c; font-size: 8px; font-weight: 700; }
    .eff-manual { color: #d97706; font-weight: 900; margin-right: 2px; }
    .text-right { text-align: right; }
    .text-muted { color: #64748b; }
    .mono { font-family: Tahoma, Arial, sans-serif; direction: ltr; unicode-bidi: embed; }
    .nowrap { white-space: nowrap; }
    .text-rose { color: #be123c; font-weight: 800; }
    .text-emerald { color: #047857; }
    .text-indigo { color: #3730a3; }

    .items-summary { margin-top: 12px; }
    .sign-footer {
        margin-top: 16px;
        border-top: 1.5px solid #cbd5e1;
        padding-top: 10px;
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 16px;
        text-align: center;
        break-inside: avoid;
        page-break-inside: avoid;
    }
    .sign-box {
        border: 1px dashed #cbd5e1;
        border-radius: 6px;
        padding: 8px 10px 26px 10px;
        background: #fafafa;
        font-size: 9px;
        font-weight: 800;
        color: #334155;
    }
</style>
</head>
<body>
    <header class="exec-banner">
        <div>
            <div class="exec-brand">${escapeHtml(companyTitle)} &bull; سامانه هوشمند برنامه‌ریزی تولید</div>
            <h1 class="doc-title">${escapeHtml(scopeTitle)}</h1>
            <p class="doc-sub">
                دوره مبنا: <strong>${escapeHtml(dateRangeText)}</strong> &nbsp;|&nbsp;
                بازه پیش‌فرض کارخانه: <strong>${planDays.toLocaleString('fa-IR')} روز</strong> &nbsp;|&nbsp;
                فرمول ظرفیت: (نمره × ۶۰ × ۲۴ × پوزیشن × سرعت) ÷ ۹٬۰۰۰٬۰۰۰ × بازدهی خودکار
            </p>
        </div>
        <div class="exec-meta-box">
            <span class="scope-pill">${escapeHtml(scopeBadge)}</span>
            <div>تاریخ تهیه: <strong>${escapeHtml(nowShamsi)}</strong></div>
            <div>دستگاه فعال: <strong>${summaryMachines.toLocaleString('fa-IR')} دستگاه</strong> (${summaryActiveRuns.toLocaleString('fa-IR')} ردیف نخ)</div>
        </div>
    </header>

    <div class="kpi-grid">
        <div class="kpi-card emerald">
            <span class="kpi-label">ظرفیت ایده‌آل روزانه</span>
            <span class="kpi-val text-emerald">${Math.round(summaryDailyKg).toLocaleString('fa-IR')} کیلوگرم</span>
            <span class="kpi-sub">معادل ${(summaryDailyKg / 1000).toFixed(2)} تن در روز</span>
        </div>
        <div class="kpi-card indigo">
            <span class="kpi-label">ظرفیت ایده‌آل کل دوره</span>
            <span class="kpi-val text-indigo">${Math.round(summaryPeriodKg).toLocaleString('fa-IR')} کیلوگرم</span>
            <span class="kpi-sub">معادل ${(summaryPeriodKg / 1000).toFixed(2)} تن در بازه</span>
        </div>
        <div class="kpi-card">
            <span class="kpi-label">پوزیشن سالم / تخصیص‌یافته</span>
            <span class="kpi-val">${summaryHealthy.toLocaleString('fa-IR')} از ${summaryPositions.toLocaleString('fa-IR')}</span>
            <span class="kpi-sub">${summaryMachines.toLocaleString('fa-IR')} دستگاه و ${summaryActiveRuns.toLocaleString('fa-IR')} نوع نخ فعال</span>
        </div>
        <div class="kpi-card rose">
            <span class="kpi-label">جمع پوزیشن معیوب</span>
            <span class="kpi-val text-rose">${summaryDefective.toLocaleString('fa-IR')} پوزیشن</span>
            <span class="kpi-sub">${summaryPositions > 0 ? ((summaryDefective / summaryPositions) * 100).toFixed(2) : '0.00'}% توقف پوزیشن</span>
        </div>
        <div class="kpi-card amber">
            <span class="kpi-label">راندمان مهندسی (بازدهی)</span>
            <span class="kpi-val">${overallEff}%</span>
            <span class="kpi-sub">محاسبه خودکار از پوزیشن سالم</span>
        </div>
    </div>

    ${executiveLinesSummaryHtml}

    ${sectionsHtml}

    ${itemRollup.size > 0 ? `
        <section class="items-summary">
            <div class="section-heading">خلاصه برنامه تولید به تفکیک هر نخ / کالا</div>
            <table>
                <thead>
                    <tr>
                        <th style="width:4%">#</th>
                        <th style="width:26%">نام نخ / کالا</th>
                        <th style="width:20%">خطوط تولید</th>
                        <th style="width:10%">پوزیشن کل</th>
                        <th style="width:9%">معیوب</th>
                        <th style="width:9%">سالم</th>
                        <th style="width:11%">روزانه (kg)</th>
                        <th style="width:11%">کل دوره (kg)</th>
                    </tr>
                </thead>
                <tbody>
                    ${itemsSummaryRows}
                </tbody>
            </table>
        </section>
    ` : ''}

    <footer class="sign-footer">
        <div class="sign-box">تهیه و تنظیم: واحد برنامه‌ریزی تولید</div>
        <div class="sign-box">بررسی و تأیید فنی: مدیر تولید کارخانه</div>
        <div class="sign-box">تصویب نهایی: مدیریت محترم عامل</div>
    </footer>
</body>
</html>`;

        const safeSlug = fileSlug.replace(/[\\/:*?"<>|\s]+/g, '_');
        const filename = `Production_Plan_${safeSlug}_${(dateFrom || 'Active').replace(/[\\/]/g, '-')}.pdf`;
        const extraNote = botCustomNote.trim() ? `\n📝 یادداشت: ${botCustomNote.trim()}` : '';
        const caption =
            `📋 ${scopeTitle}\n` +
            `🗓 دوره گزارش: ${dateRangeText} (پیش‌فرض ${planDays.toLocaleString('fa-IR')} روز)\n` +
            `⚙️ ناوگان فعال: ${summaryMachines.toLocaleString('fa-IR')} دستگاه (${summaryActiveRuns.toLocaleString('fa-IR')} ردیف نخ)\n` +
            `🧩 پوزیشن سالم / کل: ${summaryHealthy.toLocaleString('fa-IR')} از ${summaryPositions.toLocaleString('fa-IR')} (معیوب: ${summaryDefective.toLocaleString('fa-IR')})\n` +
            `📈 بازدهی مؤثر: ${overallEff}%\n` +
            `🎯 ظرفیت ایده‌آل روزانه: ${Math.round(summaryDailyKg).toLocaleString('fa-IR')} kg (${(summaryDailyKg / 1000).toFixed(2)} تن)\n` +
            `🏭 ظرفیت ایده‌آل کل دوره: ${Math.round(summaryPeriodKg).toLocaleString('fa-IR')} kg (${(summaryPeriodKg / 1000).toFixed(2)} تن)` +
            extraNote;

        return { scope, scopeTitle, html, filename, caption };
    };

    const handleDownloadPlanPdf = async (
        overrideScope?: 'factory' | 'line' | 'machine',
        overrideMachineKey?: string
    ) => {
        setIsExportingPdf(true);
        const loadingToast = toast.loading('در حال تولید PDF مدیریتی...');
        try {
            const payload = buildPlanReportPayload(overrideScope, overrideMachineKey);
            // 1. Preferred: Server-side Puppeteer vector paginated PDF (prevents row cutting)
            try {
                const renderRes = await fetch(getEffectiveApiUrl('/api/render-html-to-pdf'), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        html: payload.html,
                        filename: payload.filename,
                        landscape: true,
                        orientation: 'landscape'
                    })
                });
                if (renderRes.ok) {
                    const renderData = await renderRes.json();
                    if (renderData?.url) {
                        const fileRes = await fetch(getEffectiveApiUrl(renderData.url));
                        if (fileRes.ok) {
                            const pdfBlob = await fileRes.blob();
                            toast.dismiss(loadingToast);
                            await saveBlobAndOpenFile(pdfBlob, payload.filename);
                            return;
                        }
                    }
                }
            } catch (serverRenderErr) {
                console.warn('Server PDF download fallback to client renderer:', serverRenderErr);
            }

            // 2. Fallback: Client-side export
            toast.dismiss(loadingToast);
            await exportReportHtmlSmart(payload.html, payload.filename, 'landscape', { downloadPdf: true });
        } catch (err: any) {
            toast.error('خطا در تولید فایل PDF: ' + (err?.message || 'نامشخص'), { id: loadingToast });
        } finally {
            setIsExportingPdf(false);
        }
    };

    const handlePrintPlanDirect = (
        overrideScope?: 'factory' | 'line' | 'machine',
        overrideMachineKey?: string
    ) => {
        const payload = buildPlanReportPayload(overrideScope, overrideMachineKey);
        printHtmlInPage(payload.html, 'landscape', payload.filename);
    };

    const handleSendPlanToBot = async (
        overrideScope?: 'factory' | 'line' | 'machine',
        overrideMachineKey?: string
    ) => {
        const activeCustomTargets =
            botTargetMode === 'custom'
                ? {
                      telegram: botPlatforms.includes('telegram') ? customTeleIds : [],
                      bale: botPlatforms.includes('bale') ? customBaleIds : [],
                      whatsapp: botPlatforms.includes('whatsapp') ? customWaIds : []
                  }
                : null;

        const customTotalSelected = activeCustomTargets
            ? activeCustomTargets.telegram.length + activeCustomTargets.bale.length + activeCustomTargets.whatsapp.length
            : 0;

        if (botTargetMode === 'custom' && customTotalSelected === 0) {
            toast.error('لطفاً حداقل یک کاربر یا گروه را برای ارسال انتخاب کنید.');
            return;
        }

        setIsSendingBot(true);
        const loadingToast = toast.loading(
            botTargetMode === 'custom'
                ? `در حال تولید PDF مدیریتی و ارسال به ${customTotalSelected} مخاطب / گروه...`
                : 'در حال تولید PDF مدیریتی و ارسال به گروه آمار تولید...'
        );
        try {
            const payload = buildPlanReportPayload(overrideScope, overrideMachineKey);
            const selectedPlats = botTargetMode === 'custom' ? botPlatforms : ['telegram', 'bale', 'whatsapp'];

            // 1. Send HTML directly so server renders clean paginated vector PDF via Puppeteer
            let res = await fetch(getEffectiveApiUrl('/api/sayan/production-plan/send-bot'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    scope: payload.scope,
                    title: payload.scopeTitle,
                    caption: payload.caption,
                    filename: payload.filename,
                    html: payload.html,
                    selectedPlatforms: selectedPlats,
                    customTargets: activeCustomTargets
                })
            });
            let data = await res.json();

            // 2. If server Puppeteer couldn't render PDF on this host, fallback to client-side base64 PDF
            if (!res.ok && res.status === 400 && String(data?.error || '').includes('محتوای PDF')) {
                const fallbackBlob = await generatePdfFromHtml(payload.html, payload.filename, { orientation: 'landscape' });
                if (fallbackBlob) {
                    const pdfBase64 = await blobToBase64(fallbackBlob);
                    res = await fetch(getEffectiveApiUrl('/api/sayan/production-plan/send-bot'), {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            scope: payload.scope,
                            title: payload.scopeTitle,
                            caption: payload.caption,
                            filename: payload.filename,
                            pdfBase64,
                            selectedPlatforms: selectedPlats,
                            customTargets: activeCustomTargets
                        })
                    });
                    data = await res.json();
                }
            }

            if (data.success) {
                toast.success(data.message || 'گزارش PDF مدیریتی با موفقیت ارسال شد ✓', { id: loadingToast, duration: 5000 });
            } else {
                toast.error(data.error || 'خطا در ارسال به ربات', { id: loadingToast, duration: 5000 });
            }
        } catch (err: any) {
            toast.error('خطا در ارسال پلن به ربات: ' + (err?.message || 'نامشخص'), { id: loadingToast });
        } finally {
            setIsSendingBot(false);
        }
    };

    const currentGroupStats = overallPlanStats.groupBreakdown[currentGroup?.groupName || ''];
    const currentGroupEffDays = resolveEffectivePlanDays(currentGroup?.daysCount, planDays);

    return (
        <div className={`space-y-4 ${className}`} dir="rtl">
            {/* Autocomplete suggestions from Sayan real product names */}
            {availableItems && availableItems.length > 0 && (
                <datalist id="sayan-yarn-items-list">
                    {availableItems.slice(0, 200).map((itemName, idx) => (
                        <option key={idx} value={itemName} />
                    ))}
                </datalist>
            )}

            {/* Top Concept & Formula Banner */}
            <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-blue-950 text-white rounded-2xl p-4 sm:p-5 border border-indigo-500/30 shadow-md">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                            <div className="p-2 bg-indigo-500/20 border border-indigo-400/40 rounded-xl text-indigo-300 shrink-0">
                                <Cpu size={22} className="animate-pulse" />
                            </div>
                            <div>
                                <h3 className="text-sm sm:text-lg font-black text-white flex flex-wrap items-center gap-2">
                                    پلن و ظرفیت‌سنجی مهندسی ماشین‌آلات تولید (Production Plan)
                                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 font-black">
                                        فرمول ۹٬۰۰۰٬۰۰۰
                                    </span>
                                </h3>
                                <p className="text-xs text-indigo-200/90 leading-relaxed font-medium">
                                    تعریف چند نخی روی هر دستگاه، ثبت پوزیشن معیوب با محاسبه خودکار بازدهی و تعیین بازه تولید در سطوح کارخانه، خط، دستگاه و کالا
                                </p>
                            </div>
                        </div>

                        <div className="mt-2.5 inline-flex flex-wrap items-center gap-1.5 bg-black/40 border border-white/10 px-3 py-1.5 rounded-xl text-[11px] font-mono text-amber-300">
                            <span className="text-slate-300 font-sans font-bold">فرمول هر نخ (kg/روز):</span>
                            <span>(نمره نخ × ۶۰ × ۲۴ × پوزیشن × سرعت) ÷ ۹٬۰۰۰٬۰۰۰</span>
                            <span className="text-emerald-400 text-[10px] mr-1">× بازدهی خودکار (سالم ÷ کل)</span>
                        </div>
                    </div>

                    {/* Global Plan Horizon Controls */}
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0 bg-white/5 p-2.5 rounded-xl border border-white/10">
                        <div className="flex items-center gap-1.5">
                            <Calendar size={15} className="text-indigo-300" />
                            <span className="text-xs font-bold text-slate-200">بازه پیش‌فرض کارخانه:</span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1 bg-black/40 p-1 rounded-lg border border-white/10">
                            <button
                                type="button"
                                onClick={() => { setPlanScope('daily'); setPlanDays(1); }}
                                className={`px-2.5 py-1 rounded text-xs font-bold transition-all cursor-pointer ${planScope === 'daily' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'}`}
                            >
                                روزانه (۱ روز)
                            </button>
                            <button
                                type="button"
                                onClick={() => { setPlanScope('monthly'); setPlanDays(30); }}
                                className={`px-2.5 py-1 rounded text-xs font-bold transition-all cursor-pointer ${planScope === 'monthly' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'}`}
                            >
                                ماهانه (۳۰ روز)
                            </button>
                            <button
                                type="button"
                                onClick={() => { setPlanScope('custom'); setPlanDays(calculatedDays || 7); }}
                                className={`px-2.5 py-1 rounded text-xs font-bold transition-all cursor-pointer ${planScope === 'custom' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'}`}
                            >
                                بازه فعال ({dateFrom || '---'} تا {dateTo || '---'})
                            </button>
                        </div>

                        <div className="flex items-center gap-1.5 mr-1">
                            <span className="text-xs text-slate-300 font-bold">روز:</span>
                            <input
                                type="number"
                                min="1"
                                max="365"
                                value={planDays}
                                onChange={(e) => setPlanDays(Math.max(1, parseInt(e.target.value, 10) || 1))}
                                className="w-14 bg-black/50 border border-white/20 rounded px-1.5 py-1 text-center font-mono text-xs font-bold text-amber-300 outline-none focus:ring-1 focus:ring-indigo-400"
                            />
                        </div>
                    </div>
                </div>

                {/* Overall Capacity Summary Cards */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 mt-4 pt-3 border-t border-white/10">
                    <div className="bg-white/10 rounded-xl p-2.5 border border-white/10">
                        <span className="text-[11px] text-slate-300 block font-medium">دستگاه‌های فعال</span>
                        <div className="flex items-baseline gap-1 mt-1">
                            <span className="text-base sm:text-lg font-black font-mono text-white">
                                {overallPlanStats.activeMachinesCount}
                            </span>
                            <span className="text-[10px] text-slate-400">از {overallPlanStats.totalMachinesCount} دستگاه</span>
                        </div>
                    </div>

                    <div className="bg-white/10 rounded-xl p-2.5 border border-white/10">
                        <span className="text-[11px] text-slate-300 block font-medium">پوزیشن سالم / معیوب</span>
                        <div className="flex items-baseline gap-1.5 mt-1">
                            <span className="text-sm sm:text-base font-black font-mono text-sky-300">
                                {Math.max(0, overallPlanStats.totalPositions - overallPlanStats.totalDefectivePositions).toLocaleString('fa-IR')}
                            </span>
                            <span className="text-[10px] text-slate-400">از {overallPlanStats.totalPositions.toLocaleString('fa-IR')}</span>
                            {overallPlanStats.totalDefectivePositions > 0 && (
                                <span className="text-[10px] font-bold text-rose-300">
                                    ({overallPlanStats.totalDefectivePositions.toLocaleString('fa-IR')} معیوب)
                                </span>
                            )}
                        </div>
                        <span className="text-[10px] text-emerald-300 font-mono font-bold block mt-0.5">
                            بازدهی کل: {overallPlanStats.factoryAvgEff.toFixed(1)}%
                        </span>
                    </div>

                    <div className="bg-white/10 rounded-xl p-2.5 border border-white/10">
                        <span className="text-[11px] text-slate-300 block font-medium">تولید ایده‌آل روزانه کل کارخانه</span>
                        <div className="flex items-baseline gap-1 mt-1">
                            <span className="text-base sm:text-lg font-black font-mono text-emerald-400">
                                {Math.round(overallPlanStats.totalDailyKg).toLocaleString('fa-IR')}
                            </span>
                            <span className="text-[10px] text-slate-300">kg / روز</span>
                        </div>
                    </div>

                    <div className="bg-white/10 rounded-xl p-2.5 border border-white/10">
                        <span className="text-[11px] text-slate-300 block font-medium">تولید ایده‌آل دوره کل کارخانه</span>
                        <div className="flex items-baseline gap-1 mt-1">
                            <span className="text-base sm:text-lg font-black font-mono text-amber-300">
                                {Math.round(overallPlanStats.totalPeriodKg).toLocaleString('fa-IR')}
                            </span>
                            <span className="text-[10px] text-slate-300">کیلوگرم</span>
                        </div>
                    </div>

                    <div className="col-span-2 sm:col-span-1 bg-gradient-to-r from-emerald-950/80 to-teal-950/80 rounded-xl p-2.5 border border-emerald-500/30 flex items-center justify-between">
                        <div>
                            <span className="text-[11px] text-emerald-300 block font-medium">خط جاری: {currentGroup?.groupName}</span>
                            <span className="text-sm sm:text-base font-black font-mono text-white mt-0.5 block">
                                {Math.round(currentGroupStats?.periodKg || 0).toLocaleString('fa-IR')} kg
                            </span>
                        </div>
                        <CheckCircle2 size={22} className="text-emerald-400 shrink-0" />
                    </div>
                </div>
            </div>

            {/* Line Groups & Save Controls */}
            <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-800 p-3 sm:p-4 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-zinc-800 pb-3">
                    <div className="flex items-center gap-2 overflow-x-auto py-1 max-w-full custom-scrollbar">
                        <span className="text-xs font-black text-slate-700 dark:text-slate-300 shrink-0 ml-1">
                            انتخاب خط / گروه کالایی:
                        </span>
                        {lineGroups.map((grp, idx) => {
                            const isSelected = idx === selectedGroupIndex;
                            return (
                                <button
                                    key={idx}
                                    type="button"
                                    onClick={() => setSelectedGroupIndex(idx)}
                                    className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 border ${
                                        isSelected
                                            ? 'bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-500/20'
                                            : 'bg-slate-50 dark:bg-zinc-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-700'
                                    }`}
                                >
                                    <span>{grp.groupName}</span>
                                    <span className={`text-[10px] font-mono px-1.5 py-0.2 rounded-full font-bold ${
                                        isSelected ? 'bg-white/20 text-white' : 'bg-slate-200 dark:bg-zinc-700 text-slate-600 dark:text-slate-400'
                                    }`}>
                                        {grp.machines?.length || 0} دستگاه
                                    </span>
                                </button>
                            );
                        })}

                        <button
                            type="button"
                            onClick={() => setShowAddGroupModal(true)}
                            className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 hover:bg-amber-100 transition-all cursor-pointer whitespace-nowrap shrink-0"
                            title="تعریف خط یا گروه کالایی جدید"
                        >
                            <Plus size={14} />
                            <span>خط جدید</span>
                        </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                            type="button"
                            onClick={() => handleSavePlan(false)}
                            disabled={isSaving}
                            className="bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white font-extrabold text-xs px-4 py-2 rounded-xl flex items-center gap-1.5 shadow-md shadow-emerald-600/20 transition-all cursor-pointer disabled:opacity-50"
                            title="ذخیره این پلن برای دوره زمانی مشخص شده و جایگذاری در ستون تولید ایده‌آل جدول آمار تولید"
                        >
                            <Save size={15} />
                            <span>{isSaving ? 'در حال ثبت...' : 'ذخیره و اعمال در جدول آمار تولید'}</span>
                        </button>

                        <button
                            type="button"
                            onClick={() => handleSavePlan(true)}
                            disabled={isSaving}
                            className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs px-3 py-2 rounded-xl flex items-center gap-1 shadow-sm transition-all cursor-pointer disabled:opacity-50"
                            title="ذخیره این پلن به عنوان مقادیر استاندارد و پیش‌فرض سیستم"
                        >
                            <span>ذخیره به عنوان پیش‌فرض</span>
                        </button>
                    </div>
                </div>

                {/* Selected Line Group Header & Line-Level Horizon */}
                {currentGroup && (
                    <div className="space-y-3">
                        <div className="flex flex-col lg:flex-row lg:items-center justify-between bg-slate-50 dark:bg-zinc-800/60 p-3 rounded-xl border border-slate-200 dark:border-zinc-700 gap-3">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="w-2.5 h-2.5 rounded-full bg-blue-500 animate-ping shrink-0" />
                                <h4 className="text-sm font-black text-slate-800 dark:text-slate-100">
                                    دستگاه‌های خط: <span className="text-blue-600 dark:text-blue-400 font-black">{currentGroup.groupName}</span>
                                </h4>
                                <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                                    ({currentGroup.machines?.length || 0} دستگاه | بازدهی خط: {currentGroupStats?.avgEfficiencyPct?.toFixed(1) || '100.0'}%)
                                </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                                {/* Line-Level Production Horizon */}
                                <div className="flex items-center gap-1.5 bg-white dark:bg-zinc-900 px-2.5 py-1 rounded-lg border border-indigo-200 dark:border-indigo-800">
                                    <Calendar size={13} className="text-indigo-600 dark:text-indigo-400" />
                                    <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300">بازه تولید این خط (روز):</span>
                                    <input
                                        type="number"
                                        min="1"
                                        max="365"
                                        value={currentGroup.daysCount ?? ''}
                                        onChange={(e) => handleUpdateGroupDays(selectedGroupIndex, e.target.value)}
                                        placeholder={`${planDays}`}
                                        title="در صورت خالی بودن، از بازه پیش‌فرض کارخانه ارث‌بری می‌شود"
                                        className="w-16 text-center bg-slate-50 dark:bg-zinc-800 border border-slate-300 dark:border-zinc-600 rounded px-1.5 py-0.5 font-mono text-xs font-black text-indigo-700 dark:text-indigo-300 outline-none focus:ring-1 focus:ring-indigo-500"
                                    />
                                </div>

                                <div className="text-xs font-bold text-slate-700 dark:text-slate-300 bg-white dark:bg-zinc-900 px-3 py-1 rounded-lg border border-slate-200 dark:border-zinc-700">
                                    ایده‌آل خط ({currentGroupEffDays} روز):{' '}
                                    <strong className="text-emerald-600 dark:text-emerald-400 font-mono font-black text-sm">
                                        {Math.round(currentGroupStats?.periodKg || 0).toLocaleString('fa-IR')} kg
                                    </strong>
                                </div>

                                <button
                                    type="button"
                                    onClick={() => handleAddMachine(selectedGroupIndex)}
                                    className="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs px-3 py-1.5 rounded-lg flex items-center gap-1 transition-all cursor-pointer shadow-xs"
                                >
                                    <Plus size={14} />
                                    <span>افزودن دستگاه</span>
                                </button>

                                {lineGroups.length > 1 && (
                                    <button
                                        type="button"
                                        onClick={() => handleDeleteGroup(selectedGroupIndex)}
                                        className="text-rose-500 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 p-1.5 rounded-lg transition-all cursor-pointer"
                                        title="حذف کل این خط تولید"
                                    >
                                        <Trash2 size={15} />
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Machines List with Multi-Yarn Rows per Machine */}
                        {(!currentGroup.machines || currentGroup.machines.length === 0) ? (
                            <div className="border border-dashed border-slate-300 dark:border-zinc-700 rounded-xl py-10 text-center text-slate-400 text-xs">
                                هیچ دستگاهی برای این خط ثبت نشده است. روی دکمه «افزودن دستگاه» کلیک کنید.
                            </div>
                        ) : (
                            <div className="space-y-3">
                                {currentGroup.machines.map((rawM, mIdx) => {
                                    const m = normalizeProductionMachine(rawM);
                                    const runs = m.yarnRuns || [];
                                    const machineEffDays = resolveEffectivePlanDays(m.daysCount, currentGroup.daysCount, planDays);
                                    const machineDailyKg = calculateMachineDailyCapacity(m);
                                    const machinePeriodKg = calculateMachinePeriodCapacity(m, planDays, currentGroup.daysCount);

                                    const activeRuns = runs.filter(r => r.active !== false);
                                    const allocatedPos = activeRuns.reduce((s, r) => s + (Number(r.positionsCount) || 0), 0);
                                    const totalDef = activeRuns.reduce((s, r) => s + Math.min(Number(r.positionsCount) || 0, Number(r.defectivePositions) || 0), 0);
                                    const healthyPos = Math.max(0, allocatedPos - totalDef);
                                    const machineEffPct = allocatedPos > 0 ? ((healthyPos / allocatedPos) * 100) : 0;
                                    const totalPhysicalPos = Math.max(0, Number(m.positionsCount) || 0);
                                    const isOverAllocated = totalPhysicalPos > 0 && allocatedPos > totalPhysicalPos;
                                    const isUnderAllocated = totalPhysicalPos > 0 && allocatedPos < totalPhysicalPos;

                                    return (
                                        <div
                                            key={m.id || mIdx}
                                            className={`border rounded-xl overflow-hidden shadow-xs transition-all ${
                                                m.active === false
                                                    ? 'opacity-60 border-slate-300 dark:border-zinc-700 bg-slate-100/70 dark:bg-zinc-900/40'
                                                    : 'border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900'
                                            }`}
                                        >
                                            {/* Machine Header Bar */}
                                            <div className="bg-slate-100/90 dark:bg-zinc-800/90 px-3 py-2.5 border-b border-slate-200 dark:border-zinc-700 flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="w-6 h-6 rounded-lg bg-blue-600 text-white text-xs font-mono font-black flex items-center justify-center shrink-0">
                                                        {mIdx + 1}
                                                    </span>

                                                    <input
                                                        type="text"
                                                        value={m.code || ''}
                                                        onChange={(e) => handleUpdateMachine(selectedGroupIndex, m.id, 'code', e.target.value)}
                                                        className="w-24 text-center bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-600 rounded-lg px-2 py-1 font-mono font-bold text-xs text-blue-900 dark:text-blue-300 focus:ring-1 focus:ring-blue-500 outline-none"
                                                        placeholder="کد دستگاه"
                                                        title="کد یا شماره دستگاه"
                                                    />

                                                    <input
                                                        type="text"
                                                        value={m.name || ''}
                                                        onChange={(e) => handleUpdateMachine(selectedGroupIndex, m.id, 'name', e.target.value)}
                                                        className="min-w-[170px] flex-1 sm:flex-none text-right bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-600 rounded-lg px-2.5 py-1 font-bold text-xs text-slate-800 dark:text-slate-100 focus:ring-1 focus:ring-blue-500 outline-none"
                                                        placeholder="نام یا مدل دستگاه..."
                                                    />

                                                    <div className="flex items-center gap-1 bg-white dark:bg-zinc-900 border border-blue-200 dark:border-blue-800 rounded-lg px-2 py-0.5">
                                                        <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300">کل پوزیشن:</span>
                                                        <input
                                                            type="number"
                                                            min="1"
                                                            value={m.positionsCount ?? ''}
                                                            onChange={(e) => handleUpdateMachine(selectedGroupIndex, m.id, 'positionsCount', Math.max(0, parseInt(e.target.value, 10) || 0))}
                                                            className="w-14 text-center font-mono font-black text-xs text-blue-900 dark:text-blue-300 bg-transparent outline-none"
                                                            title="ظرفیت کل پوزیشن فیزیکی دستگاه"
                                                        />
                                                    </div>

                                                    <div className="flex items-center gap-1 bg-white dark:bg-zinc-900 border border-indigo-200 dark:border-indigo-800 rounded-lg px-2 py-0.5">
                                                        <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300">بازه دستگاه (روز):</span>
                                                        <input
                                                            type="number"
                                                            min="1"
                                                            max="365"
                                                            value={m.daysCount ?? ''}
                                                            onChange={(e) => {
                                                                const raw = e.target.value.trim();
                                                                handleUpdateMachine(
                                                                    selectedGroupIndex,
                                                                    m.id,
                                                                    'daysCount',
                                                                    raw === '' ? undefined : Math.max(1, Math.min(365, parseInt(raw, 10) || 1))
                                                                );
                                                            }}
                                                            placeholder={`${currentGroupEffDays}`}
                                                            title={`در صورت خالی بودن، از بازه خط (${currentGroupEffDays} روز) ارث‌بری می‌شود`}
                                                            className="w-12 text-center font-mono font-black text-xs text-indigo-700 dark:text-indigo-300 bg-transparent outline-none"
                                                        />
                                                    </div>
                                                </div>

                                                <div className="flex flex-wrap items-center justify-between xl:justify-end gap-2">
                                                    {/* Allocation & Auto-Efficiency Pill */}
                                                    <div className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border flex items-center gap-1.5 ${
                                                        isOverAllocated
                                                            ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 text-rose-800 dark:text-rose-300'
                                                            : isUnderAllocated
                                                                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 text-amber-800 dark:text-amber-300'
                                                                : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 text-emerald-800 dark:text-emerald-300'
                                                    }`}>
                                                        <span>
                                                            تخصیص: <strong className="font-mono">{allocatedPos}</strong> از <strong className="font-mono">{totalPhysicalPos}</strong>
                                                        </span>
                                                        <span className="opacity-50">|</span>
                                                        <span>
                                                            سالم: <strong className="font-mono">{healthyPos}</strong>
                                                            {totalDef > 0 && <span className="text-rose-600 dark:text-rose-400 mr-1">({totalDef} معیوب)</span>}
                                                        </span>
                                                        <span className="opacity-50">|</span>
                                                        <span className="font-mono font-black">{machineEffPct.toFixed(1)}%</span>
                                                    </div>

                                                    {/* Machine Ideal Badges */}
                                                    <div className="flex items-center gap-1.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-lg px-2.5 py-1 text-[11px]">
                                                        <span className="text-slate-600 dark:text-slate-300">روزانه:</span>
                                                        <strong className="font-mono font-black text-emerald-700 dark:text-emerald-300">
                                                            {Math.round(machineDailyKg).toLocaleString('fa-IR')} kg
                                                        </strong>
                                                        <span className="text-slate-400">|</span>
                                                        <span className="text-slate-600 dark:text-slate-300">دوره:</span>
                                                        <strong className="font-mono font-black text-indigo-700 dark:text-indigo-300">
                                                            {Math.round(machinePeriodKg).toLocaleString('fa-IR')} kg
                                                        </strong>
                                                    </div>

                                                    {/* Machine Quick Controls */}
                                                    <div className="flex items-center gap-1.5">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleAddYarnRun(selectedGroupIndex, m.id)}
                                                            className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] px-2.5 py-1 rounded-lg flex items-center gap-1 transition-all cursor-pointer shadow-xs"
                                                            title="افزودن نوع نخ جدید به همین دستگاه برای تولید همزمان چند نخ"
                                                        >
                                                            <Plus size={13} />
                                                            <span>افزودن نخ</span>
                                                        </button>

                                                        <button
                                                            type="button"
                                                            onClick={() => handleDownloadPlanPdf('machine', `${selectedGroupIndex}::${m.id}`)}
                                                            disabled={isExportingPdf}
                                                            className="bg-white dark:bg-zinc-900 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-zinc-600 p-1.5 rounded-lg transition-all cursor-pointer"
                                                            title="خروجی PDF تک‌دستگاه"
                                                        >
                                                            <FileText size={14} />
                                                        </button>

                                                        <button
                                                            type="button"
                                                            onClick={() => handleSendPlanToBot('machine', `${selectedGroupIndex}::${m.id}`)}
                                                            disabled={isSendingBot}
                                                            className="bg-sky-600 hover:bg-sky-700 text-white p-1.5 rounded-lg transition-all cursor-pointer disabled:opacity-50"
                                                            title="ارسال PDF همین دستگاه به گروه آمار تولید در بات"
                                                        >
                                                            <Send size={14} />
                                                        </button>

                                                        <button
                                                            type="button"
                                                            onClick={() => handleUpdateMachine(selectedGroupIndex, m.id, 'active', m.active === false)}
                                                            className={`px-2 py-1 rounded-lg text-[10px] font-bold cursor-pointer transition-all ${
                                                                m.active !== false
                                                                    ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-300'
                                                                    : 'bg-slate-200 dark:bg-zinc-700 text-slate-600 dark:text-slate-400 border border-slate-300'
                                                            }`}
                                                        >
                                                            {m.active !== false ? 'فعال' : 'خاموش'}
                                                        </button>

                                                        <button
                                                            type="button"
                                                            onClick={() => handleDeleteMachine(selectedGroupIndex, m.id)}
                                                            className="text-rose-500 hover:text-rose-700 p-1.5 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-all cursor-pointer"
                                                            title="حذف این دستگاه"
                                                        >
                                                            <Trash2 size={14} />
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Multi-Yarn Runs Table */}
                                            <div className="overflow-x-auto">
                                                <table className="w-full text-center text-xs border-collapse">
                                                    <thead>
                                                        <tr className="bg-slate-50 dark:bg-zinc-800/40 text-slate-700 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-zinc-700 text-[11px]">
                                                            <th className="p-2 border-r border-slate-200 dark:border-zinc-700 w-10">نخ</th>
                                                            <th className="p-2 border-r border-slate-200 dark:border-zinc-700 text-right min-w-[175px]">نام نخ / کالا</th>
                                                            <th className="p-2 border-r border-slate-200 dark:border-zinc-700 w-24 bg-amber-50/60 dark:bg-amber-950/20">نمره (Denier)</th>
                                                            <th className="p-2 border-r border-slate-200 dark:border-zinc-700 w-24 bg-blue-50/60 dark:bg-blue-950/20">پوزیشن تخصیصی</th>
                                                            <th className="p-2 border-r border-slate-200 dark:border-zinc-700 w-24 bg-rose-50/70 dark:bg-rose-950/20 text-rose-900 dark:text-rose-300">پوزیشن معیوب</th>
                                                            <th className="p-2 border-r border-slate-200 dark:border-zinc-700 w-28">بازدهی خودکار (%)</th>
                                                            <th className="p-2 border-r border-slate-200 dark:border-zinc-700 w-24 bg-indigo-50/60 dark:bg-indigo-950/20">سرعت (m/min)</th>
                                                            <th className="p-2 border-r border-slate-200 dark:border-zinc-700 w-24">بازه کالا (روز)</th>
                                                            <th className="p-2 border-r border-slate-200 dark:border-zinc-700 w-28 bg-emerald-50/70 dark:bg-emerald-950/30">ایده‌آل روزانه (kg)</th>
                                                            <th className="p-2 border-r border-slate-200 dark:border-zinc-700 w-32 bg-emerald-100/60 dark:bg-emerald-950/50">ایده‌آل دوره</th>
                                                            <th className="p-2 w-24">وضعیت / حذف</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody className="divide-y divide-slate-200 dark:divide-zinc-700">
                                                        {runs.map((run, rIdx) => {
                                                            const runEffDays = resolveEffectivePlanDays(run.daysCount, m.daysCount, currentGroup.daysCount, planDays);
                                                            const effPct = calculateYarnRunEfficiencyPct(run);
                                                            const runDailyKg = calculateYarnRunDailyCapacity(run);
                                                            const runPeriodKg = runDailyKg * runEffDays;
                                                            const healthyCount = Math.max(0, (Number(run.positionsCount) || 0) - Math.min(Number(run.positionsCount) || 0, Number(run.defectivePositions) || 0));

                                                            return (
                                                                <tr
                                                                    key={run.id || rIdx}
                                                                    className={run.active === false ? 'opacity-50 bg-slate-100 dark:bg-zinc-800/40' : 'hover:bg-slate-50/80 dark:hover:bg-zinc-800/30'}
                                                                >
                                                                    <td className="p-1.5 border-r border-slate-200 dark:border-zinc-700 font-mono text-[11px] font-bold text-slate-500">
                                                                        #{rIdx + 1}
                                                                    </td>

                                                                    <td className="p-1.5 border-r border-slate-200 dark:border-zinc-700 text-right">
                                                                        <input
                                                                            type="text"
                                                                            list={availableItems.length > 0 ? 'sayan-yarn-items-list' : undefined}
                                                                            value={run.yarnName || ''}
                                                                            onChange={(e) => handleUpdateYarnRun(selectedGroupIndex, m.id, run.id, 'yarnName', e.target.value)}
                                                                            className="w-full text-right bg-white dark:bg-zinc-800 border border-slate-300 dark:border-zinc-600 rounded px-2 py-1 font-bold text-xs text-slate-800 dark:text-slate-100 focus:ring-1 focus:ring-blue-500 outline-none"
                                                                            placeholder="نام نخ یا کالا..."
                                                                        />
                                                                    </td>

                                                                    <td className="p-1.5 border-r border-slate-200 dark:border-zinc-700 bg-amber-50/20 dark:bg-amber-950/10">
                                                                        <input
                                                                            type="number"
                                                                            min="1"
                                                                            value={run.yarnCount ?? ''}
                                                                            onChange={(e) => handleUpdateYarnRun(selectedGroupIndex, m.id, run.id, 'yarnCount', parseFloat(e.target.value) || 0)}
                                                                            className="w-full text-center bg-white dark:bg-zinc-800 border border-amber-300 dark:border-amber-700 rounded px-1.5 py-1 font-mono font-black text-xs text-amber-950 dark:text-amber-300 outline-none focus:ring-1 focus:ring-amber-500"
                                                                        />
                                                                    </td>

                                                                    <td className="p-1.5 border-r border-slate-200 dark:border-zinc-700 bg-blue-50/20 dark:bg-blue-950/10">
                                                                        <input
                                                                            type="number"
                                                                            min="0"
                                                                            value={run.positionsCount ?? ''}
                                                                            onChange={(e) => handleUpdateYarnRun(selectedGroupIndex, m.id, run.id, 'positionsCount', Math.max(0, parseInt(e.target.value, 10) || 0))}
                                                                            className="w-full text-center bg-white dark:bg-zinc-800 border border-blue-300 dark:border-blue-700 rounded px-1.5 py-1 font-mono font-black text-xs text-blue-950 dark:text-blue-300 outline-none focus:ring-1 focus:ring-blue-500"
                                                                        />
                                                                    </td>

                                                                    <td className="p-1.5 border-r border-slate-200 dark:border-zinc-700 bg-rose-50/30 dark:bg-rose-950/10">
                                                                        <input
                                                                            type="number"
                                                                            min="0"
                                                                            max={run.positionsCount || 0}
                                                                            value={run.defectivePositions ?? 0}
                                                                            onChange={(e) => handleUpdateYarnRun(selectedGroupIndex, m.id, run.id, 'defectivePositions', Math.max(0, parseInt(e.target.value, 10) || 0))}
                                                                            className="w-full text-center bg-white dark:bg-zinc-800 border border-rose-300 dark:border-rose-700 rounded px-1.5 py-1 font-mono font-black text-xs text-rose-800 dark:text-rose-300 outline-none focus:ring-1 focus:ring-rose-500"
                                                                            title="تعداد پوزیشن خراب / از کار افتاده در این ردیف نخ"
                                                                        />
                                                                    </td>

                                                                    <td className="p-1.5 border-r border-slate-200 dark:border-zinc-700">
                                                                        <div className="flex items-center justify-center gap-1">
                                                                            <input
                                                                                type="number"
                                                                                step="0.1"
                                                                                min="0"
                                                                                max="100"
                                                                                value={effPct}
                                                                                readOnly={!run.manualEfficiency}
                                                                                onChange={(e) => handleUpdateYarnRun(selectedGroupIndex, m.id, run.id, 'efficiencyPct', e.target.value)}
                                                                                className={`w-16 text-center rounded px-1 py-1 font-mono text-xs font-black outline-none border ${
                                                                                    run.manualEfficiency
                                                                                        ? 'bg-white dark:bg-zinc-800 border-amber-400 text-amber-800 dark:text-amber-300'
                                                                                        : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300'
                                                                                }`}
                                                                                title={run.manualEfficiency ? 'بازدهی دستی فعال است' : `محاسبه خودکار: ${healthyCount} سالم ÷ ${run.positionsCount || 0} کل`}
                                                                            />
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => handleUpdateYarnRun(selectedGroupIndex, m.id, run.id, 'manualEfficiency', !run.manualEfficiency)}
                                                                                className="p-1 rounded border border-slate-200 dark:border-zinc-700 text-slate-500 hover:text-indigo-600 cursor-pointer"
                                                                                title={run.manualEfficiency ? 'بازگشت به محاسبه خودکار از پوزیشن معیوب' : 'باز کردن قفل برای تغییر دستی بازدهی'}
                                                                            >
                                                                                {run.manualEfficiency ? <Unlock size={12} /> : <Lock size={12} />}
                                                                            </button>
                                                                        </div>
                                                                        <span className="text-[9px] text-slate-500 block mt-0.5">
                                                                            {run.manualEfficiency ? 'دستی' : `خودکار (${healthyCount} سالم)`}
                                                                        </span>
                                                                    </td>

                                                                    <td className="p-1.5 border-r border-slate-200 dark:border-zinc-700 bg-indigo-50/20 dark:bg-indigo-950/10">
                                                                        <input
                                                                            type="number"
                                                                            step="10"
                                                                            min="1"
                                                                            value={run.speedMpm ?? ''}
                                                                            onChange={(e) => handleUpdateYarnRun(selectedGroupIndex, m.id, run.id, 'speedMpm', parseFloat(e.target.value) || 0)}
                                                                            className="w-full text-center bg-white dark:bg-zinc-800 border border-indigo-300 dark:border-indigo-700 rounded px-1.5 py-1 font-mono font-black text-xs text-indigo-950 dark:text-indigo-300 outline-none focus:ring-1 focus:ring-indigo-500"
                                                                        />
                                                                    </td>

                                                                    <td className="p-1.5 border-r border-slate-200 dark:border-zinc-700">
                                                                        <input
                                                                            type="number"
                                                                            min="1"
                                                                            max="365"
                                                                            value={run.daysCount ?? ''}
                                                                            onChange={(e) => {
                                                                                const raw = e.target.value.trim();
                                                                                handleUpdateYarnRun(
                                                                                    selectedGroupIndex,
                                                                                    m.id,
                                                                                    run.id,
                                                                                    'daysCount',
                                                                                    raw === '' ? undefined : Math.max(1, Math.min(365, parseInt(raw, 10) || 1))
                                                                                );
                                                                            }}
                                                                            placeholder={`${machineEffDays}`}
                                                                            title={`در صورت خالی بودن، از بازه دستگاه (${machineEffDays} روز) ارث‌بری می‌شود`}
                                                                            className="w-full text-center bg-white dark:bg-zinc-800 border border-slate-300 dark:border-zinc-600 rounded px-1.5 py-1 font-mono font-bold text-xs text-slate-800 dark:text-slate-200 outline-none focus:ring-1 focus:ring-indigo-500"
                                                                        />
                                                                        <span className="text-[9px] text-slate-400 block mt-0.5">مبنا: {runEffDays} روز</span>
                                                                    </td>

                                                                    <td className="p-1.5 border-r border-slate-200 dark:border-zinc-700 font-mono font-black text-xs bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300">
                                                                        {runDailyKg > 0 ? Math.round(runDailyKg).toLocaleString('fa-IR') : '۰'}
                                                                    </td>

                                                                    <td className="p-1.5 border-r border-slate-200 dark:border-zinc-700 font-mono font-black text-xs bg-emerald-100/40 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-200">
                                                                        {runPeriodKg > 0 ? Math.round(runPeriodKg).toLocaleString('fa-IR') : '۰'}
                                                                        <span className="block text-[9px] font-normal text-slate-500">({runEffDays} روز)</span>
                                                                    </td>

                                                                    <td className="p-1.5">
                                                                        <div className="flex items-center justify-center gap-1">
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => handleUpdateYarnRun(selectedGroupIndex, m.id, run.id, 'active', run.active === false)}
                                                                                className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                                                                                    run.active !== false
                                                                                        ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-300'
                                                                                        : 'bg-slate-200 dark:bg-zinc-700 text-slate-600 dark:text-slate-400'
                                                                                }`}
                                                                            >
                                                                                {run.active !== false ? 'فعال' : 'توقف'}
                                                                            </button>
                                                                            {runs.length > 1 && (
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() => handleDeleteYarnRun(selectedGroupIndex, m.id, run.id)}
                                                                                    className="text-rose-500 hover:text-rose-700 p-1 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded cursor-pointer"
                                                                                    title="حذف این ردیف نخ"
                                                                                >
                                                                                    <Trash2 size={13} />
                                                                                </button>
                                                                            )}
                                                                        </div>
                                                                    </td>
                                                                </tr>
                                                            );
                                                        })}
                                                    </tbody>
                                                </table>
                                            </div>

                                            {/* Machine Position Warning Banner if over-allocated */}
                                            {isOverAllocated && (
                                                <div className="bg-rose-50 dark:bg-rose-950/40 border-t border-rose-200 dark:border-rose-800 px-3 py-1.5 text-[11px] font-bold text-rose-800 dark:text-rose-300 flex items-center gap-1.5">
                                                    <AlertTriangle size={14} className="shrink-0" />
                                                    <span>
                                                        توجه: مجموع پوزیشن‌های تخصیص‌یافته به نخ‌ها ({allocatedPos}) از ظرفیت کل فیزیکی این دستگاه ({totalPhysicalPos}) بیشتر است.
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {/* Current Line Total Bar */}
                        <div className="bg-slate-100 dark:bg-zinc-800/90 border border-slate-300 dark:border-zinc-700 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="text-xs font-black text-slate-800 dark:text-slate-200 flex items-center gap-2">
                                <Layers size={16} className="text-blue-600" />
                                <span>جمع کل ظرفیت ایده‌آل خط {currentGroup.groupName}:</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-4 text-xs">
                                <span>
                                    روزانه:{' '}
                                    <strong className="font-mono font-black text-emerald-700 dark:text-emerald-300 text-sm">
                                        {Math.round(currentGroupStats?.dailyKg || 0).toLocaleString('fa-IR')} kg
                                    </strong>
                                </span>
                                <span>
                                    کل دوره ({currentGroupEffDays} روز):{' '}
                                    <strong className="font-mono font-black text-indigo-700 dark:text-indigo-300 text-sm">
                                        {Math.round(currentGroupStats?.periodKg || 0).toLocaleString('fa-IR')} kg
                                    </strong>
                                </span>
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {/* Product Summary & Comprehensive PDF + Bot Delivery Panel */}
            <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-indigo-200 dark:border-indigo-900/60 p-4 shadow-sm space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="space-y-1">
                        <h4 className="text-sm font-black text-slate-900 dark:text-slate-100 flex items-center gap-2">
                            <PackageCheck size={18} className="text-indigo-600" />
                            گزارش جامع PDF پلن و ارسال مستقیم به گروه آمار تولید (بات تلگرام و بله)
                        </h4>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                            خروجی تک‌دستگاه، تک‌خط یا برنامه جامع کل کارخانه (همراه با تفکیک نخ‌ها، پوزیشن معیوب، بازدهی خودکار و بازه‌های تولید)
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1 bg-slate-100 dark:bg-zinc-800 p-1 rounded-xl border border-slate-200 dark:border-zinc-700">
                            <button
                                type="button"
                                onClick={() => setReportScope('factory')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                    reportScope === 'factory' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-700 dark:text-slate-300 hover:bg-white/60'
                                }`}
                            >
                                کل کارخانه (همه خطوط)
                            </button>
                            <button
                                type="button"
                                onClick={() => setReportScope('line')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                    reportScope === 'line' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-700 dark:text-slate-300 hover:bg-white/60'
                                }`}
                            >
                                خط جاری ({currentGroup?.groupName})
                            </button>
                            <button
                                type="button"
                                onClick={() => setReportScope('machine')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                    reportScope === 'machine' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-700 dark:text-slate-300 hover:bg-white/60'
                                }`}
                            >
                                تک‌به‌تک دستگاه
                            </button>
                        </div>

                        {reportScope === 'machine' && (
                            <select
                                value={reportMachineKey}
                                onChange={(e) => setReportMachineKey(e.target.value)}
                                className="bg-slate-50 dark:bg-zinc-800 border border-slate-300 dark:border-zinc-600 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-indigo-500"
                            >
                                {allMachinesIndex.map(item => (
                                    <option key={item.key} value={item.key}>
                                        {item.groupName} — {item.machine.code} ({item.machine.name})
                                    </option>
                                ))}
                            </select>
                        )}

                        <button
                            type="button"
                            onClick={() => handleDownloadPlanPdf()}
                            disabled={isExportingPdf}
                            className="bg-slate-800 hover:bg-slate-900 dark:bg-zinc-700 dark:hover:bg-zinc-600 text-white font-bold text-xs px-3.5 py-2 rounded-xl flex items-center gap-1.5 shadow-sm transition-all cursor-pointer disabled:opacity-50"
                        >
                            <Download size={15} />
                            <span>{isExportingPdf ? 'در حال آماده‌سازی...' : 'دانلود PDF مدیریتی'}</span>
                        </button>

                        <button
                            type="button"
                            onClick={() => handlePrintPlanDirect()}
                            className="bg-white dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-zinc-600 font-bold text-xs px-3 py-2 rounded-xl flex items-center gap-1.5 transition-all cursor-pointer"
                            title="چاپ مستقیم گزارش"
                        >
                            <Printer size={15} />
                            <span>چاپ</span>
                        </button>

                        <button
                            type="button"
                            onClick={() => handleSendPlanToBot()}
                            disabled={isSendingBot}
                            className="bg-gradient-to-r from-sky-600 to-blue-700 hover:from-sky-700 hover:to-blue-800 text-white font-extrabold text-xs px-4 py-2 rounded-xl flex items-center gap-1.5 shadow-md shadow-sky-600/20 transition-all cursor-pointer disabled:opacity-50"
                        >
                            <Send size={15} />
                            <span>
                                {isSendingBot
                                    ? 'در حال ارسال PDF...'
                                    : botTargetMode === 'custom'
                                        ? `ارسال به انتخاب‌شده‌ها (${customTeleIds.length + customBaleIds.length + customWaIds.length})`
                                        : 'ارسال به گروه آمار تولید'}
                            </span>
                        </button>
                    </div>
                </div>

                {/* Bot Recipient Mode Selector (Default Group vs System Users PV & Custom Groups) */}
                <div className="bg-slate-50 dark:bg-zinc-800/60 border border-slate-200 dark:border-zinc-700 rounded-xl p-3 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2 text-xs font-black text-slate-800 dark:text-slate-100">
                            <Users size={16} className="text-sky-600" />
                            <span>مقصد ارسال در بات‌ها (گروه پیش‌فرض / اشخاص سیستم و گروه‌ها):</span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 bg-white dark:bg-zinc-900 p-1 rounded-xl border border-slate-200 dark:border-zinc-700">
                            <button
                                type="button"
                                onClick={() => setBotTargetMode('default')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                    botTargetMode === 'default'
                                        ? 'bg-sky-600 text-white shadow-xs'
                                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-zinc-800'
                                }`}
                            >
                                گروه پیش‌فرض آمار تولید
                            </button>
                            <button
                                type="button"
                                onClick={() => setBotTargetMode('custom')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                    botTargetMode === 'custom'
                                        ? 'bg-indigo-600 text-white shadow-xs'
                                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-zinc-800'
                                }`}
                            >
                                انتخاب اشخاص سیستم (PV) و گروه‌ها
                            </button>
                        </div>
                    </div>

                    {botTargetMode === 'default' ? (
                        <div className="text-[11px] text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-2 bg-white dark:bg-zinc-900/70 px-3 py-2 rounded-lg border border-slate-200 dark:border-zinc-700">
                            <span>فایل PDF به شناسه‌های «گروه آمار تولید» ثبت‌شده در تنظیمات سیستم (تلگرام، بله و واتساپ) ارسال می‌شود.</span>
                            {(settings?.productionTelegramGroupId || settings?.productionBaleGroupId || settings?.productionWhatsappGroupId) ? (
                                <span className="text-emerald-700 dark:text-emerald-300 font-bold">
                                    ✓ متصل به: {[
                                        settings?.productionBaleGroupId ? 'بله' : null,
                                        settings?.productionTelegramGroupId ? 'تلگرام' : null,
                                        settings?.productionWhatsappGroupId ? 'واتساپ' : null
                                    ].filter(Boolean).join('، ')}
                                </span>
                            ) : (
                                <span className="text-amber-700 dark:text-amber-300 font-bold">
                                    (برای ارسال به مدیران یا گروه‌های دیگر، گزینه «انتخاب اشخاص سیستم (PV) و گروه‌ها» را بزنید)
                                </span>
                            )}
                        </div>
                    ) : (
                        <div className="space-y-3">
                            {/* Platform Filter Pills */}
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 ml-1">پیام‌رسان‌های فعال:</span>
                                    {(['bale', 'telegram', 'whatsapp'] as const).map(plat => {
                                        const active = botPlatforms.includes(plat);
                                        const labelFa = plat === 'bale' ? 'بله' : plat === 'telegram' ? 'تلگرام' : 'واتساپ';
                                        return (
                                            <button
                                                key={plat}
                                                type="button"
                                                onClick={() =>
                                                    setBotPlatforms(prev =>
                                                        prev.includes(plat)
                                                            ? prev.length > 1
                                                                ? prev.filter(p => p !== plat)
                                                                : prev
                                                            : [...prev, plat]
                                                    )
                                                }
                                                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                                                    active
                                                        ? 'bg-blue-600 text-white border-blue-600'
                                                        : 'bg-white dark:bg-zinc-900 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-zinc-600'
                                                }`}
                                            >
                                                {active ? '✓ ' : ''}{labelFa}
                                            </button>
                                        );
                                    })}
                                </div>

                                <input
                                    type="text"
                                    value={botCustomNote}
                                    onChange={(e) => setBotCustomNote(e.target.value)}
                                    placeholder="یادداشت کوتاه اختیاری در کپشن بات (مثلاً: جهت بررسی مدیریت)..."
                                    className="w-full sm:w-80 bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-600 rounded-lg px-2.5 py-1 text-xs outline-none focus:ring-1 focus:ring-indigo-500"
                                />
                            </div>

                            <SmartBotRecipientPicker
                                selectedPlatforms={botPlatforms}
                                selectedChatIdsTele={customTeleIds}
                                selectedChatIdsBale={customBaleIds}
                                selectedChatIdsWa={customWaIds}
                                onChangeTele={setCustomTeleIds}
                                onChangeBale={setCustomBaleIds}
                                onChangeWa={setCustomWaIds}
                                settings={settings}
                                label="انتخاب مستقیم کاربران سامانه (پی‌وی شخصی) و گروه‌های مجاز:"
                            />
                        </div>
                    )}
                </div>

                {/* Live Rollup Preview by Product / Yarn */}
                {overallPlanStats.productSummary.length > 0 && (
                    <div className="border border-slate-200 dark:border-zinc-700 rounded-xl overflow-hidden">
                        <div className="bg-slate-50 dark:bg-zinc-800/70 px-3 py-2 border-b border-slate-200 dark:border-zinc-700 flex items-center justify-between">
                            <span className="text-xs font-black text-slate-700 dark:text-slate-200">
                                خلاصه برنامه تولید کارخانه به تفکیک هر نخ / کالا ({overallPlanStats.productSummary.length} ردیف کالایی)
                            </span>
                            <span className="text-[11px] text-slate-500">مجموع بازه‌ها و خطوط</span>
                        </div>
                        <div className="overflow-x-auto max-h-60">
                            <table className="w-full text-center text-xs border-collapse">
                                <thead className="sticky top-0 bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-zinc-700">
                                    <tr>
                                        <th className="p-2 w-10">#</th>
                                        <th className="p-2 text-right">نام نخ / کالا</th>
                                        <th className="p-2">خطوط تولید</th>
                                        <th className="p-2">پوزیشن کل</th>
                                        <th className="p-2">معیوب</th>
                                        <th className="p-2">سالم</th>
                                        <th className="p-2">روزانه (kg)</th>
                                        <th className="p-2">دوره (kg)</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200 dark:divide-zinc-700">
                                    {overallPlanStats.productSummary.map((prod, idx) => (
                                        <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-zinc-800/40">
                                            <td className="p-2 font-mono text-slate-500">{idx + 1}</td>
                                            <td className="p-2 text-right font-bold text-slate-800 dark:text-slate-100">{prod.yarnName}</td>
                                            <td className="p-2 text-[11px] text-slate-500">{Array.from(prod.lines).join('، ')}</td>
                                            <td className="p-2 font-mono">{prod.positions.toLocaleString('fa-IR')}</td>
                                            <td className={`p-2 font-mono ${prod.defective > 0 ? 'text-rose-600 font-bold' : 'text-slate-400'}`}>
                                                {prod.defective.toLocaleString('fa-IR')}
                                            </td>
                                            <td className="p-2 font-mono text-emerald-700 dark:text-emerald-300 font-bold">
                                                {Math.max(0, prod.positions - prod.defective).toLocaleString('fa-IR')}
                                            </td>
                                            <td className="p-2 font-mono font-bold text-emerald-700 dark:text-emerald-300">
                                                {Math.round(prod.dailyKg).toLocaleString('fa-IR')}
                                            </td>
                                            <td className="p-2 font-mono font-black text-indigo-700 dark:text-indigo-300">
                                                {Math.round(prod.periodKg).toLocaleString('fa-IR')}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
            </div>

            {/* Modal for Adding New Product Line / Group */}
            {showAddGroupModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-fade-in">
                    <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-300 dark:border-zinc-700 shadow-2xl p-5 w-full max-w-md space-y-4">
                        <div className="flex items-center justify-between border-b border-slate-200 dark:border-zinc-800 pb-3">
                            <h4 className="text-sm font-black text-slate-900 dark:text-slate-100 flex items-center gap-2">
                                <Plus size={18} className="text-blue-600" />
                                تعریف خط یا گروه کالایی جدید
                            </h4>
                            <button
                                type="button"
                                onClick={() => setShowAddGroupModal(false)}
                                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg cursor-pointer"
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <div className="space-y-2">
                            <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                                نام خط تولید یا گروه کالایی:
                            </label>
                            <input
                                type="text"
                                value={newGroupNameInput}
                                onChange={(e) => setNewGroupNameInput(e.target.value)}
                                placeholder="مثلاً: FDY، پلی استر اسپان، نایلون و..."
                                className="w-full bg-slate-50 dark:bg-zinc-800 border border-slate-300 dark:border-zinc-700 rounded-xl px-3 py-2 text-xs font-bold outline-none focus:ring-2 focus:ring-blue-500"
                            />
                            {availableGroups && availableGroups.length > 0 && (
                                <div className="mt-2">
                                    <span className="text-[11px] text-slate-500 block mb-1">انتخاب سریع از گروه‌های موجود سایان:</span>
                                    <div className="flex flex-wrap gap-1">
                                        {availableGroups.slice(0, 10).map((gName, gIdx) => (
                                            <button
                                                key={gIdx}
                                                type="button"
                                                onClick={() => setNewGroupNameInput(gName)}
                                                className="text-[10px] font-bold bg-slate-100 dark:bg-zinc-800 hover:bg-blue-50 hover:text-blue-600 text-slate-700 dark:text-slate-300 px-2 py-0.5 rounded-lg border border-slate-200 dark:border-zinc-700 transition-colors cursor-pointer"
                                            >
                                                {gName}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-zinc-800">
                            <button
                                type="button"
                                onClick={() => setShowAddGroupModal(false)}
                                className="px-3 py-1.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                            >
                                انصراف
                            </button>
                            <button
                                type="button"
                                onClick={handleAddNewGroup}
                                className="px-4 py-1.5 rounded-xl text-xs font-black bg-blue-600 hover:bg-blue-700 text-white shadow-md shadow-blue-500/20 cursor-pointer"
                            >
                                ایجاد خط
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default ProductionPlanManager;
