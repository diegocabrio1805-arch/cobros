import FastInput from './FastInput';

import React, { useState, useMemo, useRef, useEffect } from 'react';
// xlsx-js-style loaded dynamically on export
import { AppState, CollectionLogType, Role, LoanStatus, CollectionLog, PaymentStatus, CommissionBracket, User } from '../types';
import { formatCurrency, getLocalDateStringForCountry, formatDate, getDaysOverdue, calculateTotalPaidFromLogs, formatRawNumber, formatLocalDate, formatLocalTime, getHolidayName } from '../utils/helpers';
import { getTranslation } from '../utils/translations';

// ── MINI DATE PICKER PERSONALIZADO ──────────────────────────────────────────
const MONTH_NAMES_ES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
const MONTH_SHORT_ES = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
const DAY_NAMES_ES   = ['Do','Lu','Ma','Mi','Ju','Vi','Sá'];

const MiniDatePicker: React.FC<{
  value: string;
  onChange: (val: string) => void;
  label: string;
  iconClass?: string;
}> = ({ value, onChange, label }) => {
  const [open, setOpen] = React.useState(false);
  const [viewDate, setViewDate] = React.useState<Date>(() => {
    const d = value ? new Date(value + 'T00:00:00') : new Date();
    return isNaN(d.getTime()) ? new Date() : d;
  });
  // Mes adyacente sobre el que está el cursor (null = mes actual)
  const [hoveredAdjMonth, setHoveredAdjMonth] = React.useState<number | null>(null);
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setHoveredAdjMonth(null);
      }
    };
    if (open) document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  React.useEffect(() => {
    if (value) {
      const d = new Date(value + 'T00:00:00');
      if (!isNaN(d.getTime())) setViewDate(d);
    }
  }, [value]);

  const year  = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const firstWeekDay = new Date(year, month, 1).getDay();
  const daysInMonth  = new Date(year, month + 1, 0).getDate();
  const daysInPrev   = new Date(year, month, 0).getDate();

  const cells: { day: number; month: number; year: number; isCurrentMonth: boolean }[] = [];
  for (let i = firstWeekDay - 1; i >= 0; i--) {
    const d = daysInPrev - i;
    const m = month === 0 ? 11 : month - 1;
    const y = month === 0 ? year - 1 : year;
    cells.push({ day: d, month: m, year: y, isCurrentMonth: false });
  }
  for (let d = 1; d <= daysInMonth; d++) cells.push({ day: d, month, year, isCurrentMonth: true });
  const remaining = 42 - cells.length;
  for (let d = 1; d <= remaining; d++) {
    const m = month === 11 ? 0 : month + 1;
    const y = month === 11 ? year + 1 : year;
    cells.push({ day: d, month: m, year: y, isCurrentMonth: false });
  }

  const selectedIso = value;
  const toIso = (d: number, m: number, y: number) =>
    `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

  const displayVal = value
    ? (() => { const [y,m,d] = value.split('-'); return `${d}/${m}/${y}`; })()
    : '--/--/----';

  // El header muestra el mes actual O el mes adyacente en hover
  const headerMonth = hoveredAdjMonth !== null ? hoveredAdjMonth : month;
  const isShowingAdjacent = hoveredAdjMonth !== null && hoveredAdjMonth !== month;

  return (
    <div ref={ref} style={{ position: 'relative', display: 'inline-block' }}>
      <div className="flex flex-col cursor-pointer" onClick={() => setOpen(o => !o)}>
        <span className="text-[7px] font-black text-slate-500 uppercase ml-1">{label}</span>
        <span className="text-white text-xs font-black px-1 py-0.5">{displayVal}</span>
      </div>

      {open && (
        <div style={{
          position: 'absolute', top: '100%', left: 0, zIndex: 9999,
          background: '#1e2130', border: '1px solid rgba(255,255,255,0.12)',
          borderRadius: 16, padding: 14, minWidth: 248, boxShadow: '0 8px 32px rgba(0,0,0,0.5)'
        }}>
          {/* Header: muestra el mes actual siempre, y el mes adyacente en hover */}
          <div style={{ marginBottom: 10 }}>
            {/* Fila de navegación */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <button type="button"
                onClick={() => setViewDate(new Date(year, month - 1, 1))}
                style={{ background: 'rgba(255,255,255,0.08)', border: 'none', borderRadius: 8, width: 28, height: 28, color: '#94a3b8', cursor: 'pointer', fontSize: 14, fontWeight: 900 }}
              >‹</button>
              <span style={{ color: '#fff', fontWeight: 900, fontSize: 13, letterSpacing: 0.5 }}>
                {MONTH_NAMES_ES[month]} {year}
              </span>
              <button type="button"
                onClick={() => setViewDate(new Date(year, month + 1, 1))}
                style={{ background: 'rgba(255,255,255,0.08)', border: 'none', borderRadius: 8, width: 28, height: 28, color: '#94a3b8', cursor: 'pointer', fontSize: 14, fontWeight: 900 }}
              >›</button>
            </div>
            {/* Indicador dinámico del mes adyacente */}
            <div style={{
              textAlign: 'center', marginTop: 4, height: 18,
              transition: 'opacity 0.2s',
              opacity: isShowingAdjacent ? 1 : 0
            }}>
              <span style={{
                background: 'rgba(96,165,250,0.15)', border: '1px solid #60a5fa',
                borderRadius: 20, padding: '2px 10px',
                fontSize: 10, color: '#60a5fa', fontWeight: 900, letterSpacing: 1
              }}>
                {isShowingAdjacent ? `↗ ${MONTH_NAMES_ES[headerMonth]} ${hoveredAdjMonth !== null && hoveredAdjMonth < month ? year : (month === 11 ? year + 1 : year)}` : ''}
              </span>
            </div>
          </div>

          {/* Nombres de días */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2, marginBottom: 4 }}>
            {DAY_NAMES_ES.map(d => (
              <div key={d} style={{ textAlign: 'center', fontSize: 9, fontWeight: 900, color: '#64748b', paddingBottom: 2 }}>{d}</div>
            ))}
          </div>

          {/* Grilla de días */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2 }}>
            {cells.map((cell, idx) => {
              const iso = toIso(cell.day, cell.month, cell.year);
              const isSelected = iso === selectedIso;
              const isAdjacentMonth = !cell.isCurrentMonth;
              return (
                <div
                  key={idx}
                  onClick={() => { onChange(iso); setOpen(false); setHoveredAdjMonth(null); }}
                  onMouseEnter={e => {
                    e.currentTarget.style.background = isSelected ? '#3b82f6' : 'rgba(255,255,255,0.1)';
                    if (isAdjacentMonth) setHoveredAdjMonth(cell.month);
                    else setHoveredAdjMonth(null);
                  }}
                  onMouseLeave={e => {
                    e.currentTarget.style.background = isSelected ? '#3b82f6' : 'transparent';
                    setHoveredAdjMonth(null);
                  }}
                  style={{
                    textAlign: 'center', borderRadius: 8, padding: '4px 1px',
                    cursor: 'pointer', position: 'relative',
                    background: isSelected ? '#3b82f6' : 'transparent',
                    color: isSelected ? '#fff' : isAdjacentMonth ? '#475569' : '#e2e8f0',
                    transition: 'background 0.12s',
                  }}
                >
                  <div style={{ fontSize: 11, fontWeight: 700, lineHeight: 1.2 }}>{cell.day}</div>
                  {/* Etiqueta de mes visible siempre en días adyacentes */}
                  {isAdjacentMonth && (
                    <div style={{
                      fontSize: 8, color: '#60a5fa', fontWeight: 900,
                      lineHeight: 1, letterSpacing: 0.3
                    }}>
                      {MONTH_SHORT_ES[cell.month]}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Footer */}
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10 }}>
            <button type="button" onClick={() => { onChange(''); setOpen(false); }}
              style={{ fontSize: 9, color: '#94a3b8', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700 }}
            >Borrar</button>
            <button type="button" onClick={() => {
              const today = new Date();
              onChange(toIso(today.getDate(), today.getMonth(), today.getFullYear()));
              setOpen(false);
            }}
              style={{ fontSize: 9, color: '#60a5fa', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700 }}
            >Hoy</button>
          </div>
        </div>
      )}
    </div>
  );
};
// ─────────────────────────────────────────────────────────────────────────────


interface CollectorCommissionProps {
  state: AppState;
  setCommissionPercentage: (percentage: number) => void;
  updateCommissionBrackets: (brackets: CommissionBracket[]) => void;
  deleteCollectionLog?: (logId: string) => void;
  updateUser?: (user: User) => void;
}

const CollectorCommission: React.FC<CollectorCommissionProps> = ({ state, setCommissionPercentage, updateCommissionBrackets, deleteCollectionLog, updateUser }) => {
  const countryTodayStr = getLocalDateStringForCountry(state.settings.country);

  const isAdmin = state.currentUser?.role === Role.ADMIN;
  const isManager = state.currentUser?.role === Role.MANAGER;
  const isPowerUser = isAdmin || isManager;
  const currentUserId = state.currentUser?.id;
  const t = getTranslation(state.settings.language);

  const [selectedHistoricalRoutes, setSelectedHistoricalRoutes] = useState<string[]>(isPowerUser ? ['all'] : [currentUserId || '']);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  
  // FIX: Asegurar que la ruta seleccionada se actualice si currentUserId llega con retraso
  useEffect(() => {
    if (!isPowerUser && currentUserId && selectedHistoricalRoutes.length === 1 && selectedHistoricalRoutes[0] === '') {
      setSelectedHistoricalRoutes([currentUserId]);
    }
  }, [currentUserId, isPowerUser, selectedHistoricalRoutes]);
  const [showGlobalSummary, setShowGlobalSummary] = useState(false);
  const [showBracketModal, setShowBracketModal] = useState(false);

  const [showCollectorHistoryId, setShowCollectorHistoryId] = useState<string | null>(null);
  const [showExcelModal, setShowExcelModal] = useState(false);
  const [excelStartDate, setExcelStartDate] = useState(countryTodayStr);
  const [excelEndDate, setExcelEndDate] = useState(countryTodayStr);
  // paymentTypeFilter: 'all' = mostrar todo | Set<string> = multi-selección activa
  const [paymentTypeFilter, setPaymentTypeFilter] = useState<'all' | Set<string>>('all');
  // --- MODO VIGILANCIA (Perilla por Cobrador) ---
  const getCountryTZ = (country: string): string => {
    const tz: Record<string, string> = {
      PY: 'America/Asuncion', CO: 'America/Bogota', MX: 'America/Mexico_City',
      AR: 'America/Argentina/Buenos_Aires', PE: 'America/Lima', CL: 'America/Santiago'
    };
    return tz[country?.toUpperCase()] || 'America/Asuncion';
  };
  const getLocalHour = (country: string): number => {
    return parseInt(new Intl.DateTimeFormat('es', { hour: 'numeric', hour12: false, timeZone: getCountryTZ(country) }).format(new Date()), 10);
  };
  const getShiftDate = (country: string): string => {
    const localHour = getLocalHour(country);
    // Para obtener la fecha local correcta del pais
    const tz = getCountryTZ(country);
    const now = new Date();
    // Si es antes de las 6am, consideramos que estamos en el turno del dia anterior
    if (localHour < 6) {
        now.setDate(now.getDate() - 1);
    }
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const year = parts.find(p => p.type === 'year')?.value;
    const month = parts.find(p => p.type === 'month')?.value;
    const day = parts.find(p => p.type === 'day')?.value;
    return `${year}-${month}-${day}`;
  };

  const isCollectorWatched = (userId: string) => {
    const user = state.users.find(u => u.id === userId);
    return user?.watchExpiresAt === getShiftDate(state.settings.country);
  };

  const handleToggleWatchCollector = (collectorId: string) => {
    const user = state.users.find(u => u.id === collectorId);
    if (!user) return;
    
    const isWatched = isCollectorWatched(collectorId);
    if (updateUser) {
      updateUser({ 
        ...user, 
        watchExpiresAt: isWatched ? undefined : getShiftDate(state.settings.country) 
      });
    }
  };

















  const filterClickTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const [likedLogs, setLikedLogs] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('liked_logs');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const toggleLikeLog = (logId: string) => {
    setLikedLogs(prev => {
      const updated = { ...prev, [logId]: !prev[logId] };
      localStorage.setItem('liked_logs', JSON.stringify(updated));
      return updated;
    });
  };

  const [localCommissionPercent, setLocalCommissionPercent] = useState<number>(0);
  const [editingBrackets, setEditingBrackets] = useState<CommissionBracket[]>([...(Array.isArray(state.commissionBrackets) ? state.commissionBrackets : [])]);

  // Estado para override manual del incentivo (null = usar automático)
  // Estado para override manual del incentivo (deseado: enteros)
  const [manualIncentivePercent, setManualIncentivePercent] = useState<number | null>(null);

  // Estado para override manual de Mora (deseado: default 0)
  const [manualMoraPercent, setManualMoraPercent] = useState<number | null>(0);
  const [sencilloAmount, setSencilloAmount] = useState<number>(0);
  // Gastos múltiples (máx 4)
  const [expenses, setExpenses] = useState<{ note: string; amount: number }[]>([{ note: '', amount: 0 }]);
  const totalExpenseAmount = expenses.reduce((sum, e) => sum + (e.amount || 0), 0);
  const addExpense = () => { if (expenses.length < 4) setExpenses(prev => [...prev, { note: '', amount: 0 }]); };
  const removeExpense = (idx: number) => { if (expenses.length > 1) setExpenses(prev => prev.filter((_, i) => i !== idx)); };
  const updateExpense = (idx: number, field: 'note' | 'amount', value: string | number) => {
    setExpenses(prev => prev.map((e, i) => i === idx ? { ...e, [field]: value } : e));
  };
  const [historyCommissionPercent, setHistoryCommissionPercent] = useState<number>(10);

  // Salary Mode and inputs — persisted per collector in localStorage
  const [paymentScheme, setPaymentScheme] = useState<'percent' | 'weekly' | 'monthly'>('percent');
  const [weeklySalaryInput, setWeeklySalaryInput] = useState<number>(0);
  const [monthlySalaryInput, setMonthlySalaryInput] = useState<number>(0);

  // Helpers para guardar/cargar config de pago por cobrador
  const saveCollectorPayConfig = (collectorId: string, scheme: 'percent' | 'weekly' | 'monthly', pct: number, weekly: number, monthly: number) => {
    try {
      if (updateUser) {
        const userToUpdate = (Array.isArray(state.users) ? state.users : []).find(u => u.id === collectorId);
        if (userToUpdate) {
            updateUser({
                ...userToUpdate,
                payConfig: { scheme, pct, weekly, monthly }
            });
        }
      }
    } catch (e) {
        console.error("Error al guardar config de pago en la nube:", e);
    }
  };

  const loadCollectorPayConfig = (collectorId: string) => {
    try {
      const userToUpdate = (Array.isArray(state.users) ? state.users : []).find(u => u.id === collectorId);
      if (userToUpdate && userToUpdate.payConfig) {
          return userToUpdate.payConfig;
      }
    } catch (e) {
        console.error("Error al cargar config de pago de la nube:", e);
    }
    return null;
  };

  const getActiveWorkingDaysInWeek = (
    weekStart: Date,
    weekEnd: Date,
    rangeStartStr: string,
    rangeEndStr: string
  ) => {
    const [rsYear, rsMonth, rsDay] = rangeStartStr.split('-').map(Number);
    const rangeStart = new Date(rsYear, rsMonth - 1, rsDay, 0, 0, 0, 0);

    const [reYear, reMonth, reDay] = rangeEndStr.split('-').map(Number);
    const rangeEnd = new Date(reYear, reMonth - 1, reDay, 23, 59, 59, 999);

    let count = 0;
    for (let i = 0; i < 6; i++) {
      const day = new Date(weekStart);
      day.setDate(weekStart.getDate() + i);
      day.setHours(12, 0, 0, 0);
      
      const time = day.getTime();
      if (time >= rangeStart.getTime() && time <= rangeEnd.getTime()) {
        count++;
      }
    }
    return count;
  };
  
  // Rango de fechas para el historial (por defecto últimos 30 días)
  const [historyStartDate, setHistoryStartDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 28);
    return d.toISOString().split('T')[0];
  });
  const [historyEndDate, setHistoryEndDate] = useState<string>(countryTodayStr);

  // Resetear fechas al abrir el historial de un nuevo gestor (Default 5 semanas / 35 días)
  React.useEffect(() => {
    if (showCollectorHistoryId) {
      const d = new Date();
      d.setDate(d.getDate() - 28);
      setHistoryStartDate(d.toISOString().split('T')[0]);
      setHistoryEndDate(countryTodayStr);

      // Cargar configuración de pago guardada para este cobrador
      const saved = loadCollectorPayConfig(showCollectorHistoryId);
      if (saved) {
        setPaymentScheme(saved.scheme);
        setHistoryCommissionPercent(saved.pct ?? 10);
        setWeeklySalaryInput(saved.weekly ?? 0);
        setMonthlySalaryInput(saved.monthly ?? 0);
      } else {
        // Si no hay config guardada, resetear a valores por defecto
        setPaymentScheme('percent');
        setHistoryCommissionPercent(10);
        setWeeklySalaryInput(0);
        setMonthlySalaryInput(0);
      }
    }
  }, [showCollectorHistoryId, countryTodayStr]);

  const historyPrintRef = useRef<HTMLDivElement>(null);
  const receiptImageRef = useRef<HTMLDivElement>(null);
  const auditTableRef = useRef<HTMLDivElement>(null);
  const [sharingLog, setSharingLog] = useState<CollectionLog | null>(null);
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [isGeneratingExcel, setIsGeneratingExcel] = useState(false);
  const [isGeneratingAuditPDF, setIsGeneratingAuditPDF] = useState(false);

  // LOGICA DE CALCULO DE MULTIPLICADOR POR DESEMPEÑO
  const getPayoutFactor = (moraRate: number) => {
    const sorted = [...(Array.isArray(state.commissionBrackets) ? state.commissionBrackets : [])].sort((a, b) => a.maxMora - b.maxMora);
    const bracket = sorted.find(b => moraRate <= b.maxMora);
    return bracket ? bracket.payoutPercent / 100 : (sorted[sorted.length - 1]?.payoutPercent / 100 || 0);
  };

  // Pre-indexar logs de la semana actual (Lunes a Sábado + Hoy) en 1 sola pasada O(N)
  const weeklyActivityIndex = useMemo(() => {
    const todayDate = new Date();
    const todayStr = todayDate.toDateString();
    const dayOfWeek = todayDate.getDay();
    const diffToMonday = todayDate.getDate() - dayOfWeek + (dayOfWeek === 0 ? -6 : 1);
    const monday = new Date(todayDate);
    monday.setDate(diffToMonday);
    monday.setHours(0, 0, 0, 0);

    const days: { date: Date; dateStr: string; name: string }[] = [];
    const validDaySet = new Set<string>([todayStr]);
    for (let i = 0; i < 6; i++) {
      const currentDay = new Date(monday);
      currentDay.setDate(monday.getDate() + i);
      if (currentDay > todayDate) continue;
      const dStr = currentDay.toDateString();
      validDaySet.add(dStr);
      days.push({
        date: currentDay,
        dateStr: dStr,
        name: formatLocalDate(currentDay, state.settings.country, { weekday: 'short' }, state.settings.language)
      });
    }

    type Bucket = { pago: number; noPago: number; recaudo: number };
    const byDayAndCol = new Map<string, Bucket>();
    const byDayAll = new Map<string, Bucket>();

    const bump = (map: Map<string, Bucket>, key: string, isPay: boolean, isNoPay: boolean, amount: number) => {
      let b = map.get(key);
      if (!b) {
        b = { pago: 0, noPago: 0, recaudo: 0 };
        map.set(key, b);
      }
      if (isPay) {
        b.pago++;
        b.recaudo += amount;
      } else if (isNoPay) {
        b.noPago++;
      }
    };

    const logsSafe = Array.isArray(state.collectionLogs) ? state.collectionLogs : [];
    const mondayMs = monday.getTime() - 86400000; // margen 1 día por timezone
    for (let i = 0; i < logsSafe.length; i++) {
      const log = logsSafe[i];
      if (!log || log.isOpening) continue;
      const ms = Date.parse(log.date);
      if (isNaN(ms) || ms < mondayMs) continue;
      const dStr = new Date(ms).toDateString();
      if (!validDaySet.has(dStr)) continue;

      const isPay = log.type === CollectionLogType.PAYMENT;
      const isNoPay = log.type === CollectionLogType.NO_PAGO;
      if (!isPay && !isNoPay) continue;

      const amount = isPay ? (log.amount || 0) : 0;
      const logCollectorId = (log as any).recordedBy || (log as any).recorded_by || (log as any).collectorId || '';
      bump(byDayAll, dStr, isPay, isNoPay, amount);
      if (logCollectorId) {
        bump(byDayAndCol, `${dStr}|${logCollectorId}`, isPay, isNoPay, amount);
      }
    }

    return { days, todayStr, byDayAndCol, byDayAll };
  }, [state.collectionLogs, state.settings.country, state.settings.language]);

  const calculateStatsForCollector = (targetUserIds: string[]) => {
    const isAll = targetUserIds.includes('all');
    let totalDelinquencySum = 0;
    let daysWithActivity = 0;
    const daysStats = [];

    for (let i = 0; i < weeklyActivityIndex.days.length; i++) {
      const dayInfo = weeklyActivityIndex.days[i];
      let countPago = 0;
      let countNoPago = 0;
      if (isAll) {
        const b = weeklyActivityIndex.byDayAll.get(dayInfo.dateStr);
        if (b) { countPago = b.pago; countNoPago = b.noPago; }
      } else {
        for (let u = 0; u < targetUserIds.length; u++) {
          const b = weeklyActivityIndex.byDayAndCol.get(`${dayInfo.dateStr}|${targetUserIds[u]}`);
          if (b) { countPago += b.pago; countNoPago += b.noPago; }
        }
      }

      const totalGestionesDiarias = countPago + countNoPago;
      const delinquencyRate = totalGestionesDiarias > 0 ? (countNoPago / totalGestionesDiarias) * 100 : 0;

      if (totalGestionesDiarias > 0) {
        totalDelinquencySum += delinquencyRate;
        daysWithActivity++;
      }

      daysStats.push({ rate: delinquencyRate, name: dayInfo.name });
    }

    let recaudoHoy = 0;
    if (isAll) {
      recaudoHoy = weeklyActivityIndex.byDayAll.get(weeklyActivityIndex.todayStr)?.recaudo || 0;
    } else {
      for (let u = 0; u < targetUserIds.length; u++) {
        recaudoHoy += weeklyActivityIndex.byDayAndCol.get(`${weeklyActivityIndex.todayStr}|${targetUserIds[u]}`)?.recaudo || 0;
      }
    }

    const avgMora = daysWithActivity > 0 ? totalDelinquencySum / daysWithActivity : 0;
    const performanceFactor = getPayoutFactor(avgMora);

    return {
      averageDelinquency: avgMora,
      performanceFactor,
      days: daysStats,
      recaudoHoy
    };
  };

  const currentViewStats = useMemo(() => calculateStatsForCollector(selectedHistoricalRoutes), [state.collectionLogs, state.loans, state.commissionBrackets, selectedHistoricalRoutes]);

  const filteredHistory = useMemo(() => {
    if (!showCollectorHistoryId) return [];

    const [sYear, sMonth, sDay] = historyStartDate.split('-').map(Number);
    const startRange = new Date(sYear, sMonth - 1, sDay, 0, 0, 0, 0);
    
    const [eYear, eMonth, eDay] = historyEndDate.split('-').map(Number);
    const endRange = new Date(eYear, eMonth - 1, eDay, 23, 59, 59, 999);
    
    // Para no cortar la primera semana a la mitad, buscamos el LUNES de la semana donde cae la fecha de inicio.
    const dayOfWeekLimit = startRange.getDay();
    const diffToMondayLimit = startRange.getDate() - dayOfWeekLimit + (dayOfWeekLimit === 0 ? -6 : 1);
    const startOfLimitWeek = new Date(startRange);
    startOfLimitWeek.setDate(diffToMondayLimit);
    startOfLimitWeek.setHours(0, 0, 0, 0);
    
    const collectorLogs = (Array.isArray(state.collectionLogs) ? state.collectionLogs : []).filter(log => {
      if (log.type !== CollectionLogType.PAYMENT) return false;
      if (log.isOpening || log.deletedAt) return false;
      const logDate = new Date(log.date);
      if (logDate < startOfLimitWeek || logDate > endRange) return false;
      const logCollectorId = (log as any).recordedBy || (log as any).recorded_by || log.collectorId;
      return logCollectorId === showCollectorHistoryId;
    });

    const weeksMap = new Map<string, { weekStart: Date, weekEnd: Date, Lunes: number, Martes: number, Miércoles: number, Jueves: number, Viernes: number, Sábado: number, Total: number }>();

    collectorLogs.forEach(log => {
      const d = new Date(log.date);
      const dayOfWeek = d.getDay(); 
      const diffToMonday = d.getDate() - dayOfWeek + (dayOfWeek === 0 ? -6 : 1);
      const monday = new Date(d);
      monday.setDate(diffToMonday);
      monday.setHours(0, 0, 0, 0);
      const mondayStr = monday.toISOString().split('T')[0];

      if (!weeksMap.has(mondayStr)) {
        const sunday = new Date(monday);
        sunday.setDate(monday.getDate() + 6);
        weeksMap.set(mondayStr, {
          weekStart: monday,
          weekEnd: sunday,
          Lunes: 0, Martes: 0, Miércoles: 0, Jueves: 0, Viernes: 0, Sábado: 0, Total: 0
        });
      }

      const weekData = weeksMap.get(mondayStr)!;
      const amount = log.amount || 0;
      
      if (dayOfWeek === 1) weekData.Lunes += amount;
      else if (dayOfWeek === 2) weekData.Martes += amount;
      else if (dayOfWeek === 3) weekData.Miércoles += amount;
      else if (dayOfWeek === 4) weekData.Jueves += amount;
      else if (dayOfWeek === 5) weekData.Viernes += amount;
      else if (dayOfWeek === 6) weekData.Sábado += amount;
      
      if (dayOfWeek >= 1 && dayOfWeek <= 6) {
        weekData.Total += amount;
      }
    });

    return Array.from(weeksMap.values()).sort((a, b) => b.weekStart.getTime() - a.weekStart.getTime());
  }, [state.collectionLogs, showCollectorHistoryId, historyStartDate, historyEndDate]);

  const filteredColocacionHistory = useMemo(() => {
    if (!showCollectorHistoryId) return [];

    const [sYear, sMonth, sDay] = historyStartDate.split('-').map(Number);
    const startRange = new Date(sYear, sMonth - 1, sDay, 0, 0, 0, 0);
    
    const [eYear, eMonth, eDay] = historyEndDate.split('-').map(Number);
    const endRange = new Date(eYear, eMonth - 1, eDay, 23, 59, 59, 999);
    
    const dayOfWeekLimit = startRange.getDay();
    const diffToMondayLimit = startRange.getDate() - dayOfWeekLimit + (dayOfWeekLimit === 0 ? -6 : 1);
    const startOfLimitWeek = new Date(startRange);
    startOfLimitWeek.setDate(diffToMondayLimit);
    startOfLimitWeek.setHours(0, 0, 0, 0);
    
    const collectorLower = (showCollectorHistoryId || '').toLowerCase();
    const clients = Array.isArray(state.clients) ? state.clients : [];

    // Pre-computar el managedBy del cobrador seleccionado (su gerente/admin)
    const selectedCollectorUser = (Array.isArray(state.users) ? state.users : []).find(u => u.id === showCollectorHistoryId);
    const collectorManagedBy = (selectedCollectorUser?.managedBy || (selectedCollectorUser as any)?.managed_by || '').toLowerCase();

    const collectorLoans = (Array.isArray(state.loans) ? state.loans : []).filter(loan => {
      if (loan.deletedAt) return false;
      const loanDate = new Date(loan.createdAt || (loan as any).date);
      if (loanDate < startOfLimitWeek || loanDate > endRange) return false;
      
      // FIX: No usar branchId como fallback del collectorId
      const loanCollectorId = (loan.collectorId || (loan as any).collector_id || '').toLowerCase();
      const lClientId = (loan.clientId || (loan as any).client_id || '').toLowerCase();
      const clientObj = clients.find(c => (c.id || '').toLowerCase() === lClientId);
      const clientAddedBy = (clientObj?.addedBy || (clientObj as any)?.added_by || '').toLowerCase();
      
      // Check 1: El préstamo está directamente asignado a este cobrador
      if (loanCollectorId === collectorLower) return true;
      
      // Check 2: El cliente fue registrado por este cobrador
      if (clientAddedBy === collectorLower) return true;
      
      // Check 3: El cliente tiene otro préstamo asignado a este cobrador
      const allLoans = Array.isArray(state.loans) ? state.loans : [];
      const clientIsOnCollectorRoute = allLoans.some(hl =>
        !hl.deletedAt &&
        ((hl.clientId || (hl as any).client_id || '').toLowerCase() === lClientId) &&
        ((hl.collectorId || (hl as any).collector_id || '').toLowerCase() === collectorLower) &&
        hl.id !== loan.id
      );
      if (clientIsOnCollectorRoute) return true;

      // Check 4: El préstamo fue creado por el manager del cobrador, Y el cliente
      // tiene al menos un log de cobro registrado por este cobrador.
      // Cubre el caso de clientes nuevos del admin asignados a la ruta de Derlis.
      if (collectorManagedBy && loanCollectorId === collectorManagedBy) {
        const hasCollectorLog = (Array.isArray(state.collectionLogs) ? state.collectionLogs : []).some(log =>
          !log.deletedAt &&
          (log.clientId || '').toLowerCase() === lClientId &&
          (log.collectorId || (log as any).recorded_by || (log as any).recordedBy || '').toLowerCase() === collectorLower
        );
        if (hasCollectorLog) return true;
      }
      
      return false;
    });


    type ColocacionOp = { amount: number, isRenewal: boolean, name: string };
    const weeksMap = new Map<string, { 
      weekStart: Date, 
      weekEnd: Date, 
      Lunes: ColocacionOp[],
      Martes: ColocacionOp[],
      Miércoles: ColocacionOp[],
      Jueves: ColocacionOp[],
      Viernes: ColocacionOp[],
      Sábado: ColocacionOp[],
      TotalNuevos: number, TotalRenovados: number 
    }>();


    collectorLoans.forEach(loan => {
      const d = new Date(loan.createdAt || (loan as any).date);
      const dayOfWeek = d.getDay(); 
      const diffToMonday = d.getDate() - dayOfWeek + (dayOfWeek === 0 ? -6 : 1);
      const monday = new Date(d);
      monday.setDate(diffToMonday);
      monday.setHours(0, 0, 0, 0);
      const mondayStr = monday.toISOString().split('T')[0];

      if (!weeksMap.has(mondayStr)) {
        const sunday = new Date(monday);
        sunday.setDate(monday.getDate() + 6);
        weeksMap.set(mondayStr, {
          weekStart: monday,
          weekEnd: sunday,
          Lunes: [], Martes: [], Miércoles: [], Jueves: [], Viernes: [], Sábado: [],
          TotalNuevos: 0, TotalRenovados: 0
        });
      }

      const weekData = weeksMap.get(mondayStr)!;
      const amount = Number(loan.principal) || 0;
      const isR = !!loan.isRenewal || loan.operationTypeCode === '204' || loan.operationTypeCode === '205';
      
      const client = clients.find(c => c.id === loan.clientId || c.id === (loan as any).client_id);
      const clientName = client ? client.name : 'Desconocido';
      const op: ColocacionOp = { amount, isRenewal: isR, name: clientName };
      
      if (dayOfWeek === 1) weekData.Lunes.push(op);
      else if (dayOfWeek === 2) weekData.Martes.push(op);
      else if (dayOfWeek === 3) weekData.Miércoles.push(op);
      else if (dayOfWeek === 4) weekData.Jueves.push(op);
      else if (dayOfWeek === 5) weekData.Viernes.push(op);
      else if (dayOfWeek === 6) weekData.Sábado.push(op);
      
      if (dayOfWeek >= 1 && dayOfWeek <= 6) {
        if (isR) weekData.TotalRenovados += amount;
        else weekData.TotalNuevos += amount;
      }
    });

    return Array.from(weeksMap.values()).sort((a, b) => b.weekStart.getTime() - a.weekStart.getTime());
  }, [state.loans, showCollectorHistoryId, state.clients, historyStartDate, historyEndDate]);

  const totalsFilteredHistory = useMemo(() => {
    const recaudo = filteredHistory.reduce((acc, curr) => acc + curr.Total, 0);
    
    let comision = 0;
    if (paymentScheme === 'weekly' || paymentScheme === 'monthly') {
      const dailyRate = paymentScheme === 'weekly' 
        ? Math.floor((weeklySalaryInput / 6) * 100) / 100
        : Math.floor((monthlySalaryInput / 26) * 100) / 100;
        
      comision = filteredHistory.reduce((acc, week) => {
        const workingDays = getActiveWorkingDaysInWeek(
          week.weekStart, 
          week.weekEnd, 
          historyStartDate, 
          historyEndDate
        );
        return acc + (workingDays * dailyRate);
      }, 0);
    } else {
      comision = filteredHistory.reduce((acc, curr) => acc + (curr.Total * (historyCommissionPercent / 100)), 0);
    }

    const colocacion = filteredColocacionHistory.reduce((acc, curr) => acc + curr.TotalNuevos + curr.TotalRenovados, 0);
    const balance = recaudo - colocacion;
    return { recaudo, colocacion, balance, comision };
  }, [filteredHistory, filteredColocacionHistory, historyCommissionPercent, paymentScheme, weeklySalaryInput, monthlySalaryInput, historyStartDate, historyEndDate]);

  const allCollectorsSummary = useMemo(() => {
    const eligibleUsers = (Array.isArray(state.users) ? state.users : []).filter(u =>
      (u.role === Role.COLLECTOR) && (u.id === currentUserId || u.managedBy === currentUserId)
    );
    return (Array.isArray(eligibleUsers) ? eligibleUsers : []).map(user => ({
      user,
      stats: calculateStatsForCollector([user.id])
    }));
  }, [state.users, state.collectionLogs, state.loans, state.commissionBrackets, currentUserId]);

  const normalizeId = (id: any): string => {
    if (!id) return '';
    return id.toString().trim().replace(/[.\-\s]/g, '').toLowerCase();
  };

  const excelLogs = useMemo(() => {
    const [sYear, sMonth, sDay] = excelStartDate.split('-').map(Number);
    const start = new Date(sYear, sMonth - 1, sDay, 0, 0, 0, 0);
    const [eYear, eMonth, eDay] = excelEndDate.split('-').map(Number);
    const end = new Date(eYear, eMonth - 1, eDay, 23, 59, 59, 999);

    return (Array.isArray(state.collectionLogs) ? state.collectionLogs : []).filter(log => {
      // 1. Basic Validity Checks (Clean up "---" rows)
      if (log.isOpening || log.deletedAt || log.type === CollectionLogType.DELETED_PAYMENT) return false;
      if (!log.clientId) return false; // Exclude logs with no associated client
      // Excluir registros de migración sin GPS (bug de importación)
      if ((log.is_migration || log.source === 'EXCEL_MIGRATION' || (typeof log.id === 'string' && log.id.startsWith('LOG-MIG-L-'))) && (!log.location || (log.location as any).lat === 0)) return false;

      // 2. Activity Check (Exclude 0 amount unless it's a valid non-monetary interaction)
      const hasValidAmount = (log.amount || 0) > 0;
      const isInteraction = log.type === CollectionLogType.NO_PAGO || log.isRenewal;
      if (!hasValidAmount && !isInteraction) return false;

      // 3. Range & User Filters
      const d = new Date(log.date);
      if (!(d >= start && d <= end)) return false;
      const logCollectorId = (log as any).recordedBy || (log as any).recorded_by || log.collectorId;
      if (!selectedHistoricalRoutes.includes('all') && !selectedHistoricalRoutes.includes(logCollectorId)) return false;

      // 4. Type Filters (multi-selección)
      if (paymentTypeFilter !== 'all') {
        const matchNopay   = paymentTypeFilter.has('nopay')   && log.type === CollectionLogType.NO_PAGO;
        const matchVirtual = paymentTypeFilter.has('virtual') && log.isVirtual && log.type !== CollectionLogType.NO_PAGO;
        const matchRenewal = paymentTypeFilter.has('renewal') && log.isRenewal && log.type !== CollectionLogType.NO_PAGO;
        const matchCash    = paymentTypeFilter.has('cash')    && !log.isVirtual && !log.isRenewal && log.type === CollectionLogType.PAYMENT;
        return matchNopay || matchVirtual || matchRenewal || matchCash;
      }

      return true;
    }).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [state.collectionLogs, state.loans, excelStartDate, excelEndDate, selectedHistoricalRoutes, paymentTypeFilter]);

  const auditLogs = useMemo(() => {
    const clients = Array.isArray(state.clients) ? state.clients : [];
    return excelLogs.map(log => {
      const normalizedLogClientId = normalizeId(log.clientId);
      const client = clients.find(c => normalizeId(c.id) === normalizedLogClientId);
      return { ...log, _clientName: client ? (client.name + (client.deletedAt ? ' (ELIMINADO)' : '')) : '---' };
    });
  }, [excelLogs, state.clients]);

  const totalsBreakdown = useMemo(() => {
    return excelLogs.reduce((acc, log) => {
      if (log.type === CollectionLogType.NO_PAGO) return acc;
      const amt = log.amount || 0;
      if (log.isRenewal) acc.renewal += amt;
      else if (log.isVirtual) acc.virtual += amt;
      else acc.cash += amt;
      return acc;
    }, { cash: 0, virtual: 0, renewal: 0 });
  }, [excelLogs]);

  const totalCollectedInRange = totalsBreakdown.cash + totalsBreakdown.virtual + totalsBreakdown.renewal;

  const baseCommissionValue = useMemo(() => {
    return totalCollectedInRange * (localCommissionPercent / 100);
  }, [totalCollectedInRange, localCommissionPercent]);


  const effectiveIncentive = manualIncentivePercent !== null ? manualIncentivePercent : 0;
  // User requested: Default Mora Penalty = 0.
  const effectiveMora = manualMoraPercent !== null ? manualMoraPercent : 0;

  const finalCommissionValue = useMemo(() => {
    // Formula: Subtotal - (Subtotal * Mora) + (Subtotal * Incentive)
    // Equivalent: Subtotal * (1 - Mora + Incentive)
    const factor = 1 - effectiveMora + effectiveIncentive;
    return Math.max(0, baseCommissionValue * factor);
  }, [baseCommissionValue, effectiveMora, effectiveIncentive]);

  const handleSaveBrackets = () => {
    updateCommissionBrackets(editingBrackets);
    setShowBracketModal(false);
    alert("Reglas de comisión actualizadas.");
  };

  const handleExportHistoryExcel = () => {
    setIsGeneratingExcel(true);
    setTimeout(async () => {
      try {
        const collectorName = state.users.find(u => u.id === showCollectorHistoryId)?.name || 'Gestor';
        
        const wsData: any[][] = [];
        
        // Cabecera
        wsData.push([{ v: `REPORTE FINANCIERO - ${collectorName.toUpperCase()}`, s: { font: { bold: true, sz: 14 } } }]);
        wsData.push([{ v: `Periodo: ${historyStartDate} al ${historyEndDate}`, s: { font: { italic: true, sz: 10 } } }]);
        wsData.push([]);
        
        // --- SECCIÓN RECAUDO ---
        wsData.push([{ v: 'RECAUDO DE CUOTAS', s: { font: { bold: true, color: { rgb: "FFFFFF" } }, fill: { fgColor: { rgb: "2563EB" } } } }]);
        
        const paymentHeader = paymentScheme === 'weekly'
          ? 'Sueldo Semanal'
          : paymentScheme === 'monthly'
            ? 'Sueldo Mensual'
            : `Comisión ${historyCommissionPercent}%`;
          
        wsData.push(['Semana Del', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Total Semanal', paymentHeader]);
        
        // Formato de número: #,##0 para miles (Excel lo adapta según la región del usuario)
        const nFmt = '#,##0';
        const c = (v: number) => ({ v: Number(v) || 0, t: 'n', z: nFmt });

        filteredHistory.forEach(week => {
          let payment = 0;
          if (paymentScheme === 'weekly' || paymentScheme === 'monthly') {
            const dailyRate = paymentScheme === 'weekly' 
              ? Math.floor((weeklySalaryInput / 6) * 100) / 100
              : Math.floor((monthlySalaryInput / 26) * 100) / 100;
            const workingDays = getActiveWorkingDaysInWeek(week.weekStart, week.weekEnd, historyStartDate, historyEndDate);
            payment = workingDays * dailyRate;
          } else {
            payment = week.Total * (historyCommissionPercent / 100);
          }

          wsData.push([
            `${formatLocalDate(week.weekStart.toISOString(), state.settings.country, {}, state.settings.language)} al ${formatLocalDate(week.weekEnd.toISOString(), state.settings.country, {}, state.settings.language)}`,
            c(week.Lunes), c(week.Martes), c(week.Miércoles), c(week.Jueves), c(week.Viernes), c(week.Sábado),
            c(week.Total),
            c(payment)
          ]);
        });
        
        wsData.push([
          { v: 'TOTAL RECAUDADO (RANGO)', s: { font: { bold: true } } }, 
          '', '', '', '', '', '', 
          { ...c(totalsFilteredHistory.recaudo), s: { font: { bold: true } } }, 
          { ...c(totalsFilteredHistory.comision), s: { font: { bold: true } } }
        ]);
        wsData.push([]);
        
        // --- SECCIÓN BALANCE ---
        wsData.push([{ v: 'BALANCE DE RUTA (RECAUDO VS COLOCACIÓN)', s: { font: { bold: true, color: { rgb: "FFFFFF" } }, fill: { fgColor: { rgb: "475569" } } } }]);
        wsData.push(['Superávit/Déficit', totalsFilteredHistory.balance > 0 ? 'SUPERÁVIT (Mayor Recaudación)' : totalsFilteredHistory.balance < 0 ? 'DÉFICIT (Mayor Colocación)' : 'BALANCE NEUTRO']);
        wsData.push(['Diferencia Neta', c(totalsFilteredHistory.balance)]);
        wsData.push(['Neto con Pago', c(totalsFilteredHistory.balance - totalsFilteredHistory.comision)]);
        wsData.push([]);

        // --- SECCIÓN COLOCACIÓN ---
        wsData.push([{ v: 'COLOCACIÓN (CAPITAL PRESTADO)', s: { font: { bold: true, color: { rgb: "FFFFFF" } }, fill: { fgColor: { rgb: "EA580C" } } } }]);
        wsData.push(['Semana Del', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Total Colocado']);
        
        const sumarDia = (ops: any[]) => ops.reduce((acc, curr) => acc + curr.amount, 0);

        filteredColocacionHistory.forEach(week => {
          wsData.push([
            `${formatLocalDate(week.weekStart.toISOString(), state.settings.country, {}, state.settings.language)} al ${formatLocalDate(week.weekEnd.toISOString(), state.settings.country, {}, state.settings.language)}`,
            c(sumarDia(week.Lunes)), c(sumarDia(week.Martes)), c(sumarDia(week.Miércoles)), c(sumarDia(week.Jueves)), c(sumarDia(week.Viernes)), c(sumarDia(week.Sábado)),
            c(week.TotalNuevos + week.TotalRenovados)
          ]);
        });

        wsData.push([
          { v: 'TOTAL COLOCADO (RANGO)', s: { font: { bold: true } } }, 
          '', '', '', '', '', '', 
          { ...c(totalsFilteredHistory.colocacion), s: { font: { bold: true } } }
        ]);

        const XLSX = await import('xlsx-js-style');
        const ws = XLSX.utils.aoa_to_sheet(wsData);
        
        const colWidths = [{ wch: 30 }, { wch: 15 }, { wch: 15 }, { wch: 15 }, { wch: 15 }, { wch: 15 }, { wch: 15 }, { wch: 20 }, { wch: 20 }];
        ws['!cols'] = colWidths;

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, "Reporte 30 Dias");
        XLSX.writeFile(wb, `Reporte_Historial_${collectorName.replace(/\s+/g, '_')}_${Date.now()}.xlsx`);
      } catch (error) {
        console.error("Error generating history excel", error);
        alert("Ocurrió un error al generar el archivo Excel.");
      } finally {
        setIsGeneratingExcel(false);
      }
    }, 100);
  };

  const handleExportHistoryPDF = async () => {
    if (!historyPrintRef.current) return;
    setIsGeneratingImage(true);
    try {
      const element = historyPrintRef.current;
      const html2canvas = (await import('html2canvas')).default;
      const canvas = await html2canvas(element, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#ffffff',
        logging: false,
        onclone: (clonedDoc) => {
          // Aseguramos que los elementos con line-clamp o truncado se vean bien en la captura
          const elements = clonedDoc.querySelectorAll('.line-clamp-2, .truncate');
          elements.forEach((el: any) => {
            el.style.display = 'block';
            el.style.webkitLineClamp = 'unset';
            el.style.lineClamp = 'unset';
            el.style.overflow = 'visible';
          });
        }
      });
      
      const imgData = canvas.toDataURL('image/png');
      
      // Calculamos dimensiones para un PDF de una sola página larga (evita cortes de filas)
      const imgWidthmm = 297; // Ancho A4 Horizontal
      const imgHeightmm = (canvas.height * imgWidthmm) / canvas.width;
      
      const { jsPDF } = await import('jspdf');
      const pdf = new jsPDF({
        orientation: 'l',
        unit: 'mm',
        format: [imgWidthmm, imgHeightmm] // Página con altura dinámica
      });
      
      pdf.addImage(imgData, 'PNG', 0, 0, imgWidthmm, imgHeightmm);
      
      const collectorName = state.users.find(u => u.id === showCollectorHistoryId)?.name || 'Gestor';
      pdf.save(`Historial_Reporte_${collectorName.replace(/\s+/g, '_')}.pdf`);
    } catch (error) {
      console.error('Error al generar PDF', error);
      alert("No se pudo generar el PDF. Intente nuevamente.");
    } finally {
      setIsGeneratingImage(false);
    }
  };

  const handleExportAuditPDF = async () => {
    if (isGeneratingAuditPDF || !auditLogs.length) return;
    setIsGeneratingAuditPDF(true);

    try {
      const { jsPDF } = await import('jspdf');
      const { saveAndOpenPDF } = await import('../utils/pdfHelper');

      const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
      const pageWidth = 210;
      const margin = 10;
      const tableWidth = pageWidth - margin * 2; // 190mm

      // Helper seguro para PDF (evita símbolos Unicode como ₲ que Helvetica no soporta)
      const safeCurrencyPrefix = (() => {
        const sym = state.settings.currencySymbol || '$';
        if (/^[A-Za-z0-9$.\s]+$/.test(sym)) return sym;
        return state.settings.country === 'PY' ? 'Gs. ' : '$';
      })();
      const fmtPdfMoney = (val: number) => `${safeCurrencyPrefix}${formatRawNumber(Math.round(val || 0), state.settings)}`;

      const DIAS_ORDEN = ['Domingo', 'Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado'];
      const MESES_ES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
      const formatDMYES = (isoDate: string) => {
        const [y, m, d] = isoDate.split('-');
        return `${parseInt(d)} ${MESES_ES[parseInt(m) - 1]} ${y}`;
      };

      const periodoStart = new Date(excelStartDate + 'T00:00:00');
      const periodoEnd = new Date(excelEndDate + 'T23:59:59');
      const diasEnRango = new Set<number>();
      const cursor = new Date(periodoStart);
      while (cursor <= periodoEnd) {
        diasEnRango.add(cursor.getDay());
        cursor.setDate(cursor.getDate() + 1);
      }
      const diasTexto = [...diasEnRango].sort((a, b) => a - b).map(d => DIAS_ORDEN[d]).join(', ');

      // Definición exacta de columnas estilo planilla Excel (suma = 190mm)
      const cols = [
        { key: 'fecha', label: 'FECHA', w: 32, align: 'left' as const },
        { key: 'cliente', label: 'CLIENTE', w: 66, align: 'left' as const },
        { key: 'medio', label: 'MEDIO', w: 20, align: 'center' as const },
        { key: 'monto', label: 'MONTO', w: 28, align: 'right' as const },
        { key: 'comision', label: 'COMISION BASE', w: 24, align: 'right' as const },
        { key: 'gestor', label: 'GESTOR', w: 20, align: 'center' as const },
      ];
      const colX: number[] = [];
      let cx = margin;
      cols.forEach(c => {
        colX.push(cx);
        cx += c.w;
      });

      // Encabezado estilo Planilla Excel
      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.35);
      doc.rect(margin, 10, tableWidth, 21, 'FD');

      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.text(`AUDITORIA DE ABONOS - ${(state.settings.companyName || 'ANEXO COBRANZA').toUpperCase()}`, pageWidth / 2, 17, { align: 'center' });

      // Sub-barra de periodo (estilo celdas combinadas Excel)
      doc.setDrawColor(148, 163, 184);
      doc.line(margin, 21, margin + tableWidth, 21);
      doc.setFontSize(8.5);
      doc.setTextColor(29, 78, 216);
      doc.text(diasTexto.toUpperCase(), margin + 3, 25.5);
      doc.setTextColor(22, 101, 52);
      doc.text(`PERIODO: ${formatDMYES(excelStartDate)} AL ${formatDMYES(excelEndDate)}`, pageWidth / 2, 25.5, { align: 'center' });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      doc.text(`REGISTROS: ${auditLogs.length}`, margin + tableWidth - 3, 25.5, { align: 'right' });
      doc.text(`GENERADO: ${new Date().toLocaleString()}`, pageWidth / 2, 29.5, { align: 'center' });

      const drawTableHeader = (yPos: number) => {
        const h = 8;
        doc.setFillColor(30, 41, 59);
        doc.setDrawColor(100, 116, 139);
        doc.setLineWidth(0.3);
        doc.rect(margin, yPos, tableWidth, h, 'FD');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        cols.forEach((c, i) => {
          if (i > 0) doc.line(colX[i], yPos, colX[i], yPos + h);
          const tx = c.align === 'center' ? colX[i] + c.w / 2 : c.align === 'right' ? colX[i] + c.w - 2 : colX[i] + 2;
          doc.text(c.label, tx, yPos + 5.3, { align: c.align });
        });
        return yPos + h;
      };

      let y = drawTableHeader(34);
      const rowH = 7;

      auditLogs.forEach((log, idx) => {
        if (y + rowH > 278) {
          doc.addPage();
          y = drawTableHeader(12);
        }

        const isNoPay = log.type === CollectionLogType.NO_PAGO;
        const commBase = (log.amount || 0) * (localCommissionPercent / 100);
        const gestor = (state.users.find(u => u.id === log.recordedBy)?.name || '---').toUpperCase();
        const medioPago = isNoPay ? 'No Pago' : log.isRenewal ? 'Liquid.' : log.isVirtual ? 'Transf.' : 'Efectivo';

        const logDate = new Date(log.date);
        const fechaCorta = `${formatLocalDate(logDate, state.settings.country)} ${formatLocalTime(logDate, state.settings.country)}`;
        const clientLabel = (log._clientName || '---').toUpperCase();
        const clientShort = clientLabel.length > 35 ? clientLabel.slice(0, 34) + '...' : clientLabel;
        const gestorShort = gestor.length > 10 ? gestor.slice(0, 9) + '.' : gestor;

        // Fondo zebra suave + bordes completos de celda estilo Excel
        if (idx % 2 === 1) {
          doc.setFillColor(248, 250, 252);
          doc.rect(margin, y, tableWidth, rowH, 'F');
        }
        doc.setDrawColor(148, 163, 184);
        doc.setLineWidth(0.25);
        doc.rect(margin, y, tableWidth, rowH, 'S');
        cols.forEach((_, i) => {
          if (i > 0) doc.line(colX[i], y, colX[i], y + rowH);
        });

        const ty = y + 4.7;
        doc.setFontSize(7.5);

        // Fecha
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(51, 65, 85);
        doc.text(fechaCorta, colX[0] + 2, ty);

        // Cliente
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(15, 23, 42);
        doc.text(clientShort, colX[1] + 2, ty);

        // Medio (con color)
        if (medioPago === 'Efectivo') doc.setTextColor(22, 101, 52);
        else if (medioPago === 'Transf.') doc.setTextColor(29, 78, 216);
        else if (medioPago === 'No Pago') doc.setTextColor(220, 38, 38);
        else doc.setTextColor(217, 119, 6);
        doc.text(medioPago, colX[2] + cols[2].w / 2, ty, { align: 'center' });

        // Monto
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(15, 23, 42);
        doc.text(isNoPay ? '-' : fmtPdfMoney(log.amount || 0), colX[3] + cols[3].w - 2, ty, { align: 'right' });

        // Comisión Base
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(37, 99, 235);
        doc.text(isNoPay ? '-' : fmtPdfMoney(commBase), colX[4] + cols[4].w - 2, ty, { align: 'right' });

        // Gestor
        doc.setTextColor(71, 85, 105);
        doc.text(gestorShort, colX[5] + cols[5].w / 2, ty, { align: 'center' });

        y += rowH;
      });

      // Tabla de Resumen estilo Planilla Excel (con celdas y bordes alineados a la columna MONTO)
      const activeExpenses = expenses.filter(e => e.amount > 0 || e.note);
      const summaryRowH = 7.5;
      const totalSummaryRows = 4 + activeExpenses.length + 1; // +1 encabezado "RESUMEN DE CAJA"
      const summaryTotalH = totalSummaryRows * summaryRowH;

      if (y + summaryTotalH + 8 > 285) {
        doc.addPage();
        y = 14;
      } else {
        y += 6;
      }

      const sumLabelX = colX[0];
      const sumLabelW = cols[0].w + cols[1].w + cols[2].w; // 118mm (Fecha + Cliente + Medio)
      const sumValX = colX[3];
      const sumValW = cols[3].w; // 28mm (exactamente debajo de MONTO)
      const sumBoxW = sumLabelW + sumValW; // 146mm

      // Cabecera del bloque resumen
      doc.setFillColor(30, 41, 59);
      doc.setDrawColor(100, 116, 139);
      doc.setLineWidth(0.3);
      doc.rect(sumLabelX, y, sumBoxW, summaryRowH, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(255, 255, 255);
      doc.text('RESUMEN DE LIQUIDACION Y CAJA', sumLabelX + 3, y + 5);
      doc.text('IMPORTE', sumValX + sumValW - 2, y + 5, { align: 'right' });
      doc.line(sumValX, y, sumValX, y + summaryRowH);
      y += summaryRowH;

      const drawExcelSummaryRow = (
        label: string,
        value: string,
        textColor: [number, number, number] = [15, 23, 42],
        fillColor: [number, number, number] | null = null,
        bold: boolean = true
      ) => {
        if (fillColor) {
          doc.setFillColor(fillColor[0], fillColor[1], fillColor[2]);
          doc.rect(sumLabelX, y, sumBoxW, summaryRowH, 'F');
        }
        doc.setDrawColor(148, 163, 184);
        doc.setLineWidth(0.25);
        doc.rect(sumLabelX, y, sumBoxW, summaryRowH, 'S');
        doc.line(sumValX, y, sumValX, y + summaryRowH);

        doc.setFont('helvetica', bold ? 'bold' : 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(textColor[0], textColor[1], textColor[2]);
        doc.text(label, sumLabelX + 3, y + 5);
        doc.text(value, sumValX + sumValW - 2, y + 5, { align: 'right' });
        y += summaryRowH;
      };

      drawExcelSummaryRow('Recaudo Bruto', fmtPdfMoney(totalCollectedInRange), [15, 23, 42], [255, 255, 255], true);
      drawExcelSummaryRow('Base / Sencillo', fmtPdfMoney(sencilloAmount), [51, 65, 85], [248, 250, 252], false);
      activeExpenses.forEach((gasto, gi) => {
        const gastoLabel = gasto.note ? gasto.note : `Gasto ${gi + 1}`;
        drawExcelSummaryRow(gastoLabel, `- ${fmtPdfMoney(gasto.amount || 0)}`, [220, 38, 38], [254, 242, 242], true);
      });
      drawExcelSummaryRow(
        'Total a Rendir',
        fmtPdfMoney(totalCollectedInRange + sencilloAmount - totalExpenseAmount),
        [22, 101, 52],
        [220, 252, 231],
        true
      );
      drawExcelSummaryRow(
        'Total Liquidacion',
        fmtPdfMoney(finalCommissionValue),
        [29, 78, 216],
        [219, 234, 254],
        true
      );

      const fileName = `Auditoria_Abonos_${excelStartDate}_al_${excelEndDate}.pdf`;
      await saveAndOpenPDF(doc, fileName);
    } catch (error) {
      console.error('Error generando PDF de auditoría:', error);
      alert('No se pudo generar el PDF de auditoría.');
    } finally {
      setIsGeneratingAuditPDF(false);
    }
  };

  const handleExportExcel = async () => {
    if (isGeneratingExcel || !excelLogs.length) return;
    setIsGeneratingExcel(true);

    try {
      // Create a new workbook
      const XLSX = await import('xlsx-js-style');
      const wb = XLSX.utils.book_new();

      // Define standard border
      const borderAll = {
        top: { style: "thin", color: { auto: 1 } },
        bottom: { style: "thin", color: { auto: 1 } },
        left: { style: "thin", color: { auto: 1 } },
        right: { style: "thin", color: { auto: 1 } }
      };

      // Define headers style
      const headerStyle = {
        font: { bold: true, name: 'Aptos Narrow', sz: 12 },
        border: borderAll,
        alignment: { vertical: "center", horizontal: "center" }
      };

      // Base Data Construction
      const wsData: any[][] = [];

      // Row 1: Title
      wsData.push([{
        v: `AUDITORÍA DE ABONOS - ${state.settings.companyName || 'ANEXO COBRANZA'}`,
        t: "s",
        s: { font: { bold: true, name: 'Aptos Narrow', sz: 16 }, alignment: { vertical: "center", horizontal: "center" } }
      }, "", "", "", "", ""]);

      // Row 2: Empty
      wsData.push([]);

      // Row 3: Period (with day names before "Periodo")
      const DIAS_ORDEN = ['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'];
      const periodoStart = new Date(excelStartDate + 'T00:00:00');
      const periodoEnd   = new Date(excelEndDate   + 'T23:59:59');
      const diasEnRango = new Set<number>();
      const cursor = new Date(periodoStart);
      while (cursor <= periodoEnd) {
        diasEnRango.add(cursor.getDay());
        cursor.setDate(cursor.getDate() + 1);
      }
      // Sort by weekday order (Sun=0..Sat=6) and join
      const diasTexto = [...diasEnRango]
        .sort((a, b) => a - b)
        .map(d => DIAS_ORDEN[d])
        .join(', ');
      const MESES_ES = ['ENERO','FEBRERO','MARZO','ABRIL','MAYO','JUNIO','JULIO','AGOSTO','SEPTIEMBRE','OCTUBRE','NOVIEMBRE','DICIEMBRE'];
      const formatDMYES = (isoDate: string) => {
        const [y, m, d] = isoDate.split('-');
        return `${parseInt(d)} ${MESES_ES[parseInt(m) - 1]} ${y}`;
      };
      const diasStyle   = { font: { bold: true, name: 'Aptos Narrow', sz: 12, color: { rgb: 'FF1D4ED8' } }, alignment: { vertical: "center", horizontal: "center" } };
      const periodoStyle = { font: { bold: true, name: 'Aptos Narrow', sz: 11, color: { rgb: 'FF166534' } }, alignment: { vertical: "center", horizontal: "center" } };
      wsData.push([
        { v: diasTexto.toUpperCase(), t: "s", s: diasStyle },
        { v: `PERIODO: ${formatDMYES(excelStartDate)} AL ${formatDMYES(excelEndDate)}`, t: "s", s: periodoStyle },
        "", "", "", ""
      ]);

      // Row 4: Empty
      wsData.push([]);

      // Row 5: Headers
      wsData.push([
        { v: "Fecha", t: "s", s: headerStyle },
        { v: "Cliente", t: "s", s: headerStyle },
        { v: "Medio", t: "s", s: headerStyle },
        { v: "Monto", t: "s", s: headerStyle },
        { v: "Comisión Base", t: "s", s: headerStyle },
        { v: "Gestor", t: "s", s: headerStyle }
      ]);

      // Add Data Rows
      auditLogs.forEach(log => {
        const isNoPay = log.type === CollectionLogType.NO_PAGO;
        const commBase = (log.amount || 0) * (localCommissionPercent / 100);
        const gestor = state.users.find(u => u.id === log.recordedBy)?.name || '---';
        const medioPago = isNoPay ? 'No Pago' : log.isRenewal ? 'Liquid.' : log.isVirtual ? 'Transf.' : 'Efectivo';

        let fontColor = "FF000000"; // Black
        if (medioPago === 'Efectivo') fontColor = "FF166534"; // Green
        else if (medioPago === 'Transf.') fontColor = "FF1D4ED8"; // Blue
        else if (medioPago === 'No Pago') fontColor = "FFDC2626"; // Red
        else if (medioPago === 'Liquid.') fontColor = "FFD97706"; // Amber

        const baseStyle = {
          font: { color: { rgb: fontColor }, name: 'Aptos Narrow', sz: 11, bold: false },
          border: borderAll,
          alignment: { vertical: "center", horizontal: "left" }
        };

        const fechaStyle = { ...baseStyle, alignment: { vertical: "center", horizontal: "left" } };
        const clienteStyle = { ...baseStyle, font: { ...baseStyle.font, bold: true }, alignment: { vertical: "center", horizontal: "left" } };
        const medioStyle = { ...baseStyle, font: { ...baseStyle.font, bold: true }, alignment: { vertical: "center", horizontal: "center" } };
        const montoStyle = { ...baseStyle, numFmt: '#,##0.00', alignment: { vertical: "center", horizontal: "right" } };
        const gestorStyle = { ...baseStyle, alignment: { vertical: "center", horizontal: "center" } };

        const DIAS_ES = ['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'];
        const logDate = new Date(log.date);
        const diaSemana = DIAS_ES[logDate.getDay()];
        const fechaFormateada = `${diaSemana} ${logDate.toLocaleString()}`;

        wsData.push([
          { v: fechaFormateada, t: "s", s: fechaStyle },
          { v: log._clientName, t: "s", s: clienteStyle },
          { v: medioPago, t: "s", s: medioStyle },
          { v: isNoPay ? '-' : (log.amount || 0), t: isNoPay ? "s" : "n", s: isNoPay ? medioStyle : montoStyle },
          { v: isNoPay ? '-' : commBase, t: isNoPay ? "s" : "n", s: isNoPay ? medioStyle : montoStyle },
          { v: gestor.toUpperCase(), t: "s", s: gestorStyle }
        ]);
      });

      // Add Summary
      wsData.push([]);

      const summaryRow1Idx = wsData.length;
      const summaryLabelStyle = { font: { bold: true, name: 'Aptos Narrow', sz: 12 }, border: borderAll, alignment: { vertical: "center", horizontal: "left" } };
      const summaryMoneyStyle = { font: { bold: true, name: 'Aptos Narrow', sz: 12 }, border: borderAll, numFmt: '#,##0.00', alignment: { vertical: "center", horizontal: "right" } };
      const emptyBorderStyle = { border: borderAll };

      wsData.push([
        { v: 'Recaudo Bruto:', t: "s", s: summaryLabelStyle },
        { v: "", t: "s", s: emptyBorderStyle },
        { v: "", t: "s", s: emptyBorderStyle },
        { v: totalCollectedInRange, t: "n", s: summaryMoneyStyle },
        "", "" // Empty
      ]);

      const summaryRow2Idx = wsData.length;
      wsData.push([
        { v: 'Base / Sencillo:', t: "s", s: summaryLabelStyle },
        { v: "", t: "s", s: emptyBorderStyle },
        { v: "", t: "s", s: emptyBorderStyle },
        { v: sencilloAmount, t: "n", s: summaryMoneyStyle },
        "", "" // Empty
      ]);

      // Generar una fila roja por cada gasto
      expenses.filter(e => e.amount > 0 || e.note).forEach((gasto, gi) => {
        const gastoLabelStyle = { font: { bold: true, name: 'Aptos Narrow', sz: 12, color: { rgb: "FFFF0000" } }, border: borderAll, alignment: { vertical: "center", horizontal: "left" } };
        const gastoMoneyStyle = { font: { bold: true, name: 'Aptos Narrow', sz: 12, color: { rgb: "FFFF0000" } }, border: borderAll, numFmt: '#,##0.00', alignment: { vertical: "center", horizontal: "right" } };
        const gastoLabel = gasto.note ? gasto.note : `Gasto ${gi + 1}`;
        wsData.push([
          { v: gastoLabel, t: "s", s: gastoLabelStyle },
          { v: "", t: "s", s: emptyBorderStyle },
          { v: "", t: "s", s: emptyBorderStyle },
          { v: gasto.amount, t: "n", s: gastoMoneyStyle },
          "", ""
        ]);
      });

      const summaryRow4Idx = wsData.length;
      const rendirLabelStyle = { font: { bold: true, name: 'Aptos Narrow', sz: 12, color: { rgb: "FF00B050" } }, border: borderAll, alignment: { vertical: "center", horizontal: "left" } };
      const rendirMoneyStyle = { font: { bold: true, name: 'Aptos Narrow', sz: 12, color: { rgb: "FF00B050" } }, border: borderAll, numFmt: '#,##0.00', alignment: { vertical: "center", horizontal: "right" } };
      wsData.push([
        { v: 'Total a Rendir:', t: "s", s: rendirLabelStyle },
        { v: "", t: "s", s: emptyBorderStyle },
        { v: "", t: "s", s: emptyBorderStyle },
        { v: totalCollectedInRange + sencilloAmount - totalExpenseAmount, t: "n", s: rendirMoneyStyle },
        "", "" // Empty
      ]);

      const summaryRow5Idx = wsData.length;
      wsData.push([
        { v: 'Total Liquidación:', t: "s", s: summaryLabelStyle },
        { v: "", t: "s", s: emptyBorderStyle },
        { v: "", t: "s", s: emptyBorderStyle },
        { v: finalCommissionValue, t: "n", s: summaryMoneyStyle },
        "", "" // Empty
      ]);

      // Create Worksheet
      const ws = XLSX.utils.aoa_to_sheet(wsData);


      // Merge Cells Configuration
      if (!ws['!merges']) ws['!merges'] = [];
      ws['!merges'].push({ s: { r: 0, c: 0 }, e: { r: 0, c: 5 } }); // Title Merge A1:F1
      ws['!merges'].push({ s: { r: 2, c: 1 }, e: { r: 2, c: 4 } }); // Period Merge B3:E3
      ws['!merges'].push({ s: { r: summaryRow1Idx, c: 0 }, e: { r: summaryRow1Idx, c: 2 } });
      ws['!merges'].push({ s: { r: summaryRow2Idx, c: 0 }, e: { r: summaryRow2Idx, c: 2 } });
      ws['!merges'].push({ s: { r: summaryRow4Idx, c: 0 }, e: { r: summaryRow4Idx, c: 2 } });
      ws['!merges'].push({ s: { r: summaryRow5Idx, c: 0 }, e: { r: summaryRow5Idx, c: 2 } });

      // Column Widths
      ws['!cols'] = [
        { wpx: 130 }, // Fecha
        { wpx: 250 }, // Cliente
        { wpx: 80 },  // Medio
        { wpx: 100 }, // Monto
        { wpx: 100 }, // Comision
        { wpx: 150 }  // Gestor
      ];

      XLSX.utils.book_append_sheet(wb, ws, "Auditoria");

      // Generate buffer and download
      const excelBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([excelBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const fileName = `Auditoria_Excel_${excelStartDate}_al_${excelEndDate}.xlsx`;

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(url);

    } catch (error) {
      console.error("Error generating Excel:", error);
      alert("Error al generar Excel. Revisa la consola o intenta de nuevo.");
    } finally {
      setIsGeneratingExcel(false);
    }
  };

  const handleShareLogImage = (log: CollectionLog) => {
    setSharingLog(log);
  };

  const handleExecuteShare = async () => {
    if (!sharingLog || !receiptImageRef.current) return;
    const client = (Array.isArray(state.clients) ? state.clients : []).find(c => c.id === sharingLog.clientId);
    if (!client) return;

    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
    const isMobileShareSupported = isMobile && Boolean(navigator.share && navigator.canShare);
    const phone = (client.phone || '').replace(/\D/g, '');
    const waText = encodeURIComponent(`registro`);

    // 1. Abrimos WhatsApp inmediatamente para evitar el bloqueo de ventanas emergentes (Popup Blocker)
    // Solo lo hacemos si NO estamos en móvil (ya que el móvil usa navigator.share)
    if (!isMobileShareSupported) {
      window.open(`https://wa.me/${phone}?text=${waText}`, '_blank');
    }

    setIsGeneratingImage(true);
    
    // Pequeña pausa para asegurar renderizado
    await new Promise(r => setTimeout(r, 300));

    try {
      const html2canvas = (await import('html2canvas')).default;
      const canvas = await html2canvas(receiptImageRef.current, {
        scale: 4, // HD Resolution
        backgroundColor: '#ffffff',
        useCORS: true,
        logging: false
      });

      canvas.toBlob(async (blob) => {
        if (!blob) return;
        const fileName = sharingLog.type === CollectionLogType.PAYMENT ? `Recibo_${client.name}.png` : `Notificacion_${client.name}.png`;
        
        const file = new File([blob], fileName, { type: 'image/png' });
        
        if (isMobileShareSupported) {
          try {
            await navigator.share({
              files: [file],
              text: 'registro'
            });
          } catch (err) {
            console.log("Web share cancelled or failed:", err);
            // Si el share nativo falla, al menos descargamos la imagen
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = fileName;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }
        } else {
          // 2. En Desktop ya abrimos WhatsApp arriba, así que aquí solo descargamos la imagen automáticamente en segundo plano
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = fileName;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      }, 'image/png');
    } catch (err) {
      console.error("Error generating image:", err);
    } finally {
      setIsGeneratingImage(false);
      setSharingLog(null);
    }
  };

  return (
    <div className="flex flex-col space-y-4 animate-fadeIn max-w-7xl mx-auto pb-24 px-1 md:px-0 dark-invert-panel">

      {/* HEADER */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white p-4 md:p-6 rounded-md border border-slate-100 shadow-sm">
        <div>
          <h2 className="text-xl md:text-2xl font-black text-slate-900 flex items-center gap-2 tracking-tighter uppercase">
            <i className="fa-solid fa-file-invoice-dollar text-blue-600"></i>
            {(t as any).commissionBook.title}
          </h2>
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">{(t as any).commissionBook.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          {isPowerUser && (
            <>
              <button
                onClick={() => setShowBracketModal(true)}
                className="flex-1 md:flex-none px-4 py-3 bg-blue-600 text-white rounded-md font-black text-[9px] uppercase tracking-widest shadow-lg active:scale-95 transition-all flex items-center justify-center gap-2"
              >
                <i className="fa-solid fa-gears text-black"></i> {(t as any).commissionBook.editRules}
              </button>
              <button
                onClick={() => setShowGlobalSummary(true)}
                className="flex-1 md:flex-none px-4 py-3 bg-slate-900 text-white rounded-md font-black text-[9px] uppercase tracking-widest shadow-lg active:scale-95 transition-all flex items-center justify-center gap-2"
              >
                <i className="fa-solid fa-users-gear text-black"></i> {(t as any).commissionBook.routeSummary}
              </button>
            </>
          )}
        </div>
      </div>

      {/* PANEL DE DESEMPEÑO Y CÁLCULO VISUAL */}
      {isPowerUser && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* GRÁFICO SEMANAL (DERECHA) */}
        <div className="lg:col-span-8 bg-slate-900 rounded-md p-6 shadow-xl relative overflow-hidden">
          <div className="relative z-10 flex flex-col gap-6">
            <h3 className="text-white text-[10px] font-black uppercase tracking-tighter flex items-center gap-2 border-b border-white/10 pb-2">
              <i className="fa-solid fa-chart-line text-emerald-400"></i>
              {(t as any).commissionBook.weeklyHistory}: <span className="text-emerald-400 line-clamp-1">{selectedHistoricalRoutes.includes('all') ? (t as any).commissionBook.consolidated : state.users.filter(u => selectedHistoricalRoutes.includes(u.id)).map(u => u.name.toUpperCase()).join(', ')}</span>
            </h3>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {(Array.isArray(currentViewStats.days) ? currentViewStats.days : []).map((stat, idx) => (
                <div key={idx} className="bg-white/5 border border-white/10 rounded-md p-3 flex flex-col items-center justify-center text-center">
                  <p className="text-[8px] font-black text-slate-500 uppercase mb-1">{stat.name}</p>
                  <p className={`text-sm font-black ${stat.rate < 20 ? 'text-emerald-400' : stat.rate < 35 ? 'text-yellow-400' : 'text-red-500'}`}>{Math.round(stat.rate)}%</p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* INDICADORES DE DESCUENTO (IZQUIERDA) */}
        <div className="lg:col-span-4 flex flex-col gap-4">
          <div className="bg-white p-3 rounded-md border border-slate-100 shadow-sm flex-1 flex flex-col justify-between items-center text-center relative group min-h-[140px]">
            {/* TOP: REAL MORA STATISTIC */}
            <div className="w-full border-b border-slate-100 pb-2 mb-2">
              <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest mb-1">{(t as any).commissionBook.realMora}</p>
              <p className={`text-4xl font-black ${currentViewStats.averageDelinquency > 20 ? 'text-red-500' : 'text-emerald-500'}`}>{Math.round(currentViewStats.averageDelinquency)}%</p>
            </div>

            {/* BOTTOM: EDITABLE DISCOUNT */}
            <div className="flex-1 flex flex-col justify-center w-full">
              <p className="text-[7px] font-black text-slate-400 uppercase tracking-widest mb-1">{(t as any).commissionBook.discount}</p>
              <div className="flex items-center gap-1 justify-center">
                <FastInput
                  type="number"
                  value={Math.round(effectiveMora * 100)}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setManualMoraPercent(val / 100);
                  }}
                  className={`no-spinner bg-transparent !text-6xl font-black text-center w-32 outline-none border-b-2 transition-colors p-0 leading-none ${effectiveMora > 0 ? 'text-red-600 border-red-200 focus:border-red-500' : 'text-slate-300 border-slate-200 focus:border-slate-500'}`}
                />
                <span className={`text-3xl font-black ${effectiveMora > 0 ? 'text-red-600' : 'text-slate-300'}`}>%</span>
              </div>
              <div className="mt-1 inline-block">
                <span className="text-[6px] font-black text-slate-300 uppercase px-2 py-0.5 bg-slate-50 rounded-md border border-slate-100">EDITABLE</span>
              </div>
            </div>
          </div>
          <div className="bg-blue-600 p-3 rounded-md shadow-xl flex-1 flex flex-col justify-center items-center text-center text-white relative group min-h-[140px]">
            <div className="flex-1 flex flex-col justify-center w-full">
              <p className="text-[10px] font-black text-blue-200 uppercase tracking-widest mb-2">{(t as any).commissionBook.extraIncentive}</p>

              <div className="flex items-center gap-1 justify-center">
                <FastInput
                  type="number"
                  value={Math.round(effectiveIncentive * 100)}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setManualIncentivePercent(val / 100);
                  }}
                  className="no-spinner bg-transparent !text-6xl font-black text-white text-center w-32 outline-none border-b-2 border-white/20 focus:border-white transition-colors p-0 leading-none"
                />
                <span className="text-3xl font-black text-white/80">%</span>
              </div>

              <p className="text-[7px] font-bold text-blue-300 uppercase mt-4">{(t as any).commissionBook.addToPayment}</p>
            </div>
          </div>
        </div>
      </div>

      {/* DESGLOSE DEL CÁLCULO PARA EL GERENTE */}
      <div className="bg-white p-6 rounded-md border border-slate-200 shadow-xl overflow-hidden relative">
        <div className="flex flex-col md:flex-row justify-between items-center gap-8">
          {/* Factor 1: Recaudo */}
          <div className="flex-1 text-center md:text-left space-y-1">
            <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest">{(t as any).commissionBook.formulas.grossCollection}</p>
            <p className="text-xl font-black text-slate-800 font-mono">{formatCurrency(totalCollectedInRange, state.settings)}</p>
          </div>

          <i className="fa-solid fa-xmark text-slate-300 text-xs"></i>

          {/* Factor 2: Comision % */}
          <div className="flex-1 text-center space-y-1">
            <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest">{(t as any).commissionBook.formulas.baseCommission}</p>
            <div className="flex items-center justify-center gap-2">
              <FastInput type="number" value={localCommissionPercent === 0 ? '' : localCommissionPercent} placeholder="0" onChange={(e) => {
                const val = e.target.value === '' ? 0 : Number(e.target.value);
                setLocalCommissionPercent(val);
                setCommissionPercentage(val);
              }} className="w-12 bg-slate-100 text-center font-black rounded-md py-1 text-sm outline-none focus:ring-2 focus:ring-blue-500 text-black" />
              <span className="text-sm font-black text-slate-400">%</span>
            </div>
          </div>

          <i className="fa-solid fa-equals text-slate-300 text-xs"></i>

          {/* Resultado Intermedio */}
          <div className="flex-1 text-center space-y-1 bg-slate-50 p-3 rounded-md">
            <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest">{(t as any).commissionBook.formulas.subtotal}</p>
            <p className="text-lg font-black text-blue-600 font-mono">{formatCurrency(baseCommissionValue, state.settings)}</p>
          </div>

          <i className="fa-solid fa-minus text-red-300 text-xs"></i>

          {/* Factor 3: Resta Mora */}
          <div className="flex-1 text-center space-y-1">
            <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest">{(t as any).commissionBook.formulas.moraDiscount}</p>
            <p className="text-xl font-black text-red-500">-{Math.round(effectiveMora * 100)}%</p>
          </div>

          <i className="fa-solid fa-plus text-emerald-300 text-xs"></i>

          {/* Factor 4: Suma Incentivo */}
          <div className="flex-1 text-center space-y-1">
            <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest">{(t as any).commissionBook.formulas.incentive}</p>
            <p className="text-xl font-black text-emerald-500">+{Math.round(effectiveIncentive * 100)}%</p>
          </div>

          <i className="fa-solid fa-equals text-slate-900 text-lg"></i>

          {/* PAGO FINAL */}
          <div className="flex-1 text-center md:text-right space-y-1 bg-emerald-600 text-white p-5 rounded-md shadow-xl shadow-emerald-600/20">
            <p className="text-[8px] font-black text-emerald-200 uppercase tracking-widest">{(t as any).commissionBook.formulas.finalLiquidation}</p>
            <p className="text-2xl font-black font-mono">{formatCurrency(finalCommissionValue, state.settings)}</p>
          </div>
        </div>
      </div>
        </>
      )}

      {/* SECCIÓN DE RENDICIÓN DE CAJA */}
      <div className="bg-white p-6 rounded-md border border-slate-200 shadow-xl overflow-hidden relative mt-8">
        <div className="flex flex-col md:flex-row justify-between items-center gap-8">
          
          {isPowerUser && (
            <>
              {/* Valor Recaudo */}
              <div className="flex-1 text-center space-y-1 bg-slate-800 border border-slate-600 p-4 rounded-md shadow-md">
            <p className="text-[8px] font-black text-slate-300 uppercase tracking-widest">{(t as any).commissionBook.summary.filteredCollection}</p>
            <p className="text-2xl font-black text-white font-mono">{formatCurrency(totalCollectedInRange, state.settings)}</p>
          </div>

          <i className="fa-solid fa-plus text-slate-300 text-lg"></i>

          {/* Sencillo Editable */}
          <div className="flex-1 text-center space-y-2 bg-slate-800 border border-slate-600 p-4 rounded-md shadow-md">
            <p className="text-[8px] font-black text-slate-300 uppercase tracking-widest">{(t as any).commissionBook.summary.baseSalary}</p>
            <div className="flex items-center justify-center gap-2">
              <span className="text-xl font-black text-slate-200">$</span>
              <FastInput 
                type="number" 
                value={sencilloAmount === 0 ? '' : sencilloAmount} 
                onChange={(e) => setSencilloAmount(e.target.value === '' ? 0 : Number(e.target.value))} 
                className="light-surface-input w-28 bg-slate-700 border border-slate-400 text-center font-black rounded-md py-2 text-xl outline-none focus:ring-2 focus:ring-blue-400 text-white shadow-inner" 
                placeholder="0"
              />
            </div>
          </div>

          <i className="fa-solid fa-minus text-red-300 text-lg"></i>

          {/* Gastos — tabla tipo Excel */}
          <div className="flex-1 min-w-[220px]">
            {/* Header de sección */}
            <div className="flex items-center justify-between mb-1.5">
              <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest">{(t as any).commissionBook.summary.expense}</p>
              {expenses.length < 4 && (
                <button
                  onClick={addExpense}
                  title="Agregar gasto"
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-600 text-[8px] font-black hover:bg-blue-100 transition-all"
                >
                  <i className="fa-solid fa-plus text-[7px]"></i> AGREGAR
                </button>
              )}
            </div>

            {/* Tabla */}
            <div className="rounded-md border border-slate-200 overflow-hidden shadow-sm">
              {/* Cabecera */}
              <div className="grid grid-cols-[1fr_100px_20px] bg-slate-500 text-white text-[8px] font-black uppercase tracking-wider">
                <div className="px-2 py-1.5 border-r border-slate-400">Concepto</div>
                <div className="px-2 py-1.5 text-right border-r border-slate-400">Monto</div>
                <div className="px-1 py-1.5"></div>
              </div>

              {/* Filas de gastos */}
              {expenses.map((exp, idx) => (
                <div
                  key={idx}
                  className={`grid grid-cols-[1fr_100px_20px] border-b border-slate-100 last:border-b-0 ${idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/60'}`}
                >
                  <div className="border-r border-slate-100">
                    <FastInput
                      type="text"
                      value={exp.note}
                      onChange={(e) => updateExpense(idx, 'note', e.target.value)}
                      className="w-full h-full px-2 py-1.5 text-[10px] font-semibold text-slate-700 bg-transparent outline-none placeholder-slate-300 focus:bg-blue-50/40"
                      placeholder="Observación..."
                    />
                  </div>
                  <div className="border-r border-slate-100">
                    <FastInput
                      type="number"
                      value={exp.amount === 0 ? '' : exp.amount}
                      onChange={(e) => updateExpense(idx, 'amount', e.target.value === '' ? 0 : Number(e.target.value))}
                      className="w-full h-full px-2 py-1.5 text-[10px] font-black text-blue-700 bg-transparent outline-none text-right placeholder-slate-300 focus:bg-blue-50/40 font-mono"
                      placeholder="0"
                    />
                  </div>
                  <div className="flex items-center justify-center">
                    {expenses.length > 1 ? (
                      <button onClick={() => removeExpense(idx)} className="w-4 h-4 rounded-sm bg-slate-400 text-white flex items-center justify-center text-[8px] hover:bg-slate-600 transition-all">
                        <i className="fa-solid fa-xmark"></i>
                      </button>
                    ) : (
                      <span className="w-4 h-4"></span>
                    )}
                  </div>
                </div>
              ))}

              {/* Fila total */}
              <div className="grid grid-cols-[1fr_100px_20px] bg-blue-900 text-white text-[9px] font-black">
                <div className="px-2 py-1.5 border-r border-blue-800 uppercase tracking-wider">Total Gastos</div>
                <div className="px-2 py-1.5 text-right border-r border-blue-800 font-mono">{totalExpenseAmount.toLocaleString()}</div>
                <div></div>
              </div>
            </div>
          </div>

          <i className="fa-solid fa-equals text-slate-900 text-2xl"></i>
            </>
          )}

          {/* Total a Rendir */}
          <div className="flex-1 text-center md:text-right space-y-1 bg-slate-700 border-2 border-blue-400/70 text-white p-5 rounded-md shadow-xl">
            <p className="text-[8px] font-black text-slate-200 uppercase tracking-widest">{(t as any).commissionBook.summary.totalToYield}</p>
            <p className="text-3xl font-black text-sky-300 font-mono">{formatCurrency(totalCollectedInRange + sencilloAmount - totalExpenseAmount, state.settings)}</p>
          </div>

        </div>
      </div>

      {/* FILTROS DE HISTORIAL EXCEL */}
      <div className="flex flex-col sm:flex-row items-center gap-4 bg-white p-4 rounded-md border border-slate-200 shadow-xl mt-8">
        <button onClick={() => setShowExcelModal(true)} className="w-full sm:w-auto px-6 py-4 bg-slate-700 hover:bg-slate-600 border border-slate-500 text-white rounded-md font-black text-[10px] uppercase tracking-widest shadow-xl flex items-center justify-center gap-2 active:scale-95 transition-all">
          <i className="fa-solid fa-table-list text-emerald-300"></i> {(t as any).commissionBook.buttons.viewHistoryExcel}
        </button>

        <div className="flex items-center gap-2 bg-slate-700 hover:bg-slate-600 px-4 py-3 rounded-md border border-slate-500 w-full sm:w-auto relative transition-colors">
          <i className="fa-solid fa-route text-sky-300 text-xs"></i>
          
          <div className="relative w-full cursor-pointer" onClick={() => setIsDropdownOpen(!isDropdownOpen)}>
            <div className="flex items-center justify-between text-[10px] font-black text-white uppercase tracking-widest min-w-[180px]">
              <span className="truncate max-w-[150px]">
                {selectedHistoricalRoutes.includes('all') 
                  ? (t as any).commissionBook.buttons.consolidatedBranch 
                  : state.users.filter(u => selectedHistoricalRoutes.includes(u.id)).map(u => u.name).join(', ')}
              </span>
              <i className={`fa-solid fa-chevron-down ml-2 transition-transform ${isDropdownOpen ? 'rotate-180' : ''}`}></i>
            </div>
            
            {isDropdownOpen && (
              <>
                <div className="fixed inset-0 z-[90]" onClick={(e) => { e.stopPropagation(); setIsDropdownOpen(false); }}></div>
                <div className="absolute bottom-full left-0 mb-3 w-[250px] bg-white rounded-md shadow-2xl border border-slate-200 z-[100] max-h-64 overflow-y-auto custom-scrollbar" onClick={(e) => e.stopPropagation()}>
                  <div 
                    className="px-4 py-3 border-b border-slate-100 hover:bg-slate-50 cursor-pointer flex items-center gap-3 transition-colors"
                    onClick={() => {
                      if (selectedHistoricalRoutes.includes('all')) {
                        setSelectedHistoricalRoutes([]);
                      } else {
                        setSelectedHistoricalRoutes(['all']);
                      }
                    }}
                  >
                    <div className={`w-4 h-4 rounded-md border ${selectedHistoricalRoutes.includes('all') ? 'bg-blue-600 border-blue-600' : 'border-slate-300'} flex items-center justify-center`}>
                      {selectedHistoricalRoutes.includes('all') && <i className="fa-solid fa-check text-[10px] text-white"></i>}
                    </div>
                    <span className="text-[10px] font-black text-slate-800 uppercase tracking-widest">{t.commission?.allConsolidated || "TODOS (CONSOLIDADO)"}</span>
                  </div>
                  
                  {state.users.filter(u => u.role === Role.COLLECTOR && (u.id === currentUserId || u.managedBy === currentUserId)).map(u => (
                    <div 
                      key={u.id}
                      className="px-4 py-3 hover:bg-slate-50 flex items-center justify-between gap-3 transition-colors"
                    >
                      <div 
                        className="flex items-center gap-3 cursor-pointer flex-1"
                        onClick={() => {
                          let newRoutes = selectedHistoricalRoutes.filter(id => id !== 'all');
                          if (newRoutes.includes(u.id)) {
                            newRoutes = newRoutes.filter(id => id !== u.id);
                            if (newRoutes.length === 0) newRoutes = ['all'];
                          } else {
                            newRoutes.push(u.id);
                          }
                          setSelectedHistoricalRoutes(newRoutes);
                        }}
                      >
                        <div className={`w-4 h-4 rounded-[4px] border ${(selectedHistoricalRoutes.includes('all') || selectedHistoricalRoutes.includes(u.id)) ? 'bg-blue-600 border-blue-600' : 'border-slate-300'} flex items-center justify-center`}>
                          {(selectedHistoricalRoutes.includes('all') || selectedHistoricalRoutes.includes(u.id)) && <i className="fa-solid fa-check text-[10px] text-white"></i>}
                        </div>
                        <span className="text-[10px] font-bold text-slate-700 uppercase tracking-widest truncate">{u.name}</span>
                      </div>
                      <button
                        onClick={(e) => { e.stopPropagation(); handleToggleWatchCollector(u.id); }}
                        title={isCollectorWatched(u.id) ? 'Desactivar vigilancia (se apaga 6:00 AM)' : 'Activar vigilancia: nombres en rojo'}
                        className={`relative inline-flex w-8 h-4 rounded-full transition-colors duration-300 focus:outline-none border shrink-0 ${
                          isCollectorWatched(u.id) ? 'bg-red-500 border-red-400' : 'bg-slate-200 border-slate-300'
                        }`}
                      >
                        <span className={`absolute top-[1px] left-[1px] w-[12px] h-[12px] bg-white rounded-full shadow-md transition-transform duration-300 ${
                          isCollectorWatched(u.id) ? 'translate-x-4' : 'translate-x-0'
                        }`} />
                      </button>
                    </div>
                  ))}




















                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* MODAL REGLAS DE COMISIÓN (EDITABLE) */}
      {showBracketModal && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-start pt-8 md:pt-20 justify-center z-[1300] p-4 overflow-y-auto">
          <div className="bg-white rounded-md shadow-2xl w-full max-w-md overflow-hidden animate-scaleIn border border-white/20">
            <div className="p-6 bg-slate-900 text-white flex justify-between items-center">
              <h3 className="text-lg font-black uppercase tracking-tighter">Reglas de Pago x Mora</h3>
              <button onClick={() => setShowBracketModal(false)} className="text-white/50 hover:text-white"><i className="fa-solid fa-xmark text-xl"></i></button>
            </div>
            <div className="p-8 space-y-6 bg-slate-50">
              <p className="text-[10px] font-bold text-slate-500 uppercase leading-relaxed text-center">
                Ajusta los porcentajes de cobro según la morosidad registrada en la ruta.
              </p>
              <div className="space-y-4">
                {(Array.isArray(editingBrackets) ? editingBrackets : []).map((bracket, idx) => (
                  <div key={idx} className="flex items-center gap-4 bg-white p-5 rounded-md border border-slate-200 shadow-sm relative group overflow-hidden">
                    <div className="flex-1">
                      <label className="block text-[8px] font-black text-slate-400 uppercase mb-1.5">Si la Mora es hasta:</label>
                      <div className="flex items-center gap-1.5">
                        <FastInput type="number" value={bracket.maxMora} onChange={(e) => {
                          const newB = [...editingBrackets];
                          newB[idx].maxMora = Number(e.target.value);
                          setEditingBrackets(newB);
                        }} className="w-20 bg-slate-100 text-center font-black rounded-md py-2 text-base outline-none focus:ring-2 focus:ring-blue-500 text-black shadow-inner" />
                        <span className="font-black text-black text-lg">%</span>
                      </div>
                    </div>

                    <div className="w-10 flex justify-center opacity-20">
                      <i className="fa-solid fa-arrow-right text-slate-900"></i>
                    </div>

                    <div className="flex-1">
                      <label className="block text-[8px] font-black text-slate-400 uppercase mb-1.5">Pagar el:</label>
                      <div className="flex items-center gap-1.5">
                        <FastInput type="number" value={bracket.payoutPercent} onChange={(e) => {
                          const newB = [...editingBrackets];
                          newB[idx].payoutPercent = Number(e.target.value);
                          setEditingBrackets(newB);
                        }} className="w-20 bg-emerald-50 text-emerald-700 text-center font-black rounded-md py-2 text-base outline-none focus:ring-2 focus:ring-emerald-500 text-black shadow-inner" />
                        <span className="font-black text-black text-lg">%</span>
                      </div>
                    </div>
                    <div className="absolute top-0 right-0 p-1 opacity-10"><span className="text-[6px] font-black uppercase text-slate-900">Nivel {idx + 1}</span></div>
                  </div>
                ))}
              </div>
              <div className="p-4 bg-amber-50 rounded-md border border-amber-100">
                <p className="text-[8px] font-black text-amber-700 uppercase leading-relaxed">
                  <i className="fa-solid fa-circle-info mr-1"></i>
                  Ejemplo: Si mora es 25% (Rango 30), el cobrador recibe el 80% de su comisión total calculada.
                </p>
              </div>
              <button onClick={handleSaveBrackets} className="w-full py-5 bg-slate-900 text-white rounded-md font-black uppercase text-xs tracking-widest shadow-xl active:scale-95 transition-all">
                GUARDAR CONFIGURACIÓN PERSONALIZADA
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL HISTORIAL EXCEL / AUDITORÍA */}
      {showExcelModal && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-start pt-8 md:pt-16 justify-center z-[1250] p-0 md:p-4 animate-fadeIn overflow-y-auto">
          <div className="bg-white w-full md:rounded-md shadow-2xl flex flex-col border border-white/20">
            <div className="p-3 md:p-6 bg-slate-900 text-white flex flex-col gap-3 md:gap-4 shrink-0 sticky top-0 z-20">
              <div className="flex justify-between items-center gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm md:text-lg font-black uppercase tracking-tighter truncate">{(t as any).commissionBook?.auditModal?.title || 'Auditoría Histórica de Abonos'}</h3>
                </div>
                <button onClick={() => setShowExcelModal(false)} className="w-9 h-9 md:w-10 md:h-10 shrink-0 bg-red-600/80 hover:bg-red-600 text-white rounded-md flex items-center justify-center shadow-md"><i className="fa-solid fa-xmark text-base"></i></button>
              </div>
              <div className="flex flex-col lg:flex-row gap-3">
                <div className="grid grid-cols-2 gap-2 bg-white/5 p-2 rounded-md">
                  <MiniDatePicker value={excelStartDate} onChange={setExcelStartDate} label="Desde" />
                  <MiniDatePicker value={excelEndDate} onChange={setExcelEndDate} label="Hasta" />
                </div>
                <div className="flex gap-2 overflow-x-auto no-scrollbar">
                  {(['all', 'cash', 'virtual', 'renewal', 'nopay'] as const).map(f => {
                    const isAll = f === 'all';
                    const isActive = isAll
                      ? paymentTypeFilter === 'all'
                      : paymentTypeFilter !== 'all' && paymentTypeFilter.has(f);
                    const isMultiMode = paymentTypeFilter !== 'all' && (paymentTypeFilter as Set<string>).size > 1;
                    const label = f === 'all' ? ((t as any).commissionBook?.auditModal?.filters?.all || 'Todo')
                      : f === 'cash' ? ((t as any).commissionBook?.auditModal?.filters?.cash || 'Efectivo')
                      : f === 'virtual' ? ((t as any).commissionBook?.auditModal?.filters?.transfer || 'Transf.')
                      : f === 'renewal' ? ((t as any).commissionBook?.auditModal?.filters?.liquidation || 'Liquid.')
                      : ((t as any).commissionBook?.auditModal?.filters?.noPay || 'No Pago');

                    const handleFilterClick = () => {
                      if (isAll) {
                        // Siempre limpia al clickear "Todo"
                        clearTimeout(filterClickTimers.current[f]);
                        setPaymentTypeFilter('all');
                        return;
                      }

                      if (filterClickTimers.current[f]) {
                        // *** DOBLE CLIC: agrega/quita del conjunto ***
                        clearTimeout(filterClickTimers.current[f]);
                        delete filterClickTimers.current[f];
                        setPaymentTypeFilter(prev => {
                          const current = prev === 'all' ? new Set<string>() : new Set(prev as Set<string>);
                          if (current.has(f)) {
                            current.delete(f);
                          } else {
                            current.add(f);
                          }
                          return current.size === 0 ? 'all' : current;
                        });
                      } else {
                        // *** PRIMER CLIC: espera para ver si hay segundo clic ***
                        filterClickTimers.current[f] = setTimeout(() => {
                          delete filterClickTimers.current[f];
                          // Un solo clic: selección exclusiva
                          setPaymentTypeFilter(new Set([f]));
                        }, 280);
                      }
                    };

                    return (
                      <button
                        key={f}
                        onClick={handleFilterClick}
                        title={isAll ? 'Ver todo' : `1 clic: solo ${label} | 2 clics: sumar a selección`}
                        className={`relative px-3 py-1.5 rounded-md text-[8px] font-black uppercase whitespace-nowrap transition-all
                          ${isActive
                            ? isMultiMode && !isAll
                              ? 'bg-purple-600 text-white ring-2 ring-purple-400 ring-offset-1 ring-offset-slate-900'
                              : 'bg-blue-600 text-white'
                            : 'bg-slate-800 text-slate-400 hover:bg-slate-700'}`}
                      >
                        {label}
                        {isActive && isMultiMode && !isAll && (
                          <span className="absolute -top-1 -right-1 w-3 h-3 bg-purple-400 rounded-full flex items-center justify-center text-[5px] text-white font-black">+</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex-1 overflow-auto bg-white custom-scrollbar" ref={auditTableRef}>
              <table className="w-full text-left border-collapse min-w-[1000px]">
                <thead className="sticky top-0 bg-slate-100 z-10">
                  <tr className="text-[9px] font-black text-slate-500 uppercase border-b border-slate-200">
                    <th className="px-5 py-4">{(t as any).commissionBook?.auditModal?.table?.date || 'Fecha'}</th>
                    <th className="px-5 py-4">{(t as any).commissionBook?.auditModal?.table?.client || 'Cliente'}</th>
                    <th className="px-5 py-4 text-center">OBS.</th>

                    <th className="px-5 py-4 text-center">{(t as any).commissionBook?.auditModal?.table?.method || 'Medio'}</th>
                    <th className="px-5 py-4 text-right">{(t as any).commissionBook?.auditModal?.table?.amount || 'Monto'}</th>
                    <th className="px-5 py-4 text-right text-blue-600">{(t as any).commissionBook?.auditModal?.table?.baseCommission || 'Comisión Base'}</th>
                    <th className="px-5 py-4 text-center">{(t as any).commissionBook?.auditModal?.table?.manager || 'Gestor'}</th>
                    <th className="px-5 py-4 text-center no-print">{(t as any).commissionBook?.auditModal?.table?.actions || 'Acciones'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(Array.isArray(auditLogs) ? auditLogs : []).map((log) => {
                    const isNoPay = log.type === CollectionLogType.NO_PAGO;
                    const comm = (log.amount || 0) * (localCommissionPercent / 100);
                    return (
                      <tr key={log.id} className="hover:bg-slate-50 transition-colors text-[11px] font-bold">
                        <td className="px-5 py-3 whitespace-nowrap uppercase">{formatLocalDate(log.date, state.settings.country, {}, state.settings.language)} <span className="text-[8px] text-slate-400 ml-1">{formatLocalTime(log.date, state.settings.country, {}, state.settings.language)}</span></td>
                        <td className={`px-5 py-3 uppercase font-black ${log.isWatched ? "text-red-600" : "text-black"}`}>{log._clientName}</td>
                        <td className="px-5 py-3 text-[10px] text-slate-500 font-bold whitespace-normal max-w-[150px] text-center">
                          {isNoPay && log.notes ? log.notes : '-'}
                        </td>

                        <td className="px-5 py-3 text-center">
                          {log.isVirtual && !isNoPay ? (
                            isPowerUser ? (
                              <button
                                onClick={() => toggleLikeLog(log.id)}
                                title={likedLogs[log.id] ? 'Confirmado — Click para desmarcar' : 'Sin confirmar — Click para confirmar'}
                                className={`px-2 py-0.5 rounded text-[7px] font-black uppercase transition-all duration-200 cursor-pointer border ${likedLogs[log.id] ? 'bg-blue-100 text-blue-700 border-blue-300 hover:bg-blue-200' : 'bg-red-600 text-white border-red-500 hover:bg-red-700 shadow-[0_2px_6px_rgba(239,68,68,0.4)]'}`}
                              >
                                {(t as any).commissionBook?.auditModal?.filters?.transfer || 'Transf.'}
                              </button>
                            ) : (
                              <span className={`px-2 py-0.5 rounded text-[7px] font-black uppercase ${likedLogs[log.id] ? 'bg-blue-100 text-blue-700' : 'bg-red-600 text-white'}`}>
                                {(t as any).commissionBook?.auditModal?.filters?.transfer || 'Transf.'}
                              </span>
                            )
                          ) : (
                            <span className={`px-2 py-0.5 rounded text-[7px] font-black uppercase ${isNoPay ? 'bg-red-600 text-white' : log.isRenewal ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}>
                              {isNoPay ? ((t as any).commissionBook?.auditModal?.filters?.noPay || 'No Pago') : log.isRenewal ? ((t as any).commissionBook?.auditModal?.filters?.liquidation || 'Liquid.') : ((t as any).commissionBook?.auditModal?.filters?.cash || 'Efectivo')}
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-3 text-right font-mono font-black text-black">{isNoPay ? '-' : formatRawNumber(log.amount || 0, state.settings)}</td>
                        <td className="px-5 py-3 text-right font-mono font-black text-blue-600 bg-blue-50/20">{isNoPay ? '-' : formatRawNumber(comm, state.settings)}</td>
                        <td className="px-5 py-3 text-center uppercase text-[9px] text-black">{state.users.find(u => u.id === log.recordedBy)?.name || '---'}</td>
                        <td className="px-5 py-3 no-print">
                          <div className="flex justify-center gap-1">
                            <button
                              onClick={() => handleShareLogImage(log)}
                              className={`w-8 h-8 rounded-md bg-blue-50 text-blue-600 flex items-center justify-center shadow-sm active:scale-90 transition-all hover:bg-blue-600 hover:text-white`}
                            >
                              <i className="fa-solid fa-image"></i>
                            </button>
                            {isPowerUser && (
                              <button onClick={() => deleteCollectionLog?.(log.id)} className="w-8 h-8 rounded-md bg-red-50 text-red-600 flex items-center justify-center shadow-sm"><i className="fa-solid fa-trash"></i></button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="p-6 bg-slate-900 text-white flex flex-col md:flex-row justify-between items-center gap-6">
              <div className="flex flex-wrap gap-6 text-center md:text-left">
                <div><p className="text-[8px] font-black text-slate-500 uppercase">{(t as any).commissionBook?.auditModal?.metrics?.grossCollection || 'Recaudo Bruto'}</p><p className="text-xl font-black font-mono">{formatCurrency(totalCollectedInRange, state.settings)}</p></div>
                <div className="border-x border-white/10 px-6"><p className="text-[8px] font-black text-slate-500 uppercase">{(t as any).commissionBook?.auditModal?.metrics?.routeEfficiency || 'Eficiencia Ruta'}</p><p className="text-xl font-black text-emerald-400">{Math.round(effectiveIncentive * 100)}%</p></div>
                <div><p className="text-[8px] font-black text-slate-500 uppercase">{(t as any).commissionBook?.auditModal?.metrics?.totalToRenew || 'Total a Renovar'}</p><p className="text-2xl font-black text-blue-400 font-mono">{formatCurrency(finalCommissionValue, state.settings)}</p></div>
              </div>
              <div className="flex gap-2 w-full md:w-auto">
                <button
                  onClick={handleExportAuditPDF}
                  disabled={isGeneratingAuditPDF || !auditLogs.length}
                  className={`flex md:hidden px-6 py-3 bg-rose-600 hover:bg-rose-500 text-white rounded-md font-black text-[10px] uppercase tracking-widest shadow-xl active:scale-95 transition-all items-center justify-center gap-2.5 w-full ${(isGeneratingAuditPDF || !auditLogs.length) ? 'opacity-50 cursor-wait' : ''}`}
                >
                  {isGeneratingAuditPDF ? <i className="fa-solid fa-spinner animate-spin"></i> : <i className="fa-solid fa-file-pdf text-lg"></i>} EXPORTAR PDF
                </button>
                <button
                  onClick={handleExportExcel}
                  disabled={isGeneratingExcel}
                  className={`hidden md:flex px-8 py-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-md font-black text-[10px] uppercase tracking-widest shadow-xl active:scale-95 transition-all items-center justify-center gap-3 w-full md:w-auto ${isGeneratingExcel ? 'opacity-50 cursor-wait' : ''}`}
                >
                  {isGeneratingExcel ? <i className="fa-solid fa-spinner animate-spin"></i> : <i className="fa-solid fa-file-excel text-lg"></i>} {(t as any).commissionBook?.auditModal?.exportExcelBtn || 'EXPORTAR EXCEL'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE VISTA PREVIA Y ENVÍO DE IMAGEN */}
      {sharingLog && (() => {
        const client = (Array.isArray(state.clients) ? state.clients : []).find(c => c.id === sharingLog.clientId);
        const loan = (Array.isArray(state.loans) ? state.loans : []).find(l => l.id === sharingLog.loanId);
        if (!client || !loan) return null;

          const isNoPay = sharingLog.type === CollectionLogType.NO_PAGO;
          const installments = Array.isArray(loan.installments) ? loan.installments : [];
          const totalPaid = calculateTotalPaidFromLogs(loan, state.collectionLogs);
          const balance = loan.totalAmount - totalPaid;
          const settingsToUse = sharingLog.companySnapshot || state.settings;
          const daysOverdue = getDaysOverdue(loan, settingsToUse, totalPaid);
          const paidInstallments = installments.filter(i => i.status === PaymentStatus.PAID).length;

        return (
          <div className="fixed inset-0 bg-slate-900/80 z-[9999] flex flex-col items-center justify-start p-4 md:p-10 overflow-y-auto animate-fadeIn backdrop-blur-sm custom-scrollbar">
            <div className="w-full max-w-[650px] mx-auto flex flex-col items-center">
              
              <button 
                onClick={(e) => { e.stopPropagation(); setSharingLog(null); }}
                disabled={isGeneratingImage}
                className="bg-red-500/20 text-red-100 hover:bg-red-500 hover:text-white border border-red-500/30 px-6 py-3 rounded-full mb-6 flex items-center gap-3 shadow-xl transition-all disabled:opacity-50 cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-xl"></i>
                <span className="text-xs md:text-sm font-black uppercase tracking-widest">Cancelar y Cerrar</span>
              </button>

              <div 
                className={`relative w-full transition-all duration-300 h-[450px] sm:h-[550px] md:h-[650px] lg:h-[700px] ${isGeneratingImage ? 'opacity-50 pointer-events-none' : 'cursor-pointer hover:scale-[1.02] active:scale-95 group'}`}
                onClick={handleExecuteShare}
              >
                {/* Contenedor absoluto que escala el ticket sin romper el layout */}
                <div className="absolute top-0 left-1/2 -translate-x-1/2 origin-top scale-[0.45] sm:scale-[0.55] md:scale-[0.65] lg:scale-[0.7] transition-transform">
                  
                  {/* Overlay on hover */}
                  <div className="absolute inset-0 bg-emerald-500/10 opacity-0 group-hover:opacity-100 transition-opacity z-10 flex items-center justify-center rounded-xl">
                     <div className="bg-emerald-600 text-white rounded-full w-20 h-20 flex flex-col items-center justify-center shadow-2xl transform scale-50 group-hover:scale-100 transition-transform duration-300">
                        <i className="fa-solid fa-paper-plane text-2xl mb-1"></i>
                        <span className="font-black text-[9px] uppercase tracking-widest">ENVIAR</span>
                     </div>
                  </div>
                  
                  {isGeneratingImage && (
                    <div className="absolute inset-0 bg-white/80 z-20 flex flex-col items-center justify-center rounded-xl">
                      <i className="fa-solid fa-spinner animate-spin text-4xl text-emerald-600 mb-4"></i>
                      <span className="font-black uppercase tracking-widest text-emerald-800 text-sm">Generando...</span>
                    </div>
                  )}

                  {/* El Ticket (Sin transformaciones directas) */}
                  <div ref={receiptImageRef} className={`w-[600px] bg-white border-[12px] ${isNoPay ? 'border-red-600' : 'border-emerald-600'} rounded-xl p-8 font-sans shadow-2xl`}>
                    {/* Header Card */}
              <div className="bg-red-600 rounded-md p-8 text-center text-white mb-10 shadow-lg">
                <h1 className="text-5xl font-black uppercase tracking-tighter mb-1">{settingsToUse.companyName || 'ANEXO COBRO'}</h1>
                <p className="text-lg font-bold opacity-90 uppercase tracking-widest">
                  {isNoPay ? ((t as any).receiptImage?.visitNotification || 'NOTIFICACIÓN DE VISITA (MORA)') : ((t as any).receiptImage?.officialReceipt || 'COMPROBANTE OFICIAL DE PAGO')}
                </p>
              </div>

              {/* Data Section */}
              <div className="space-y-8 px-4">
                <div className="border-b-2 border-slate-100 pb-6">
                  <p className="text-slate-400 text-xs font-black uppercase tracking-widest mb-2">{(t as any).receiptImage?.clientTitular || 'CLIENTE / TITULAR'}</p>
                  <h2 className="text-4xl font-black text-slate-900 uppercase tracking-tight leading-normal py-4 break-words">{client.name}</h2>
                </div>

                <div className="grid grid-cols-2 gap-10">
                   <div>
                    <p className="text-slate-400 text-xs font-black uppercase tracking-widest mb-1">{(t as any).receiptImage?.date || 'FECHA'}</p>
                    <p className="text-3xl font-black text-slate-900">{formatLocalDate(sharingLog.date, settingsToUse.country, {}, state.settings.language)}</p>
                  </div>
                  <div>
                    <p className="text-slate-400 text-xs font-black uppercase tracking-widest mb-1">{(t as any).receiptImage?.time || 'HORA'}</p>
                    <p className="text-3xl font-black text-slate-900">{formatLocalTime(sharingLog.date, settingsToUse.country, {}, state.settings.language)}</p>
                  </div>
                </div>

                {/* Status Box */}
                <div className={`rounded-md p-10 text-center border-2 ${isNoPay ? 'bg-red-50 border-red-100' : 'bg-emerald-50 border-emerald-100'}`}>
                  <p className={`text-xs font-black uppercase tracking-widest mb-2 ${isNoPay ? 'text-red-500' : 'text-emerald-600'}`}>
                    {(t as any).receiptImage?.statusRegistered || 'ESTADO REGISTRADO'}
                  </p>
                  <h3 className={`text-5xl font-black uppercase tracking-tighter mb-2 ${isNoPay ? 'text-red-700' : 'text-emerald-700'}`}>
                    {isNoPay ? ((t as any).receiptImage?.noPaymentToday || 'SIN ABONO HOY') : ((t as any).receiptImage?.paymentRegistered || 'PAGO REGISTRADO')}
                  </h3>
                  <p className={`text-xs font-bold uppercase italic ${isNoPay ? 'text-red-400' : 'text-emerald-500'}`}>
                    {isNoPay ? ((t as any).receiptImage?.pleaseContactAdmin || 'FAVOR COMUNICARSE CON ADMINISTRACIÓN') : ((t as any).receiptImage?.thanksForPunctuality || '¡GRACIAS POR SU PUNTUALIDAD!')}
                  </p>
                </div>

                {/* Metrics Box */}
                <div className="bg-slate-50 rounded-md p-8 space-y-4 border border-slate-200">
                  <div className="flex justify-between items-center">
                    <p className="text-sm font-black text-slate-500 uppercase tracking-widest">{(t as any).receiptImage?.remainingBalance || 'SALDO RESTANTE:'}</p>
                    <p className="text-3xl font-black text-red-600 font-mono">{formatCurrency(balance, settingsToUse)}</p>
                  </div>
                  <div className="flex justify-between items-center border-t border-slate-200 pt-4">
                    <p className="text-sm font-black text-slate-500 uppercase tracking-widest">{(t as any).receiptImage?.daysOverdue || 'DÍAS EN MORA:'}</p>
                    <p className="text-3xl font-black text-slate-900">{daysOverdue} {(t as any).receiptImage?.days || 'días'}</p>
                  </div>
                  <div className="flex justify-between items-center border-t border-slate-200 pt-4">
                    <p className="text-sm font-black text-slate-500 uppercase tracking-widest">{(t as any).receiptImage?.installmentsPaid || 'CUOTAS PAGADAS:'}</p>
                    <p className="text-3xl font-black text-slate-900">{paidInstallments} / {loan.totalInstallments}</p>
                  </div>
                </div>

                {/* Footer Image Content */}
                <div className="text-center pt-8 border-t-2 border-dashed border-slate-200 space-y-4">
                  <p className="text-slate-400 font-black text-[10px] uppercase tracking-[0.2em] leading-relaxed">
                    EVITE EL REPORTE NEGATIVO EN CENTRALES.<br />
                    {(t as any).receiptImage?.autoGenerated || 'DOCUMENTO GENERADO POR SISTEMA AUTOMATIZADO'}.<br />
                    SOPORTE: {settingsToUse.contactPhone || 'NO ASIGNADO'}
                  </p>
                  <div className="w-12 h-12 bg-slate-200 rounded-md flex items-center justify-center mx-auto">
                    <i className="fa-solid fa-circle-exclamation text-slate-400 text-2xl"></i>
                  </div>
                </div>
              </div>
            </div>
          </div>
          </div>


        </div>
      </div>
    );
  })()}

      {/* RESUMEN GLOBAL RUTAS (SI ES MANAGER/ADMIN) */}
      {showGlobalSummary && (() => {
        let totalMonthly = 0;
        let totalWeekly = 0;
        (Array.isArray(allCollectorsSummary) ? allCollectorsSummary : []).forEach(({ user }) => {
           if (user.payConfig) {
              if (user.payConfig.scheme === 'monthly') totalMonthly += (user.payConfig.monthly || 0);
              if (user.payConfig.scheme === 'weekly') totalWeekly += (user.payConfig.weekly || 0);
           }
        });

        return (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-start pt-8 md:pt-20 justify-center z-[1200] p-4 overflow-y-auto">
          <div className="bg-white w-full max-w-5xl rounded-md shadow-2xl flex flex-col overflow-hidden animate-scaleIn">
            <div className="p-6 md:p-8 bg-slate-900 text-white flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <h3 className="text-xl font-black uppercase tracking-tighter">{(t as any).commissionBook?.comparison?.title || 'Comparativa de Desempeño'}</h3>
              <div className="flex items-center gap-4 flex-wrap">
                {(totalMonthly > 0 || totalWeekly > 0) && (
                  <div className="flex items-center gap-3 bg-white/10 border border-white/20 px-4 py-2 rounded-md">
                    <i className="fa-solid fa-wallet text-emerald-400"></i>
                    {totalMonthly > 0 && (
                      <div className="flex flex-col">
                        <span className="text-[8px] font-black uppercase text-slate-400 tracking-widest leading-none mb-1">Nómina Mensual</span>
                        <span className="text-[13px] font-mono font-black text-emerald-400 leading-none">{formatCurrency(totalMonthly, state.settings)}</span>
                      </div>
                    )}
                    {totalMonthly > 0 && totalWeekly > 0 && <div className="w-px h-6 bg-white/20 mx-1"></div>}
                    {totalWeekly > 0 && (
                      <div className="flex flex-col">
                        <span className="text-[8px] font-black uppercase text-slate-400 tracking-widest leading-none mb-1">Nómina Semanal</span>
                        <span className="text-[13px] font-mono font-black text-blue-400 leading-none">{formatCurrency(totalWeekly, state.settings)}</span>
                      </div>
                    )}
                  </div>
                )}
                <button onClick={() => setShowGlobalSummary(false)} className="w-10 h-10 bg-white/10 rounded-md flex items-center justify-center hover:bg-white/20 transition-colors shrink-0"><i className="fa-solid fa-xmark"></i></button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-6 md:p-8 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 bg-slate-800">
              {(Array.isArray(allCollectorsSummary) ? allCollectorsSummary : []).map(({ user, stats }) => {
                let savedPayConfig = user.payConfig;
                
                let payDisplay = '0';
                if (savedPayConfig) {
                  if (savedPayConfig.scheme === 'percent') {
                     payDisplay = `${savedPayConfig.pct}% COMISIÓN`;
                  } else if (savedPayConfig.scheme === 'weekly') {
                     payDisplay = `${formatCurrency(savedPayConfig.weekly || 0, state.settings)} SEMANAL`;
                  } else if (savedPayConfig.scheme === 'monthly') {
                     payDisplay = `${formatCurrency(savedPayConfig.monthly || 0, state.settings)} MENSUAL`;
                  }
                }

                return (
                <div key={user.id} className="bg-slate-900 p-6 rounded-md border border-slate-700 shadow-lg space-y-4 hover:shadow-2xl transition-all flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-3 mb-4">
                      <div className="w-12 h-12 bg-slate-800 rounded-md flex items-center justify-center font-black text-xl text-white">{user.name.charAt(0)}</div>
                      <div>
                        <h4 className="font-black text-white uppercase text-sm truncate">{user.name}</h4>
                        <p className="text-[8px] font-bold text-slate-400 uppercase">{(t as any).commissionBook?.comparison?.cutToday || 'Corte hoy:'} {formatCurrency(stats.recaudoHoy, state.settings)}</p>
                      </div>
                    </div>
                    <div className="flex justify-between items-center bg-slate-800 p-3 rounded-md border border-slate-700">
                      <span className="text-[9px] font-black text-slate-400 uppercase">{(t as any).commissionBook?.comparison?.mora || 'Mora:'} <span className={stats.averageDelinquency > 20 ? 'text-red-400' : 'text-emerald-400'}>{Math.round(stats.averageDelinquency)}%</span></span>
                      <span className="text-[9px] font-black text-blue-400 uppercase">{(t as any).commissionBook?.comparison?.payment || 'PAGO:'} {Math.round(stats.performanceFactor * 100)}%</span>
                    </div>
                  </div>
                  <div className="space-y-3 mt-auto">
                    <button onClick={() => { setShowCollectorHistoryId(user.id); }} className="w-full py-3 bg-blue-600 text-white rounded-md font-black text-[9px] uppercase hover:bg-blue-500 active:scale-95 transition-all shadow-md">
                      {(t as any).commissionBook?.comparison?.historyBtn || 'HISTORIAL DE COBROS DETALLADO'}
                    </button>
                    <div className="text-center pt-2 border-t border-slate-700/50">
                       <p className="text-[8px] font-black uppercase text-slate-500 mb-0.5 tracking-widest">Sueldo Asignado</p>
                       <p className="text-[11px] font-mono font-black text-emerald-400">{payDisplay}</p>
                    </div>
                  </div>
                </div>
              )})}
            </div>
          </div>
        </div>
        );
      })()}
      {/* MODAL HISTORIAL 30 DIAS */}
      {showCollectorHistoryId && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-start pt-8 md:pt-16 justify-center z-[1350] p-0 md:p-4 animate-fadeIn overflow-y-auto">
          <div className="bg-white w-full max-w-6xl md:rounded-md shadow-2xl flex flex-col border border-white/20">
            <div className="p-4 md:p-6 bg-slate-900 text-white flex justify-between items-center shrink-0">
              <div>
                <h3 className="text-lg font-black uppercase tracking-tighter">{(t as any).commissionBook?.historyModal?.title || 'Historial de Cobros'}</h3>
                <div className="flex flex-col md:flex-row gap-3 mt-2">
                   <div className="flex flex-col">
                      <span className="text-[7px] font-black text-slate-500 uppercase mb-1">{(t as any).commissionBook?.historyModal?.selectedManager || 'Gestor Seleccionado'}</span>
                      <p className="text-[10px] text-blue-400 font-bold uppercase">{state.users.find(u => u.id === showCollectorHistoryId)?.name || '---'}</p>
                   </div>
                   <div className="flex items-center gap-3 bg-slate-800 p-2 rounded-md border border-slate-700 shadow-inner">
                      {/* DATE PICKER PERSONALIZADO — muestra mes en días adyacentes */}
                      <div className="flex items-center gap-3 px-3">
                        <MiniDatePicker
                          value={historyStartDate}
                          onChange={setHistoryStartDate}
                          label={(t as any).commissionBook?.historyModal?.from || 'Desde'}
                          iconClass="fa-calendar-day"
                        />
                        <i className="fa-solid fa-calendar-day text-blue-400 text-xl"></i>
                      </div>

                      <div className="w-px h-6 bg-slate-700"></div>

                      <div className="flex items-center gap-3 px-3">
                        <MiniDatePicker
                          value={historyEndDate}
                          onChange={setHistoryEndDate}
                          label={(t as any).commissionBook?.historyModal?.to || 'Hasta'}
                          iconClass="fa-calendar-check"
                        />
                        <i className="fa-solid fa-calendar-check text-emerald-400 text-xl"></i>
                      </div>
                   </div>
                </div>
              </div>
              <div className="flex items-center gap-4">
                <div className="flex gap-2">
                  <button onClick={handleExportHistoryExcel} disabled={isGeneratingExcel} className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-md font-black text-[9px] uppercase transition-colors flex items-center justify-center gap-2">
                    {isGeneratingExcel ? <i className="fa-solid fa-circle-notch fa-spin"></i> : <i className="fa-solid fa-file-excel"></i>} {(t as any).commissionBook?.historyModal?.exportExcel || 'EXCEL'}
                  </button>
                  <button onClick={handleExportHistoryPDF} disabled={isGeneratingImage} className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white rounded-md font-black text-[9px] uppercase transition-colors flex items-center justify-center gap-2">
                    {isGeneratingImage ? <i className="fa-solid fa-circle-notch fa-spin"></i> : <i className="fa-solid fa-file-pdf"></i>} {(t as any).commissionBook?.historyModal?.exportPdf || 'PDF'}
                  </button>
                </div>
                
                {/* Esquema de Pago Controls */}
                <div className="flex items-center gap-2 bg-white/5 p-1.5 rounded-md border border-white/10">
                  {/* Scheme 1: Pago % */}
                  <div 
                    onClick={() => {
                      setPaymentScheme('percent');
                      if (showCollectorHistoryId) saveCollectorPayConfig(showCollectorHistoryId, 'percent', historyCommissionPercent, weeklySalaryInput, monthlySalaryInput);
                    }} 
                    className={`flex flex-col items-end cursor-pointer p-1.5 rounded-md transition-all ${paymentScheme === 'percent' ? 'bg-blue-600/20 border border-blue-500 shadow-[0_0_8px_rgba(59,130,246,0.3)]' : 'opacity-50 border border-transparent'}`}
                  >
                    <span className="text-[7px] font-black text-slate-400 uppercase tracking-widest mb-0.5">Pago %</span>
                    <div className="flex items-center gap-1 bg-white/10 px-2 py-0.5 rounded border border-white/10">
                      <FastInput 
                        type="number" 
                        value={historyCommissionPercent} 
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setHistoryCommissionPercent(val);
                          setPaymentScheme('percent');
                          if (showCollectorHistoryId) saveCollectorPayConfig(showCollectorHistoryId, 'percent', val, weeklySalaryInput, monthlySalaryInput);
                        }} 
                        onClick={(e) => e.stopPropagation()}
                        className="w-10 bg-transparent text-right font-black text-white outline-none no-spinner text-[10px]" 
                      />
                      <span className="font-black text-slate-400 text-[9px]">%</span>
                    </div>
                  </div>

                  {/* Scheme 2: Pago Semanal */}
                  <div 
                    onClick={() => {
                      setPaymentScheme('weekly');
                      if (showCollectorHistoryId) saveCollectorPayConfig(showCollectorHistoryId, 'weekly', historyCommissionPercent, weeklySalaryInput, monthlySalaryInput);
                    }} 
                    className={`flex flex-col items-end cursor-pointer p-1.5 rounded-md transition-all ${paymentScheme === 'weekly' ? 'bg-blue-600/20 border border-blue-500 shadow-[0_0_8px_rgba(59,130,246,0.3)]' : 'opacity-50 border border-transparent'}`}
                  >
                    <span className="text-[7px] font-black text-slate-400 uppercase tracking-widest mb-0.5">Pago Semanal</span>
                    <div className="flex items-center gap-1 bg-white/10 px-2 py-0.5 rounded border border-white/10">
                      <span className="text-[9px] text-slate-400 font-black">$</span>
                      <FastInput 
                        type="number" 
                        value={weeklySalaryInput === 0 ? '' : weeklySalaryInput} 
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setWeeklySalaryInput(val);
                          setPaymentScheme('weekly');
                          if (showCollectorHistoryId) saveCollectorPayConfig(showCollectorHistoryId, 'weekly', historyCommissionPercent, val, monthlySalaryInput);
                        }} 
                        onClick={(e) => e.stopPropagation()}
                        className="w-14 bg-transparent text-right font-black text-white outline-none no-spinner text-[10px]" 
                        placeholder="Semanal"
                      />
                    </div>
                  </div>

                  {/* Scheme 3: Pago Mensual */}
                  <div 
                    onClick={() => {
                      setPaymentScheme('monthly');
                      if (showCollectorHistoryId) saveCollectorPayConfig(showCollectorHistoryId, 'monthly', historyCommissionPercent, weeklySalaryInput, monthlySalaryInput);
                    }} 
                    className={`flex flex-col items-end cursor-pointer p-1.5 rounded-md transition-all ${paymentScheme === 'monthly' ? 'bg-blue-600/20 border border-blue-500 shadow-[0_0_8px_rgba(59,130,246,0.3)]' : 'opacity-50 border border-transparent'}`}
                  >
                    <span className="text-[7px] font-black text-slate-400 uppercase tracking-widest mb-0.5">Pago Mensual</span>
                    <div className="flex items-center gap-1 bg-white/10 px-2 py-0.5 rounded border border-white/10">
                      <span className="text-[9px] text-slate-400 font-black">$</span>
                      <FastInput 
                        type="number" 
                        value={monthlySalaryInput === 0 ? '' : monthlySalaryInput} 
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setMonthlySalaryInput(val);
                          setPaymentScheme('monthly');
                          if (showCollectorHistoryId) saveCollectorPayConfig(showCollectorHistoryId, 'monthly', historyCommissionPercent, weeklySalaryInput, val);
                        }} 
                        onClick={(e) => e.stopPropagation()}
                        className="w-14 bg-transparent text-right font-black text-white outline-none no-spinner text-[10px]" 
                        placeholder="Mensual"
                      />
                    </div>
                  </div>
                </div>

                <button 
                  id="save-pay-btn"
                  onClick={() => {
                    if (showCollectorHistoryId) {
                      saveCollectorPayConfig(showCollectorHistoryId, paymentScheme, historyCommissionPercent, weeklySalaryInput, monthlySalaryInput);
                      const btn = document.getElementById('save-pay-btn');
                      if (btn) {
                        const originalHTML = btn.innerHTML;
                        btn.innerHTML = '<i class="fa-solid fa-check"></i> GUARDADO';
                        btn.classList.replace('bg-emerald-600', 'bg-blue-600'); // reset just in case
                        btn.classList.replace('bg-blue-600', 'bg-emerald-600');
                        btn.classList.replace('hover:bg-blue-500', 'hover:bg-emerald-500');
                        setTimeout(() => {
                          btn.innerHTML = originalHTML;
                          btn.classList.replace('bg-emerald-600', 'bg-blue-600');
                          btn.classList.replace('hover:bg-emerald-500', 'hover:bg-blue-500');
                        }, 1500);
                      }
                    }
                  }}
                  className="px-4 py-3 h-[42px] bg-blue-600 hover:bg-blue-500 text-white rounded-md font-black text-[9px] uppercase transition-all flex items-center justify-center gap-2 shadow-lg active:scale-95 whitespace-nowrap border border-blue-400/50"
                >
                  <i className="fa-solid fa-floppy-disk"></i> GUARDAR
                </button>

                <button onClick={() => setShowCollectorHistoryId(null)} className="w-10 h-[42px] bg-white/10 text-white rounded-md flex items-center justify-center hover:bg-white/20 transition-colors"><i className="fa-solid fa-xmark"></i></button>
              </div>
            </div>

            <div className="flex-1 overflow-auto bg-white custom-scrollbar">
              <div ref={historyPrintRef} className="p-6">
              <h4 className="text-sm font-black text-blue-600 uppercase tracking-widest mb-4 flex items-center gap-2"><i className="fa-solid fa-money-bill-wave"></i> {(t as any).commissionBook?.historyModal?.collection?.title || 'Recaudo de Cuotas'}</h4>
              {filteredHistory.length === 0 ? (
                <div className="text-center py-6 text-slate-400 font-bold uppercase text-sm border-2 border-dashed border-slate-100 rounded-md mb-8">
                  {(t as any).commissionBook?.historyModal?.collection?.empty || 'No hay cobros registrados en el rango seleccionado para este gestor.'}
                </div>
              ) : (
                <div className="mb-10">
                <table className="w-full text-left border-collapse min-w-[800px]">
                  <thead className="bg-slate-100 rounded-md">
                    <tr className="text-[10px] font-black text-slate-600 uppercase">
                      <th className="px-4 py-4 rounded-md">{(t as any).commissionBook?.historyModal?.collection?.weekOf || 'Semana Del'}</th>
                      <th className="px-4 py-4 text-right">{(t as any).commissionBook?.historyModal?.collection?.monday || 'Lunes'}</th>
                      <th className="px-4 py-4 text-right">{(t as any).commissionBook?.historyModal?.collection?.tuesday || 'Martes'}</th>
                      <th className="px-4 py-4 text-right">{(t as any).commissionBook?.historyModal?.collection?.wednesday || 'Miércoles'}</th>
                      <th className="px-4 py-4 text-right">{(t as any).commissionBook?.historyModal?.collection?.thursday || 'Jueves'}</th>
                      <th className="px-4 py-4 text-right">{(t as any).commissionBook?.historyModal?.collection?.friday || 'Viernes'}</th>
                      <th className="px-4 py-4 text-right">{(t as any).commissionBook?.historyModal?.collection?.saturday || 'Sábado'}</th>
                      <th className="px-4 py-4 text-right text-blue-700 bg-blue-50">{(t as any).commissionBook?.historyModal?.collection?.weeklyTotal || 'Total Semanal'}</th>
                      <th className="px-4 py-4 text-right text-emerald-700 bg-emerald-50 rounded-md">
                        {paymentScheme === 'weekly' 
                          ? 'Sueldo Semanal' 
                          : paymentScheme === 'monthly'
                            ? 'Sueldo Mensual'
                            : `${(t as any).commissionBook?.historyModal?.collection?.commissionTitle || 'Comisión'} ${historyCommissionPercent}%`
                        }
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                      {filteredHistory.map((week, idx) => {
                        // Calcular la fecha real de cada día de la semana para detectar feriados
                        const country = state.settings.country || 'PY';
                        const getDayDate = (offsetFromMonday: number) => {
                          const d = new Date(week.weekStart);
                          d.setDate(d.getDate() + offsetFromMonday);
                          return d;
                        };
                        const renderDayCell = (amount: number, offsetFromMonday: number) => {
                          if (amount > 0) {
                            return <span className="font-mono">{formatCurrency(amount, state.settings)}</span>;
                          }
                          const dayDate = getDayDate(offsetFromMonday);
                          const holidayName = getHolidayName(dayDate, country);
                          if (holidayName) {
                            return (
                              <span className="inline-flex items-center gap-1 text-[8px] font-black uppercase bg-amber-100 text-amber-700 border border-amber-300 rounded-md px-1.5 py-0.5 leading-tight">
                                <i className="fa-solid fa-flag text-[7px]"></i>{holidayName}
                              </span>
                            );
                          }
                          return <span className="text-slate-300">-</span>;
                        };
                        return (
                        <tr key={idx} className="hover:bg-slate-50 transition-colors text-xs font-bold text-slate-800">
                          <td className="px-4 py-4 whitespace-nowrap text-[10px] uppercase text-slate-500">
                            {formatLocalDate(week.weekStart.toISOString(), state.settings.country, {}, state.settings.language)} al {formatLocalDate(week.weekEnd.toISOString(), state.settings.country, {}, state.settings.language)}
                          </td>
                          <td className="px-4 py-4 text-right">{renderDayCell(week.Lunes, 0)}</td>
                          <td className="px-4 py-4 text-right">{renderDayCell(week.Martes, 1)}</td>
                          <td className="px-4 py-4 text-right">{renderDayCell(week.Miércoles, 2)}</td>
                          <td className="px-4 py-4 text-right">{renderDayCell(week.Jueves, 3)}</td>
                          <td className="px-4 py-4 text-right">{renderDayCell(week.Viernes, 4)}</td>
                          <td className="px-4 py-4 text-right">{renderDayCell(week.Sábado, 5)}</td>
                          <td className="px-4 py-4 text-right font-mono text-blue-700 font-black bg-blue-50/30">{formatCurrency(week.Total, state.settings)}</td>
                          <td className="px-4 py-4 text-right font-mono text-emerald-700 font-black bg-emerald-50/30">
                            {paymentScheme !== 'percent' ? (() => {
                              const dailyRate = paymentScheme === 'weekly' 
                                ? Math.floor((weeklySalaryInput / 6) * 100) / 100
                                : Math.floor((monthlySalaryInput / 26) * 100) / 100;
                              const workingDays = getActiveWorkingDaysInWeek(week.weekStart, week.weekEnd, historyStartDate, historyEndDate);
                              return formatCurrency(workingDays * dailyRate, state.settings);
                            })() : formatCurrency(week.Total * (historyCommissionPercent / 100), state.settings)}
                          </td>
                        </tr>
                        );
                      })}
                  </tbody>
                  <tfoot className="bg-blue-100/50">
                    <tr>
                      <td colSpan={7} className="px-4 py-4 text-right font-black text-blue-800 uppercase text-[10px] tracking-widest">{(t as any).commissionBook?.historyModal?.collection?.totalRange || 'TOTAL RECAUDADO (RANGO):'}</td>
                      <td className="px-4 py-4 text-right font-black font-mono text-blue-700 text-sm bg-blue-100">{formatCurrency(totalsFilteredHistory.recaudo, state.settings)}</td>
                      <td className="px-4 py-4 text-right font-black font-mono text-emerald-700 text-sm bg-emerald-100">{formatCurrency(totalsFilteredHistory.comision, state.settings)}</td>
                    </tr>
                  </tfoot>
                </table>
                </div>
              )}

              {/* BALANCE BANNER */}
              {(filteredHistory.length > 0 || filteredColocacionHistory.length > 0) && (
                <div className={`my-8 rounded-md p-6 flex flex-col md:flex-row items-center justify-between border-2 shadow-sm transition-all ${totalsFilteredHistory.balance > 0 ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : totalsFilteredHistory.balance < 0 ? 'bg-red-50 border-red-200 text-red-800' : 'bg-slate-50 border-slate-200 text-slate-800'}`}>
                  <div className="flex items-center gap-4">
                    <div className={`w-14 h-14 rounded-md flex items-center justify-center text-2xl shadow-inner ${totalsFilteredHistory.balance > 0 ? 'bg-emerald-200 text-emerald-700' : totalsFilteredHistory.balance < 0 ? 'bg-red-200 text-red-700' : 'bg-slate-200 text-slate-700'}`}>
                      <i className={`fa-solid ${totalsFilteredHistory.balance > 0 ? 'fa-arrow-trend-up' : totalsFilteredHistory.balance < 0 ? 'fa-arrow-trend-down' : 'fa-minus'}`}></i>
                    </div>
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-widest opacity-70 mb-1">{(t as any).commissionBook?.historyModal?.balance?.title || 'Balance de Ruta (Rango)'}</p>
                      <h4 className="text-xl font-black tracking-tight">
                        {totalsFilteredHistory.balance > 0 ? `🟢 ${(t as any).commissionBook?.historyModal?.balance?.surplus || 'SUPERÁVIT (Mayor Recaudación)'}` : totalsFilteredHistory.balance < 0 ? `🔴 ${(t as any).commissionBook?.historyModal?.balance?.deficit || 'DÉFICIT (Mayor Colocación)'}` : `⚪ ${(t as any).commissionBook?.historyModal?.balance?.neutral || 'BALANCE NEUTRO'}`}
                      </h4>
                      <p className="text-xs font-bold opacity-80 mt-1">
                        {totalsFilteredHistory.balance > 0 
                          ? ((t as any).commissionBook?.historyModal?.balance?.surplusDesc || 'El gestor ingresó más dinero del que entregó en créditos.')
                          : totalsFilteredHistory.balance < 0 
                            ? ((t as any).commissionBook?.historyModal?.balance?.deficitDesc || 'El gestor entregó más dinero en créditos del que logró cobrar.')
                            : ((t as any).commissionBook?.historyModal?.balance?.neutralDesc || 'El dinero que entró fue exactamente el mismo que salió.')}
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-4 items-center mt-4 md:mt-0">
                    {/* Diferencia Neta */}
                    <div className="text-right bg-white/50 px-6 py-4 rounded-md border border-black/5 shadow-sm">
                      <p className="text-[10px] font-black uppercase tracking-widest opacity-70 mb-1">{(t as any).commissionBook?.historyModal?.balance?.netDifference || 'Diferencia Neta'}</p>
                      <p className="text-2xl font-black font-mono">
                        {totalsFilteredHistory.balance > 0 ? '+' : totalsFilteredHistory.balance < 0 ? '-' : ''}{formatCurrency(Math.abs(totalsFilteredHistory.balance), state.settings)}
                      </p>
                    </div>

                    {/* Neto con Pago */}
                    {(() => {
                      const netWithSalary = totalsFilteredHistory.balance - totalsFilteredHistory.comision;
                      const isNegative = netWithSalary < 0;
                      return (
                        <div className={`text-right px-6 py-4 rounded-md border shadow-sm transition-colors ${isNegative ? 'bg-red-50 border-red-300' : 'bg-white/50 border-black/5'}`}>
                          <p className={`text-[10px] font-black uppercase tracking-widest mb-1 ${isNegative ? 'text-red-500' : 'opacity-70'}`}>Neto con Pago</p>
                          <p className={`text-2xl font-black font-mono ${isNegative ? 'text-red-600' : ''}`}>
                            {`${netWithSalary > 0 ? '+' : netWithSalary < 0 ? '-' : ''}${formatCurrency(Math.abs(netWithSalary), state.settings)}`}
                          </p>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}

              <h4 className="text-sm font-black text-orange-600 uppercase tracking-widest mt-6 mb-4 flex items-center gap-2 pt-4 border-t border-slate-100"><i className="fa-solid fa-hand-holding-dollar"></i> {(t as any).commissionBook?.historyModal?.placement?.title || 'Colocación (Capital Prestado)'}</h4>
              {filteredColocacionHistory.length === 0 ? (
                <div className="text-center py-6 text-slate-400 font-bold uppercase text-sm border-2 border-dashed border-slate-100 rounded-md">
                  {(t as any).commissionBook?.historyModal?.placement?.empty || 'No hay créditos entregados en el rango seleccionado para este gestor.'}
                </div>
              ) : (
                <table className="w-full text-left border-collapse min-w-[1000px]">
                  <thead className="bg-slate-100 rounded-md">
                    <tr className="text-[10px] font-black text-slate-600 uppercase">
                      <th className="px-4 py-4 rounded-md">{(t as any).commissionBook?.historyModal?.collection?.weekOf || 'Semana Del'}</th>
                      <th className="px-4 py-4 text-center">{(t as any).commissionBook?.historyModal?.collection?.monday || 'Lunes'}</th>
                      <th className="px-4 py-4 text-center">{(t as any).commissionBook?.historyModal?.collection?.tuesday || 'Martes'}</th>
                      <th className="px-4 py-4 text-center">{(t as any).commissionBook?.historyModal?.collection?.wednesday || 'Miércoles'}</th>
                      <th className="px-4 py-4 text-center">{(t as any).commissionBook?.historyModal?.collection?.thursday || 'Jueves'}</th>
                      <th className="px-4 py-4 text-center">{(t as any).commissionBook?.historyModal?.collection?.friday || 'Viernes'}</th>
                      <th className="px-4 py-4 text-center">{(t as any).commissionBook?.historyModal?.collection?.saturday || 'Sábado'}</th>
                      <th className="px-4 py-4 text-right text-orange-700 bg-orange-50 rounded-md">{(t as any).commissionBook?.historyModal?.placement?.totalPlaced || 'Total Colocado'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredColocacionHistory.map((week, idx) => {
                      const showDay = (ops: {amount: number, isRenewal: boolean, name: string}[]) => {
                         if (ops.length === 0) return <span className="text-slate-300">-</span>;
                         
                         const nuevos = ops.filter(o => !o.isRenewal);
                         const renov = ops.filter(o => o.isRenewal);

                         return (
                           <div className="flex flex-col gap-1 items-center font-mono w-full px-1">
                             {nuevos.map((n, i) => (
                               <div key={`n-${i}`} className="flex flex-col items-center w-full bg-emerald-50 rounded shadow-sm p-1 border border-emerald-100">
                                 <span className="text-[9px] font-black text-emerald-600"><span className="text-emerald-400">N:</span> {formatCurrency(n.amount, state.settings)}</span>
                                 <span className="text-[6.5px] uppercase font-bold text-emerald-800 leading-tight text-center break-words w-full block mt-0.5">{n.name}</span>
                               </div>
                             ))}
                             {renov.map((r, i) => (
                               <div key={`r-${i}`} className="flex flex-col items-center w-full bg-amber-50 rounded shadow-sm p-1 border border-amber-100">
                                 <span className="text-[9px] font-black text-amber-600"><span className="text-amber-400">R:</span> {formatCurrency(r.amount, state.settings)}</span>
                                 <span className="text-[6.5px] uppercase font-bold text-amber-800 leading-tight text-center break-words w-full block mt-0.5">{r.name}</span>
                               </div>
                             ))}
                           </div>
                         );
                      };
                      return (
                      <tr key={idx} className="hover:bg-slate-50 transition-colors text-xs font-bold text-slate-800 align-top">
                        <td className="px-4 py-4 whitespace-nowrap text-[10px] uppercase text-slate-500 align-middle">
                          {formatLocalDate(week.weekStart.toISOString(), state.settings.country, {}, state.settings.language)} al {formatLocalDate(week.weekEnd.toISOString(), state.settings.country, {}, state.settings.language)}
                        </td>
                        <td className="px-2 py-4 text-center min-w-[120px] align-middle">{showDay(week.Lunes)}</td>
                        <td className="px-2 py-4 text-center min-w-[120px] align-middle">{showDay(week.Martes)}</td>
                        <td className="px-2 py-4 text-center min-w-[120px] align-middle">{showDay(week.Miércoles)}</td>
                        <td className="px-2 py-4 text-center min-w-[120px] align-middle">{showDay(week.Jueves)}</td>
                        <td className="px-2 py-4 text-center min-w-[120px] align-middle">{showDay(week.Viernes)}</td>
                        <td className="px-2 py-4 text-center min-w-[120px] align-middle">{showDay(week.Sábado)}</td>
                        <td className="px-4 py-4 text-right font-mono text-orange-700 bg-orange-50/30 w-40">
                          <span className="text-sm font-black block leading-none">{formatCurrency(week.TotalNuevos + week.TotalRenovados, state.settings)}</span>
                          <div className="flex flex-col gap-0.5 mt-2 text-[8px] font-bold uppercase tracking-wider text-orange-800/60">
                             {week.TotalNuevos > 0 && <span>+ {(t as any).commissionBook?.historyModal?.placement?.new || 'Nuevos'}: {formatCurrency(week.TotalNuevos, state.settings)}</span>}
                             {week.TotalRenovados > 0 && <span>+ {(t as any).commissionBook?.historyModal?.placement?.renov || 'Renov.'}: {formatCurrency(week.TotalRenovados, state.settings)}</span>}
                          </div>
                        </td>
                      </tr>
                    )})}
                  </tbody>
                  <tfoot className="bg-orange-100/50">
                    <tr>
                      <td colSpan={7} className="px-4 py-4 text-right font-black text-orange-800 uppercase text-[10px] tracking-widest">{(t as any).commissionBook?.historyModal?.placement?.totalRange || 'TOTAL COLOCADO (RANGO):'}</td>
                      <td className="px-4 py-4 text-right font-black font-mono text-orange-700 text-sm bg-orange-100">{formatCurrency(totalsFilteredHistory.colocacion, state.settings)}</td>
                    </tr>
                  </tfoot>
                </table>
              )}
            </div>
          </div>
            <div className="p-4 bg-slate-50 border-t border-slate-200 text-center md:rounded-md">
              <p className="text-[10px] text-slate-500 font-bold uppercase"><i className="fa-solid fa-info-circle mr-1"></i> {(t as any).commissionBook?.historyModal?.placement?.info || 'El total semanal suma exclusivamente los cobros realizados de Lunes a Sábado.'}</p>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};

export default CollectorCommission;

