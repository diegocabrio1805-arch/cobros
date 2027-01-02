
import React, { useState, useMemo, useRef, useEffect } from 'react';
import FastInput from './FastInput';
import { createPortal } from 'react-dom';
import { AppState, Loan, LoanStatus, Role, PaymentStatus, CollectionLog, CollectionLogType, Client, Frequency, Penalty } from '../types';
import { formatCurrency, generateReceiptText, getReceiptCollectorName, getDaysOverdue, formatDate, generateUUID, ReceiptData, calculateTotalPaidFromLogs, convertReceiptForWhatsApp, normalizePhone, getSearchRelevanceScore } from '../utils/helpers';
import { getTranslation } from '../utils/translations';
import { spawnMoneyConfirmAnim, spawnNoPayConfirmAnim } from '../utils/moneyConfirmAnim';
import { generateAIStatement, generateNoPaymentAIReminder } from '../services/geminiService';
import { ColoredReceipt, PrintableReceiptCard } from './ColoredReceipt';
import PenaltyModal from './PenaltyModal';
import { Geolocation } from '@capacitor/geolocation';
import { Share } from '@capacitor/share';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { supabase } from '../utils/supabaseClient';
import { getFastLocation } from '../utils/gpsHelper';

interface LoansProps {
  state: AppState;
  addLoan: (loan: Loan) => void;
  updateLoanDates: (loanId: string, newStartDate: string) => void;
  addCollectionAttempt: (log: CollectionLog, skipSync?: boolean) => void;
  deleteCollectionLog: (logId: string) => void;
  updateClient?: (client: Client) => void;
  onForceSync?: (silent?: boolean) => Promise<void>;
  setActiveTab: (tab: string) => void;
  activeLocation?: { lat: number, lng: number, timestamp: number } | null;
  onUpdateLoan?: (loan: Loan) => void;
}

const Loans: React.FC<LoansProps> = ({ state, addCollectionAttempt, deleteCollectionLog, updateClient, onForceSync, setActiveTab, activeLocation, onUpdateLoan }) => {
  const receiptCardRef = useRef<HTMLDivElement>(null);
  const qrChannelRef = useRef<any>(null);
  const [isSharing, setIsSharing] = useState(false);
  const [markingGpsKey, setMarkingGpsKey] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'gestion' | 'renovaciones' | 'vencidos' | 'ocultos'>('gestion');
  const [selectedLoanId, setSelectedLoanId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('');

  // HOTFIX PERF: Debounce de 300ms para no recalcular filteredLoans en cada tecla
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearchTerm(searchTerm), 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);
  const [showPaymentInput, setShowPaymentInput] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState<number>(0);
  const [isProcessingPayment, setIsProcessingPayment] = useState(false);
  const [isVirtualPayment, setIsVirtualPayment] = useState(false);
  const [isRenewalPayment, setIsRenewalPayment] = useState(false);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [editingReceipt, setEditingReceipt] = useState<ReceiptData | null>(null);
  const [lastLogId, setLastLogId] = useState<string | null>(null);
  const [expandedHistory, setExpandedHistory] = useState<Record<string, boolean>>({});
  const [noPayLoanId, setNoPayLoanId] = useState<string | null>(null);
  const [noPayNotes, setNoPayNotes] = useState('');

  // --- BANCARD QR INTEGRATION STATES ---
  const [isQrPayment, setIsQrPayment] = useState(false);
  const [qrCodePayload, setQrCodePayload] = useState<string | null>(null);
  const [isWaitingForQrPayment, setIsWaitingForQrPayment] = useState(false);
  const [hasQrConfig, setHasQrConfig] = useState(false);
  const [frequencyFilter, setFrequencyFilter] = useState<'all' | 'Diaria' | Frequency>('all');
  const [minDaysSinceLastPay, setMinDaysSinceLastPay] = useState<string>('');

  useEffect(() => {
    const checkQrConfig = async () => {
      if (!selectedLoanId || !state.currentUser) return;
      const managerId = state.currentUser.role === Role.COLLECTOR 
        ? state.currentUser.managedBy 
        : state.currentUser.id;
      if (!managerId) {
        setHasQrConfig(false);
        return;
      }
      try {
        const { data } = await supabase
          .from('credenciales_bancard')
          .select('id')
          .eq('gerente_id', managerId)
          .maybeSingle();
        setHasQrConfig(!!data);
      } catch (err) {
        setHasQrConfig(false);
      }
    };
    checkQrConfig();
  }, [selectedLoanId, state.currentUser]);

  // PAGINATION LOGIC
  const [currentPage, setCurrentPage] = useState(1);
  const ITEMS_PER_PAGE = 20;

  // ── Penalty state ──────────────────────────────────────────────────────────
  const [penaltyLoanId, setPenaltyLoanId] = useState<string | null>(null);
  const penaltyLoan = penaltyLoanId
    ? (Array.isArray(state.loans) ? state.loans : []).find(l => l.id === penaltyLoanId) ?? null
    : null;

  const handlePenaltySuccess = (updatedLoan: Loan, penalty: Penalty) => {
    // Generar log local para historial
    const log: CollectionLog = {
      id: penalty.id, // Reusamos el ID de la penalidad
      clientId: penalty.clientId,
      loanId: penalty.loanId,
      type: CollectionLogType.PENALTY,
      amount: penalty.amount,
      date: penalty.createdAt || new Date().toISOString(),
      location: { lat: 0, lng: 0 },
      companySnapshot: state.settings,
      notes: penalty.reason
    };
    addCollectionAttempt(log, true); // true para skipSync (porque el update lo fuerza)

    if (onUpdateLoan) onUpdateLoan(updatedLoan);
    setPenaltyLoanId(null);
    if (onForceSync) onForceSync(true);
  };

  const t = getTranslation(state.settings.language);
  const isAdminOrManager = state.currentUser?.role === Role.ADMIN || state.currentUser?.role === Role.MANAGER;

  // Filtrado de préstamos general - AGRUPADO POR CLIENTE para coincidir con Cartera
  const filteredLoans = useMemo(() => {
    const allLoans = Array.isArray(state.loans) ? state.loans : [];
    const allClients = Array.isArray(state.clients) ? state.clients : [];
    const allLogs = Array.isArray(state.collectionLogs) ? state.collectionLogs : [];

    // 1. Identificar clientes únicos que califiquen para la vista actual
    const clientMap: Record<string, { client: Client, loans: Loan[], isNewClient?: boolean }> = {};

    // HOTFIX PERF: Pre-indexar préstamos por clientId y logs por loanId para O(1)
    const loansByClient = new Map<string, Loan[]>();
    for (let i = 0; i < allLoans.length; i++) {
      const l = allLoans[i];
      const cId = l.clientId;
      if (!cId) continue;
      let arr = loansByClient.get(cId);
      if (!arr) {
        arr = [];
        loansByClient.set(cId, arr);
      }
      arr.push(l);
    }

    const logsByLoan = new Map<string, any[]>();
    for (let i = 0; i < allLogs.length; i++) {
      const log = allLogs[i];
      if (!log || log.deletedAt || (log as any).deleted_at) continue;
      const logType = String(log.type || '').toUpperCase();
      if (logType !== 'PAGO' && logType !== CollectionLogType.PAYMENT) continue;
      if (log.isOpening || (log as any).is_opening) continue;
      const lId = String(log.loanId || log.loan_id || '').trim().toLowerCase();
      if (!lId) continue;
      let arr = logsByLoan.get(lId);
      if (!arr) {
        arr = [];
        logsByLoan.set(lId, arr);
      }
      arr.push(log);
    }

    allClients.forEach(client => {
      if (client.isHidden || client.deletedAt) return;

      // HOTFIX PERF: usa debouncedSearchTerm en lugar de searchTerm para no recalcular en cada tecla
      const trimmedSearch = debouncedSearchTerm.trim();
      if (trimmedSearch) {
        const score = getSearchRelevanceScore(
          trimmedSearch,
          client.name,
          client.documentId,
          client.phone,
          client.secondaryPhone || (client as any).secondary_phone,
          client.address
        );
        if (score >= 99) return;
      }

      const clientLoans = loansByClient.get(client.id) || [];
      
      // Lógica de calificación según viewMode
      let qualifies = false;
      let targetLoans = [...clientLoans];

      if (viewMode === 'vencidos') {
        targetLoans = clientLoans.filter(loan => {
          const pLogs = logsByLoan.get(String(loan.id).trim().toLowerCase()) || [];
          const totalPaid = calculateTotalPaidFromLogs(loan, allLogs, pLogs);
          return getDaysOverdue(loan, state.settings, totalPaid) > 0;
        });
        qualifies = targetLoans.length > 0;
      } else if (viewMode === 'renovaciones') {
        targetLoans = clientLoans.filter(loan => loan.isRenewal === true && loan.status === LoanStatus.ACTIVE);
        qualifies = targetLoans.length > 0;
      } else if (viewMode === 'gestion') {
        if (clientLoans.length === 0) {
          // CASO NUEVO: Cliente sin créditos
          qualifies = true;
          clientMap[client.id] = { client, loans: [], isNewClient: true };
          return;
        }

        const hasActive = clientLoans.some(l => {
          if (l.status !== LoanStatus.ACTIVE && l.status !== LoanStatus.DEFAULT) return false;
          const pLogs = logsByLoan.get(String(l.id).trim().toLowerCase()) || [];
          return (l.totalAmount - calculateTotalPaidFromLogs(l, allLogs, pLogs)) > 0.01;
        });
        
        if (hasActive) {
          targetLoans = clientLoans.filter(l => (l.status === LoanStatus.ACTIVE || l.status === LoanStatus.DEFAULT));
          qualifies = true;
        } else {
          // Si está pagado, califica el más reciente de este cliente
          const sorted = [...clientLoans].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
          targetLoans = [sorted[0]];
          qualifies = true;
        }
      } else {
        qualifies = true;
      }

      if (qualifies) {
        clientMap[client.id] = { client, loans: targetLoans };
      }
    });

    // 2. Consolidar préstamos por cliente
    return Object.values(clientMap).map(({ client, loans, isNewClient }) => {
      if (isNewClient || loans.length === 0) {
        // Objeto dummy para cliente nuevo
        return {
          id: `new-client-${client.id}`,
          clientId: client.id,
          principal: 0,
          totalAmount: 0,
          installmentValue: 0,
          totalInstallments: 0,
          status: LoanStatus.PAID,
          createdAt: client.createdAt || new Date().toISOString(),
          installments: [],
          _isNewClient: true,
          _consolidatedPaid: 0,
          _consolidatedBalance: 0,
          _consolidatedPrincipal: 0,
          _consolidatedTotalAmount: 0,
          _consolidatedInstallmentValue: 0,
          _consolidatedMora: 0,
          _clientName: client.name,
          _searchScore: debouncedSearchTerm.trim()
            ? getSearchRelevanceScore(debouncedSearchTerm, client.name, client.documentId, client.phone, client.secondaryPhone || (client as any).secondary_phone, client.address)
            : 0
        };
      }
      
      // Métricas consolidadas de TODOS los préstamos activos (estilo Cartera)
      const clientLoans = (loansByClient.get(client.id) || []).filter(l => l.status === LoanStatus.ACTIVE || l.status === LoanStatus.DEFAULT);
      
      // Ordenar préstamos activos: Priorizar préstamos UUID recientes sobre préstamos legacy L-, y luego por fecha más reciente
      const sortedLoans = [...clientLoans].sort((a, b) => {
        const aIsLegacy = String(a.id || '').startsWith('L-') ? 1 : 0;
        const bIsLegacy = String(b.id || '').startsWith('L-') ? 1 : 0;
        if (aIsLegacy !== bIsLegacy) return aIsLegacy - bIsLegacy;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
      
      // Si no hay préstamos activos (ej: modo gestion mostrando el último pagado), usamos los que calificaron originalmente
      const displayLoans = sortedLoans.length > 0 ? sortedLoans : (loans || []);
      const baseLoan = displayLoans[0];

      const baseLoanLogs = logsByLoan.get(String(baseLoan.id || (baseLoan as any).loan_id || '').trim().toLowerCase()) || [];
      const totalPaid = calculateTotalPaidFromLogs(baseLoan, allLogs, baseLoanLogs);
      const consolidatedBalance = Math.max(0, baseLoan.totalAmount - totalPaid);
      
      const consolidatedPrincipal = baseLoan.principal || 0;
      const consolidatedTotalAmount = baseLoan.totalAmount || 0;
      const consolidatedInstallmentValue = baseLoan.installmentValue || 0;

      const consolidatedMora = getDaysOverdue(baseLoan, state.settings, totalPaid);
      
      return {
        ...baseLoan,
        _consolidatedPaid: totalPaid,
        _consolidatedBalance: consolidatedBalance,
        _consolidatedPrincipal: consolidatedPrincipal,
        _consolidatedTotalAmount: consolidatedTotalAmount,
        _consolidatedInstallmentValue: consolidatedInstallmentValue,
        _consolidatedMora: consolidatedMora,
        _isConsolidated: clientLoans.length > 1,
        _clientName: client.name,
        _searchScore: debouncedSearchTerm.trim()
          ? getSearchRelevanceScore(debouncedSearchTerm, client.name, client.documentId, client.phone, client.secondaryPhone || (client as any).secondary_phone, client.address)
          : 0
      };
    }).sort((a, b) => {
      if (debouncedSearchTerm.trim()) {
        const sA = (a as any)._searchScore ?? 99;
        const sB = (b as any)._searchScore ?? 99;
        if (sA !== sB) return sA - sB;
      }
      if (viewMode === 'vencidos') {
        const moraA = (a as any)._consolidatedMora || 0;
        const moraB = (b as any)._consolidatedMora || 0;
        return moraB - moraA;
      }
      if (viewMode === 'renovaciones') {
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      if (viewMode === 'gestion') {
        const aActive = ((a as any)._consolidatedBalance || 0) > 0.01 ? 0 : 1;
        const bActive = ((b as any)._consolidatedBalance || 0) > 0.01 ? 0 : 1;
        if (aActive !== bActive) return aActive - bActive;
        // Dentro del mismo grupo, los de mayor mora primero
        const moraA = (a as any)._consolidatedMora || 0;
        const moraB = (b as any)._consolidatedMora || 0;
        return moraB - moraA;
      }
      return 0;
    });
  }, [state.loans, state.clients, state.collectionLogs, debouncedSearchTerm, state.currentUser, isAdminOrManager, viewMode, state.settings]);

  // RESET PAGE ON FILTER CHANGE
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, viewMode, frequencyFilter, minDaysSinceLastPay]);

  // Mapa O(N) de días transcurridos desde el último pago real por cliente
  const lastPaymentDaysByClientMap = useMemo(() => {
    const latestPayMsByClient = new Map<string, number>();
    const logs = Array.isArray(state.collectionLogs) ? state.collectionLogs : [];
    for (let i = 0; i < logs.length; i++) {
      const l = logs[i];
      if (l.type !== CollectionLogType.PAYMENT || l.isOpening || l.deletedAt || !(l.amount && l.amount > 0)) continue;
      const tMs = new Date(l.date).getTime();
      if (!Number.isFinite(tMs)) continue;
      const prev = latestPayMsByClient.get(l.clientId);
      if (prev === undefined || tMs > prev) {
        latestPayMsByClient.set(l.clientId, tMs);
      }
    }
    const nowMid = new Date();
    nowMid.setHours(0, 0, 0, 0);
    const nowMidMs = nowMid.getTime();
    const daysMap = new Map<string, number>();
    latestPayMsByClient.forEach((ms, clientId) => {
      const payMid = new Date(ms);
      payMid.setHours(0, 0, 0, 0);
      const diffDays = Math.max(0, Math.round((nowMidMs - payMid.getTime()) / (1000 * 60 * 60 * 24)));
      daysMap.set(clientId, diffDays);
    });
    return daysMap;
  }, [state.collectionLogs]);

  const minDaysFilterNum = useMemo(() => {
    const trimmed = minDaysSinceLastPay.trim();
    if (!trimmed) return null;
    const parsed = parseInt(trimmed, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }, [minDaysSinceLastPay]);

  // FILTRO POR FRECUENCIA + DÍAS DESDE ÚLTIMO PAGO
  const frequencyFilteredLoans = useMemo(() => {
    let list = filteredLoans;
    if (frequencyFilter === 'Diaria') {
      list = list.filter(loan =>
        !(loan as any)._isNewClient &&
        (loan.frequency === Frequency.DAILY || loan.frequency === Frequency.DAILY_MF || loan.frequency === 'Diaria' as any)
      );
    } else if (frequencyFilter !== 'all') {
      list = list.filter(loan => (loan as any)._isNewClient ? false : loan.frequency === frequencyFilter);
    }

    if (minDaysFilterNum !== null) {
      const nowMid = new Date();
      nowMid.setHours(0, 0, 0, 0);
      const nowMidMs = nowMid.getTime();

      const getDaysWithoutPay = (loan: Loan): number => {
        const mapped = lastPaymentDaysByClientMap.get(loan.clientId);
        if (mapped !== undefined) return mapped;
        // Si nunca pagó aún, contar días desde la creación del préstamo
        const created = new Date(loan.createdAt);
        created.setHours(0, 0, 0, 0);
        if (!Number.isFinite(created.getTime())) return 99999;
        return Math.max(0, Math.round((nowMidMs - created.getTime()) / (1000 * 60 * 60 * 24)));
      };

      list = list
        .filter(loan =>
          !(loan as any)._isNewClient &&
          ((loan as any)._consolidatedBalance ?? 0) > 0.01 &&
          getDaysWithoutPay(loan) >= minDaysFilterNum
        )
        .sort((a, b) => getDaysWithoutPay(a) - getDaysWithoutPay(b));
    }

    return list;
  }, [filteredLoans, frequencyFilter, minDaysFilterNum, lastPaymentDaysByClientMap]);

  // PAGINATED DATA
  const paginatedLoans = useMemo(() => {
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return frequencyFilteredLoans.slice(start, start + ITEMS_PER_PAGE);
  }, [frequencyFilteredLoans, currentPage]);

  const totalPages = Math.ceil(frequencyFilteredLoans.length / ITEMS_PER_PAGE);

  // Filtrado de clientes ocultos
  const hiddenClientsData = useMemo(() => {
    if (viewMode !== 'ocultos') return [];
    return (Array.isArray(state.clients) ? state.clients : []).filter(c => c.isHidden).map(client => {
      const activeLoan = (Array.isArray(state.loans) ? state.loans : []).find(l => l.clientId === client.id && (l.status === LoanStatus.ACTIVE || l.status === LoanStatus.DEFAULT));
      let balance = 0;
      if (activeLoan) {
        const totalPaid = calculateTotalPaidFromLogs(activeLoan, state.collectionLogs);
        balance = activeLoan.totalAmount - totalPaid;
      }
      return { ...client, balance };
    }).sort((a, b) => {
      const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return dateB - dateA;
    });
  }, [state.clients, state.loans, viewMode]);

  const resetUI = () => {
    if ((window as any).qrPaymentTimerLoans) {
      clearTimeout((window as any).qrPaymentTimerLoans);
    }
    if (qrChannelRef.current) {
      supabase.removeChannel(qrChannelRef.current);
      qrChannelRef.current = null;
    }
    setReceipt(null);
    setEditingReceipt(null);
    setLastLogId(null);
    setShowPaymentInput(false);
    setSelectedLoanId(null);
    setIsProcessingPayment(false);
    setIsVirtualPayment(false);
    setIsRenewalPayment(false);
    setIsQrPayment(false);
    setQrCodePayload(null);
    setIsWaitingForQrPayment(false);
    setPaymentAmount(0);
  };

  const handleOpenPayment = (loan: Loan) => {
    setSelectedLoanId(loan.id);
    setPaymentAmount(loan.installmentValue);
    setIsVirtualPayment(false);
    setIsRenewalPayment(false);
    setIsQrPayment(false);
    setQrCodePayload(null);
    setIsWaitingForQrPayment(false);
    setShowPaymentInput(true);
  };

  const hasValidGpsCoords = (coords?: { lat: number; lng: number }) =>
    !!(
      coords &&
      Number.isFinite(Number(coords.lat)) &&
      Number.isFinite(Number(coords.lng)) &&
      (Number(coords.lat) !== 0 || Number(coords.lng) !== 0)
    );

  const handleOpenMap = (coords?: { lat: number, lng: number }) => {
    if (!hasValidGpsCoords(coords)) {
      alert("Ubicación no registrada para este cliente.");
      return;
    }
    window.open(`https://www.google.com/maps?q=${coords!.lat},${coords!.lng}`, '_blank');
  };

  const handleGpsButtonClick = async (
    client: Client | undefined,
    loan: Loan,
    kind: 'CASA' | 'NEGOCIO'
  ) => {
    if (!client) return;
    const coords = kind === 'CASA' ? client.domicilioLocation : client.location;

    // Color normal (verde/azul): ya tiene ubicación → abrir Google Maps como siempre
    if (hasValidGpsCoords(coords)) {
      window.open(`https://www.google.com/maps?q=${coords!.lat},${coords!.lng}`, '_blank');
      return;
    }

    // Color ROJO (sin ubicación): marcar GPS actual y enviarlo a GPS Rastreo como pin ❓
    const key = `${loan.id}-${kind}`;
    if (markingGpsKey === key) return;

    const ok = window.confirm(
      `Este cliente no tiene ubicación de ${kind} registrada.\n\n¿Deseas marcar tu ubicación GPS actual para ${kind} de ${client.name.toUpperCase()} y enviarla a GPS Rastreo?`
    );
    if (!ok) return;

    setMarkingGpsKey(key);
    try {
      const currentLoc = await getFastLocation(activeLocation || null);
      if (!currentLoc || (currentLoc.lat === 0 && currentLoc.lng === 0)) {
        alert('No se pudo obtener tu ubicación GPS. Verifica que el GPS esté encendido e intenta de nuevo.');
        return;
      }

      const markLog: CollectionLog = {
        id: generateUUID(),
        loanId: loan.id,
        clientId: client.id,
        type: CollectionLogType.LOCATION_MARK,
        amount: 0,
        date: new Date().toISOString(),
        location: { lat: currentLoc.lat, lng: currentLoc.lng },
        notes: kind,
        recordedBy: state.currentUser?.id,
        collectorId: state.currentUser?.id
      };

      addCollectionAttempt(markLog);
      alert(`✅ Ubicación de ${kind} marcada y enviada a GPS Rastreo para asignar al cliente.`);
    } catch (err) {
      console.error('[Loans] Error marcando ubicación GPS:', err);
      alert('No se pudo marcar la ubicación GPS. Intenta de nuevo.');
    } finally {
      setMarkingGpsKey(null);
    }
  };

  const handleDirectWhatsApp = (phone: string) => {
    if (!phone) return alert("Número de teléfono no disponible");
    const targetPhone = normalizePhone(phone, state.settings.country);
    window.open(`https://wa.me/${targetPhone}`, '_blank');
  };

  const toggleHistory = (loanId: string) => {
    setExpandedHistory(prev => ({
      ...prev,
      [loanId]: !prev[loanId]
    }));
  };

  const handleRestoreClient = (client: any) => {
    if (!isAdminOrManager) return;
    if (updateClient && confirm(`¿DESEA MOSTRAR NUEVAMENTE A ${client.name.toUpperCase()} EN LA CARTERA ACTIVA?`)) {
      updateClient({ ...client, isHidden: false });
    }
  };

  const triggerPrintTicket = async (receiptText: string) => {
    // 4. Imprimir vía Bluetooth
    const { printText } = await import('../services/bluetoothPrinterService');
    try {
      await printText(receiptText);
      alert("Reimpresión enviada a la impresora.");
    } catch (printErr) {
      console.error("Error direct printing:", printErr);
      alert("Error: No se pudo conectar con la impresora Bluetooth.");
    }
  };

  const handlePrintOverdueReport = () => {
    const printWin = window.open('', '_blank');
    if (!printWin) return;

    const escapeHtml = (v: unknown) =>
      String(v ?? '---')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    const tableRows = (Array.isArray(filteredLoans) ? filteredLoans : []).map(loan => {
      const client = (Array.isArray(state.clients) ? state.clients : []).find(c => c.id === loan.clientId);
      const totalPaid = (loan as any)._consolidatedPaid;
      const mora = (loan as any)._consolidatedMora;
      const balance = (loan as any)._consolidatedBalance;
      return `
        <tr>
          <td style="border: 1px solid #ddd; padding: 8px;">${escapeHtml(client?.name || '---')}</td>
          <td style="border: 1px solid #ddd; padding: 8px;">${escapeHtml(client?.phone || '---')}</td>
          <td style="border: 1px solid #ddd; padding: 8px;">${escapeHtml(client?.address || '---')}</td>
          <td style="border: 1px solid #ddd; padding: 8px; text-align: center; color: red; font-weight: bold;">${escapeHtml(mora)}</td>
          <td style="border: 1px solid #ddd; padding: 8px; text-align: right;">${escapeHtml(formatCurrency(loan.installmentValue, state.settings))}</td>
          <td style="border: 1px solid #ddd; padding: 8px; text-align: right; font-weight: bold;">${escapeHtml(formatCurrency(balance, state.settings))}</td>
        </tr>
      `;
    }).join('');

    const html = `
      <html>
        <head>
          <title>REPORTE DE COBROS VENCIDOS - ${new Date().toLocaleDateString()}</title>
          <style>
            body { font-family: sans-serif; padding: 20px; }
            table { width: 100%; border-collapse: collapse; margin-top: 20px; }
            th { background-color: #f2f2f2; border: 1px solid #ddd; padding: 12px; text-align: left; font-size: 12px; text-transform: uppercase; }
            h1 { text-align: center; font-size: 20px; text-transform: uppercase; }
            .header-info { text-align: center; font-size: 12px; color: #666; margin-bottom: 30px; }
          </style>
        </head>
        <body>
          <h1>REPORTE DE CARTERA VENCIDA</h1>
          <div class="header-info">Generado el ${new Date().toLocaleString()} | ${state.settings.companyName || 'ANEXO COBRO'}</div>
          <table>
            <thead>
              <tr>
                <th>Cliente</th>
                <th>{(((t as any).loans?.filters || {})?.tableHeaders?.phone || 'Teléfono')}</th>
                <th>Dirección</th>
                <th>{(((t as any).loans?.filters || {})?.tableHeaders?.daysOverdue || 'Días Mora')}</th>
                <th>{(((t as any).loans?.filters || {})?.tableHeaders?.installmentValue || 'Valor Cuota')}</th>
                <th>Saldo Total</th>
              </tr>
            </thead>
            <tbody>
              ${tableRows}
            </tbody>
          </table>
        </body>
      </html>
    `;

    printWin.document.write(html);
    printWin.document.close();
    printWin.focus();
    setTimeout(() => {
      printWin.print();
      printWin.close();
    }, 500);
  };

  const setMethod = (method: 'cash' | 'virtual' | 'renewal' | 'qr') => {
    const wasRenewal = isRenewalPayment;
    setIsVirtualPayment(method === 'virtual');
    setIsRenewalPayment(method === 'renewal');
    setIsQrPayment(method === 'qr');

    if (method === 'renewal' && selectedLoanId) {
      const loan = (Array.isArray(state.loans) ? state.loans : []).find(l => l.id === selectedLoanId);
      if (loan) {
        const totalPaid = calculateTotalPaidFromLogs(loan, state.collectionLogs);
        setPaymentAmount(Math.max(0, loan.totalAmount - totalPaid));
      }
    } else if (wasRenewal && selectedLoanId) {
      // Solo restaurar la cuota si veníamos de RENOVAR; entre Efectivo / Transf. / QR conservar el monto escrito
      const loan = (Array.isArray(state.loans) ? state.loans : []).find(l => l.id === selectedLoanId);
      if (loan) setPaymentAmount(loan.installmentValue);
    }
  };

  const handleGenerateQrLoans = async () => {
    if (!selectedLoanId || !state.currentUser) return;
    const loan = (Array.isArray(state.loans) ? state.loans : []).find(l => l.id === selectedLoanId);
    if (!loan) return;

    setIsProcessingPayment(true);
    setIsWaitingForQrPayment(true);
    
    try {
      const uniqueRef = `bancard_ref_${generateUUID().slice(0,8)}`;

      // 1. Insertar el pago en estado PENDING en la tabla pagos_qr de Supabase
      const { data: pagoQrData, error } = await supabase
        .from('pagos_qr')
        .insert({
          loan_id: loan.id,
          collector_id: state.currentUser.id,
          amount: paymentAmount,
          status: 'PENDING',
          bancard_process_id: uniqueRef
        })
        .select()
        .single();

      if (error) {
        throw new Error(error.message);
      }

      // 2. Generar el código QR de prueba scannable
      setTimeout(() => {
        const mockPayload = `Bancard-QR|Monto:${paymentAmount}|Comercio:${state.settings.companyName || 'Anexo Cobro'}|Ref:${uniqueRef}`;
        setQrCodePayload(`https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(mockPayload)}`);
        setIsProcessingPayment(false);
      }, 1500);

      // 3. Suscribirse en Supabase Realtime a cambios en este pago QR
      if (qrChannelRef.current) {
        supabase.removeChannel(qrChannelRef.current);
      }

      const channel = supabase
        .channel(`pago_qr_loans_${pagoQrData.id}`)
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'pagos_qr',
            filter: `id=eq.${pagoQrData.id}`
          },
          async (payload: any) => {
            console.log("Cambio detectado en tiempo real en Loans:", payload);
            if (payload.new && payload.new.status === 'COMPLETED') {
              // Limpiar la suscripción y el QR
              if (qrChannelRef.current) {
                supabase.removeChannel(qrChannelRef.current);
                qrChannelRef.current = null;
              }
              setIsWaitingForQrPayment(false);
              setQrCodePayload(null);
              
              // Registrar abono real
              await handleQuickAction(
                loan.id,
                CollectionLogType.PAYMENT,
                paymentAmount,
                false,
                false
              );
            }
          }
        )
        .subscribe();

      qrChannelRef.current = channel;

    } catch (err: any) {
      console.error("[QR] Error al generar registro:", err);
      alert("Error al inicializar el pago QR: " + err.message);
      setIsProcessingPayment(false);
      setIsWaitingForQrPayment(false);
    }
  };

  const handleCancelQrLoans = async () => {
    if (qrChannelRef.current) {
      supabase.removeChannel(qrChannelRef.current);
      qrChannelRef.current = null;
    }

    if (selectedLoanId && state.currentUser) {
      try {
        await supabase
          .from('pagos_qr')
          .update({ status: 'CANCELLED' })
          .eq('loan_id', selectedLoanId)
          .eq('status', 'PENDING');
      } catch (err) {
        console.warn("[QR] No se pudo cancelar el registro en DB:", err);
      }
    }

    setIsWaitingForQrPayment(false);
    setQrCodePayload(null);
    setIsProcessingPayment(false);
    setMethod('cash');
  };

  const handleQuickAction = async (loanId: string, type: CollectionLogType, customAmount?: number, isVirtual: boolean = false, isRenewal: boolean = false, notes?: string) => {
    if (isProcessingPayment) return;
    const loan = (Array.isArray(state.loans) ? state.loans : []).find(l => l.id === loanId);
    if (!loan) return;

    setIsProcessingPayment(true);
    try {
      const client = (Array.isArray(state.clients) ? state.clients : []).find(c => c.id === loan.clientId);
      const amountToPay = customAmount || loan.installmentValue;
      const logId = generateUUID();
      let currentLocation = { lat: 0, lng: 0 };

      // VALIDACIÓN DE SALDO: Usar EXACTAMENTE el mismo cálculo que usa la cartera (con soporte de migración)
      const currentTotalPaid = calculateTotalPaidFromLogs(loan, state.collectionLogs);
      const remainingBalance = Math.max(0, loan.totalAmount - currentTotalPaid);

      if (type === CollectionLogType.PAYMENT && amountToPay > (remainingBalance + 0.01)) {
        alert(`ERROR: El abono (${formatCurrency(amountToPay, state.settings)}) no puede superar el saldo pendiente (${formatCurrency(remainingBalance, state.settings)}).`);
        setIsProcessingPayment(false);
        return;
      }

      // Intentar obtener ubicación real de forma rápida y no bloqueante
      currentLocation = await getFastLocation(activeLocation);

      // GPS fallback: solo advertir, NO bloquear el pago
      if (currentLocation.lat === 0 && currentLocation.lng === 0) {
        console.warn("GPS no disponible. El pago se registrará sin ubicación exacta.");
      }

      const log: CollectionLog = {
        id: logId,
        clientId: loan.clientId,
        loanId: loan.id,
        type: type,
        amount: type === CollectionLogType.PAYMENT ? amountToPay : undefined,
        date: new Date().toISOString(),
        location: currentLocation,
        isVirtual,
        isRenewal,
        companySnapshot: state.settings,
        notes: notes
      };

      addCollectionAttempt(log, true);
      setLastLogId(logId);
      const syncPromise = (type === CollectionLogType.PAYMENT && onForceSync)
        ? Promise.race([
            onForceSync(true).catch(() => {}),
            new Promise<void>(resolve => window.setTimeout(resolve, 3000))
          ])
        : Promise.resolve();
      if (type !== CollectionLogType.PAYMENT && onForceSync) {
        onForceSync(true).catch(() => {});
      }

      if (client && type === CollectionLogType.PAYMENT) {
        // Saldo del ticket = saldo de la cartera (misma función) + este abono
        const totalPaidHistory = currentTotalPaid + amountToPay;

        const progress = totalPaidHistory / (loan.installmentValue || 1);
        const paidInstCount = progress % 1 === 0 ? progress : Math.floor(progress * 10) / 10;

        const overdueDays = getDaysOverdue(loan, state.settings, totalPaidHistory);

        const receiptData: ReceiptData = {
          clientName: client.name,
          collectorName: getReceiptCollectorName(loan, client, state.users, state.currentUser, state.loans),
          amountPaid: amountToPay,
          previousBalance: Math.max(0, loan.totalAmount - (totalPaidHistory - amountToPay)),
          loanId: loan.id,
          startDate: loan.createdAt,
          expiryDate: (Array.isArray(loan.installments) && loan.installments.length > 0)
            ? loan.installments[loan.installments.length - 1].dueDate
            : new Date().toISOString(),
          daysOverdue: overdueDays,
          remainingBalance: Math.max(0, loan.totalAmount - totalPaidHistory),
          paidInstallments: paidInstCount,
          totalInstallments: loan.totalInstallments,
          isRenewal,
          isVirtual,
          installmentValue: loan.installmentValue,
          totalPaidAmount: totalPaidHistory,
          principal: loan.totalAmount,
          // Pre-populate with settings explicitly, fallback to null/empty to allow generateReceiptText to use settings
          companyNameManual: state.settings.companyName || null,
          companyAliasManual: state.settings.companyAlias || null,
          contactLabelManual: null,
          contactPhoneManual: state.settings.contactPhone || null,
          companyIdentifierLabelManual: null,
          companyIdentifierManual: state.settings.companyIdentifier || null,
          shareLabelManual: state.settings.shareLabel || null,
          shareValueManual: state.settings.shareValue || null,
          supportLabelManual: null,
          supportPhoneManual: state.settings.technicalSupportPhone || null,
          fullDateTimeManual: new Date().toLocaleString()
        };

        // Direct register and UI flow
        const finalReceipt = generateReceiptText(receiptData, state.settings);
        setReceipt(finalReceipt);
        setShowPaymentInput(false);

        // Silent print (no bloqueante)
        import('../services/bluetoothPrinterService').then(({ printText }) => {
          printText(finalReceipt).catch(() => { });
        }).catch(() => { });

        // WhatsApp: espera al menos 900ms (animación $) y confirmación de subida a Supabase (máx. 3s)
        // para evitar que Android congele la app antes de completar el envío en redes lentas / exterior.
        if (client) {
          const targetPhone = normalizePhone(client.phone || '', state.settings.country);
          const wpUrl = `https://wa.me/${targetPhone}?text=${encodeURIComponent("registro")}`;
          const minAnimDelay = new Promise<void>(resolve => window.setTimeout(resolve, 900));
          Promise.all([minAnimDelay, syncPromise]).finally(() => {
            if (Capacitor.isNativePlatform()) {
              window.open(wpUrl, '_system');
            } else {
              window.open(wpUrl, '_blank');
            }
          });
        }
      } else if (type === CollectionLogType.NO_PAGO) {
        const client = state.clients.find(c => c.id === loan.clientId);
        if (!client) return;
        const totalPaid = calculateTotalPaidFromLogs(loan, state.collectionLogs);
        const currentBalance = Math.max(0, loan.totalAmount - totalPaid);
        const overdueDays = getDaysOverdue(loan, state.settings, totalPaid);

        let msg = '';
        if (client.customNoPayMessage) {
          msg = client.customNoPayMessage
              .replace('{cliente}', client.name)
              .replace('{saldo}', formatCurrency(currentBalance, state.settings))
              .replace('{atraso}', overdueDays.toString());
        } else {
          const defaultMsg = state.settings.language === 'fr' 
            ? `Bonjour {cliente}, nous vous informons qu'aucun paiement n'a été enregistré aujourd'hui. Votre solde en attente est de {saldo} et vous avez {atraso} jours de retard. Veuillez vous mettre à jour pour éviter tout désagrément, merci`
            : state.settings.language === 'pt'
            ? `Olá {cliente}, informamos que nenhum pagamento foi registrado hoje. Seu saldo pendente é de {saldo} e você tem {atraso} dias de atraso. Por favor, atualize-se para evitar transtornos, obrigado`
            : `Hola {cliente}, te informamos que hoy no se registró tu pago. Tu saldo pendiente es de {saldo} y cuentas con {atraso} días de atraso. Por favor, ponte al día para evitar inconvenientes gracias`;
          msg = ((t as any).loans?.card?.noPaymentMsg || defaultMsg)
              .replace('{cliente}', client.name)
              .replace('{saldo}', formatCurrency(currentBalance, state.settings))
              .replace('{atraso}', overdueDays.toString());
        }
        
        setTimeout(() => {
          const phone = (client.phone || '').replace(/\D/g, '');
          window.open(`https://wa.me/${normalizePhone(phone, state.settings.country)}?text=${encodeURIComponent(msg)}`, '_blank');
        }, 2000);
        resetUI();
      }
    } catch (e) {
      console.error(e);
      resetUI();
    } finally {
      setIsProcessingPayment(false);
    }
  };

  const handleReprintLastReceipt = async (loanId: string) => {
    try {
      const loansSafe = Array.isArray(state.loans) ? state.loans : [];
      const clientsSafe = Array.isArray(state.clients) ? state.clients : [];
      const logsSafe = Array.isArray(state.collectionLogs) ? state.collectionLogs : [];

      let loan = loansSafe.find(l => l.id === loanId);
      if (!loan) {
        alert("No se encontró el crédito para reimprimir.");
        return;
      }

      const client = clientsSafe.find(c => c.id === (loan!.clientId || (loan as any).client_id));
      if (!client) {
        alert("No se encontró el cliente asociado a este crédito.");
        return;
      }

      // 1. Encontrar el ÚLTIMO pago registrado para este crédito (priorizando pagos reales sobre log de migración)
      const isMigLog = (l: any) => String(l.id || '').startsWith('LOG-MIG-') || String(l.notes || '').includes('MIGRACIÓN EXCEL') || l.is_migration || l.isMigration;
      let allPaymentLogs = logsSafe.filter(l =>
        (l.loanId === loan!.id || (l as any).loan_id === loan!.id) &&
        l.type === CollectionLogType.PAYMENT &&
        !l.isOpening &&
        !l.deletedAt &&
        !(l as any).deleted_at
      );

      // Fallback para clientes liquidados/cancelados: buscar el último pago registrado del cliente en cualquiera de sus créditos
      if (allPaymentLogs.length === 0) {
        allPaymentLogs = logsSafe.filter(l =>
          (l.clientId === client.id || (l as any).client_id === client.id) &&
          l.type === CollectionLogType.PAYMENT &&
          !l.isOpening &&
          !l.deletedAt &&
          !(l as any).deleted_at
        );
      }

      const sortedPaymentLogs = [...allPaymentLogs].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      const latestMig = sortedPaymentLogs.find(isMigLog);
      const migTime = latestMig ? new Date(latestMig.date).getTime() : 0;
      const lastPaymentLog = sortedPaymentLogs.find(l => !isMigLog(l) && new Date(l.date).getTime() >= migTime)
        || sortedPaymentLogs.find(l => !isMigLog(l))
        || sortedPaymentLogs[0];

      if (!lastPaymentLog) {
        alert("No hay pagos registrados para este cliente.");
        return;
      }

      // Si el último pago pertenece a otro crédito del cliente (ej. cliente ya liquidado), usar ese crédito para cuadrar montos
      const logLoanId = lastPaymentLog.loanId || (lastPaymentLog as any).loan_id;
      if (logLoanId && logLoanId !== loan.id) {
        const matchedLoan = loansSafe.find(l => l.id === logLoanId);
        if (matchedLoan) loan = matchedLoan;
      }

      // 2. Usar EXACTAMENTE el mismo cálculo de saldo que muestra la cartera de clientes
      const totalPaidAtThatMoment = calculateTotalPaidFromLogs(loan, logsSafe);
      const amountPaidInLastLog = isMigLog(lastPaymentLog) ? (loan.installmentValue || 0) : (lastPaymentLog.amount || 0);

      const installments = Array.isArray(loan.installments) ? loan.installments : [];
      const lastDueDate = installments.length > 0 ? installments[installments.length - 1].dueDate : (loan.createdAt || new Date().toISOString());

      const progress = totalPaidAtThatMoment / (loan.installmentValue || 1);
      const paidInstCount = progress % 1 === 0 ? progress : Math.floor(progress * 10) / 10;

      // Combinar con state.settings para que nunca falten country/language/currencySymbol si companySnapshot es parcial
      const settingsToUse = lastPaymentLog.companySnapshot
        ? { ...state.settings, ...lastPaymentLog.companySnapshot }
        : state.settings;

      const remainingBalance = Math.max(0, (loan.totalAmount || 0) - totalPaidAtThatMoment);
      const parsedLogDate = lastPaymentLog.date ? new Date(lastPaymentLog.date) : new Date();
      const safeDateStr = isNaN(parsedLogDate.getTime()) ? new Date().toLocaleString() : parsedLogDate.toLocaleString();

      const receiptData: ReceiptData = {
        clientName: client.name,
        collectorName: getReceiptCollectorName(loan, client, state.users, state.currentUser, state.loans, lastPaymentLog.recordedBy || (lastPaymentLog as any).recorded_by),
        amountPaid: amountPaidInLastLog,
        previousBalance: Math.max(0, (loan.totalAmount || 0) - (totalPaidAtThatMoment - amountPaidInLastLog)),
        loanId: loan.id,
        startDate: loan.createdAt || new Date().toISOString(),
        expiryDate: lastDueDate,
        daysOverdue: remainingBalance <= 0.01 ? 0 : getDaysOverdue(loan, settingsToUse, totalPaidAtThatMoment),
        remainingBalance,
        paidInstallments: paidInstCount,
        totalInstallments: loan.totalInstallments || 0,
        isRenewal: lastPaymentLog.isRenewal,
        isVirtual: lastPaymentLog.isVirtual,
        installmentValue: loan.installmentValue || 0,
        totalPaidAmount: totalPaidAtThatMoment,
        principal: loan.totalAmount || 0,

        companyNameManual: settingsToUse.companyName || null,
        companyAliasManual: settingsToUse.companyAlias || null,
        contactLabelManual: null,
        contactPhoneManual: settingsToUse.contactPhone || null,
        companyIdentifierLabelManual: null,
        companyIdentifierManual: settingsToUse.companyIdentifier || null,
        shareLabelManual: settingsToUse.shareLabel || null,
        shareValueManual: settingsToUse.shareValue || null,
        supportLabelManual: null,
        supportPhoneManual: settingsToUse.technicalSupportPhone || null,
        fullDateTimeManual: safeDateStr
      };

      // Mostrar el último ticket en pantalla SIN disparar Bluetooth automáticamente
      // (evita cierres nativos en Android cuando no hay impresora conectada o permiso BT;
      // el usuario puede imprimir con el botón "Re-Imprimir Ticket" o compartir por WhatsApp/Foto).
      const finalReceipt = generateReceiptText(receiptData, settingsToUse);
      setReceipt(finalReceipt);

      return true;
    } catch (err) {
      console.error('[Loans] Error al abrir último ticket:', err);
      alert('No se pudo generar la vista del último ticket. Intente nuevamente.');
      return false;
    }
  };

  const handleShareLastReceiptAsPhoto = async (loanId: string) => {
    try {
      const loansSafe = Array.isArray(state.loans) ? state.loans : [];
      const clientsSafe = Array.isArray(state.clients) ? state.clients : [];
      const logsSafe = Array.isArray(state.collectionLogs) ? state.collectionLogs : [];

      let loan = loansSafe.find(l => l.id === loanId);
      if (!loan) return;

      const client = clientsSafe.find(c => c.id === (loan!.clientId || (loan as any).client_id));
      if (!client) return;

      const isMigLog = (l: any) => String(l.id || '').startsWith('LOG-MIG-') || String(l.notes || '').includes('MIGRACIÓN EXCEL') || l.is_migration || l.isMigration;
      let allPaymentLogs = logsSafe.filter(l =>
        (l.loanId === loan!.id || (l as any).loan_id === loan!.id) &&
        l.type === CollectionLogType.PAYMENT &&
        !l.isOpening &&
        !l.deletedAt &&
        !(l as any).deleted_at
      );

      if (allPaymentLogs.length === 0) {
        allPaymentLogs = logsSafe.filter(l =>
          (l.clientId === client.id || (l as any).client_id === client.id) &&
          l.type === CollectionLogType.PAYMENT &&
          !l.isOpening &&
          !l.deletedAt &&
          !(l as any).deleted_at
        );
      }

      const sortedPaymentLogs = [...allPaymentLogs].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      const latestMig = sortedPaymentLogs.find(isMigLog);
      const migTime = latestMig ? new Date(latestMig.date).getTime() : 0;
      const lastPaymentLog = sortedPaymentLogs.find(l => !isMigLog(l) && new Date(l.date).getTime() >= migTime)
        || sortedPaymentLogs.find(l => !isMigLog(l))
        || sortedPaymentLogs[0];

      if (!lastPaymentLog) {
        alert("No hay pagos registrados para este cliente.");
        return;
      }

      const logLoanId = lastPaymentLog.loanId || (lastPaymentLog as any).loan_id;
      if (logLoanId && logLoanId !== loan.id) {
        const matchedLoan = loansSafe.find(l => l.id === logLoanId);
        if (matchedLoan) loan = matchedLoan;
      }

      const totalPaidAtThatMoment = calculateTotalPaidFromLogs(loan, logsSafe);
      const amountPaidInLastLog = isMigLog(lastPaymentLog) ? (loan.installmentValue || 0) : (lastPaymentLog.amount || 0);

      const installments = Array.isArray(loan.installments) ? loan.installments : [];
      const lastDueDate = installments.length > 0 ? installments[installments.length - 1].dueDate : (loan.createdAt || new Date().toISOString());

      const progress = totalPaidAtThatMoment / (loan.installmentValue || 1);
      const paidInstCount = progress % 1 === 0 ? progress : Math.floor(progress * 10) / 10;

      const settingsToUse = lastPaymentLog.companySnapshot
        ? { ...state.settings, ...lastPaymentLog.companySnapshot }
        : state.settings;

      const remainingBalance = Math.max(0, (loan.totalAmount || 0) - totalPaidAtThatMoment);
      const parsedLogDate = lastPaymentLog.date ? new Date(lastPaymentLog.date) : new Date();
      const safeDateStr = isNaN(parsedLogDate.getTime()) ? new Date().toLocaleString() : parsedLogDate.toLocaleString();

      const receiptData: ReceiptData = {
        clientName: client.name,
        collectorName: getReceiptCollectorName(loan, client, state.users, state.currentUser, state.loans, lastPaymentLog.recordedBy || (lastPaymentLog as any).recorded_by),
        amountPaid: amountPaidInLastLog,
        previousBalance: Math.max(0, (loan.totalAmount || 0) - (totalPaidAtThatMoment - amountPaidInLastLog)),
        loanId: loan.id,
        startDate: loan.createdAt || new Date().toISOString(),
        expiryDate: lastDueDate,
        daysOverdue: remainingBalance <= 0.01 ? 0 : getDaysOverdue(loan, settingsToUse, totalPaidAtThatMoment),
        remainingBalance,
        paidInstallments: paidInstCount,
        totalInstallments: loan.totalInstallments || 0,
        isRenewal: lastPaymentLog.isRenewal,
        isVirtual: lastPaymentLog.isVirtual,
        installmentValue: loan.installmentValue || 0,
        totalPaidAmount: totalPaidAtThatMoment,
        principal: loan.totalAmount || 0,

        companyNameManual: settingsToUse.companyName || null,
        companyAliasManual: settingsToUse.companyAlias || null,
        contactLabelManual: null,
        contactPhoneManual: settingsToUse.contactPhone || null,
        companyIdentifierLabelManual: null,
        companyIdentifierManual: settingsToUse.companyIdentifier || null,
        shareLabelManual: settingsToUse.shareLabel || null,
        shareValueManual: settingsToUse.shareValue || null,
        supportLabelManual: null,
        supportPhoneManual: settingsToUse.technicalSupportPhone || null,
        fullDateTimeManual: safeDateStr
      };

      const finalReceipt = generateReceiptText(receiptData, settingsToUse);
      setReceipt(finalReceipt);

      setTimeout(() => {
        handleShareReceiptPhoto();
      }, 600);
    } catch (err) {
      console.error('[Loans] Error al compartir foto de último ticket:', err);
      alert('No se pudo generar la foto del último ticket.');
    }
  };

  const handleShareReceiptPDF = async () => {
    if (!receiptCardRef.current || !receipt || isSharing) return;
    setIsSharing(true);

    try {
      const html2canvas = (await import('html2canvas')).default;
      const { jsPDF } = await import('jspdf');

      // 1. Mostrar temporalmente para captura
      const container = document.getElementById('receipt-container-hidden-loans');
      if (container) {
        container.style.display = 'block';
        container.style.visibility = 'visible';
        container.style.left = '0';
        container.style.opacity = '1';
        container.style.zIndex = '9999';
      }

      await new Promise(r => setTimeout(r, 400));

      const canvas = await html2canvas(receiptCardRef.current, {
        scale: 2,
        useCORS: true,
        logging: false,
        allowTaint: true,
        windowWidth: 400,
        width: 400,
        height: receiptCardRef.current.scrollHeight,
      });

      if (container) {
        container.style.display = 'none';
        container.style.opacity = '0';
        container.style.left = '-5000px';
      }

      if (!canvas) throw new Error("No se pudo crear el lienzo.");

      const fileName = `Recibo_${new Date().getTime()}.pdf`;
      const pdf = new jsPDF('p', 'mm', [80, 200]); // Formato ticket de 80mm
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const imgWidth = pdfWidth;
      const imgHeight = (canvas.height * pdfWidth) / canvas.width;

      pdf.addImage(canvas, 'JPEG', 0, 0, imgWidth, imgHeight);

      const pdfBase64Data = pdf.output('datauristring');
      const pdfBase64 = pdfBase64Data.split(',')[1];

      if (Capacitor.isNativePlatform()) {
        const { Filesystem, Directory } = await import('@capacitor/filesystem');
        const { Share } = await import('@capacitor/share');

        const savedFile = await Filesystem.writeFile({
          path: fileName,
          data: pdfBase64,
          directory: Directory.Cache
        });

        await Share.share({
          title: 'Recibo de Pago',
          text: `Recibo de Pago`,
          url: savedFile.uri,
          dialogTitle: 'Enviar Recibo por WhatsApp'
        });
      } else {
        const blob = await (await fetch(pdfBase64Data)).blob();
        const blobUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = blobUrl;
        link.download = fileName;
        link.click();

        // Manual WhatsApp "ticket"
        const client = (Array.isArray(state.clients) ? state.clients : []).find(c =>
          receipt.includes(c.name.toUpperCase().substring(0, 10))
        );
        const phone = (client?.phone || '').replace(/\D/g, '') || '';
        window.open(`https://wa.me/${normalizePhone(phone, state.settings.country)}?text=${encodeURIComponent("registro")}`, '_blank');
      }
    } catch (err) {
      console.error("Error sharing PDF:", err);
      alert("Error al compartir PDF: " + err);
    } finally {
      setIsSharing(false);
    }
  };

  const handleShareReceiptPhoto = async () => {
    if (!receiptCardRef.current || !receipt || isSharing) return;
    setIsSharing(true);

    try {
      const html2canvas = (await import('html2canvas')).default;

      // 1. Mostrar temporalmente para captura
      const container = document.getElementById('receipt-container-hidden-loans');
      if (container) {
        container.style.display = 'block';
        container.style.visibility = 'visible';
        container.style.left = '0';
        container.style.opacity = '1';
        container.style.zIndex = '9999';
      }

      await new Promise(r => setTimeout(r, 400));

      const canvas = await html2canvas(receiptCardRef.current, {
        scale: 2,
        useCORS: true,
        logging: false,
        allowTaint: true,
        windowWidth: 400,
        width: 400,
        height: receiptCardRef.current.scrollHeight,
      });

      if (container) {
        container.style.display = 'none';
        container.style.opacity = '0';
        container.style.left = '-5000px';
      }

      const base64Image = canvas.toDataURL('image/jpeg', 0.9);
      const fileName = `Recibo_${new Date().getTime()}.jpg`;

      if (Capacitor.isNativePlatform()) {
        const result = await Filesystem.writeFile({
          path: fileName,
          data: base64Image.split(',')[1],
          directory: Directory.Cache,
        });

        await Share.share({
          title: 'Recibo de Pago',
          text: 'Comprobante de Operación',
          url: result.uri,
          dialogTitle: 'Compartir Recibo',
        });
      } else {
        const link = document.createElement('a');
        link.download = fileName;
        link.href = base64Image;
        link.click();
      }
    } catch (error) {
      console.error('Error al compartir foto:', error);
      alert('Error al generar la imagen del recibo.');
    } finally {
      setIsSharing(false);
    }
  };

  return (
    <div className="space-y-4 md:space-y-6 pb-20 animate-fadeIn px-1">
      {/* SELECTOR DE OPCIONES DE COBRO */}
      <div className="bg-white p-2 rounded-md md:rounded-md border border-slate-100 shadow-sm flex items-center gap-1 overflow-x-auto">
        <button
          onClick={() => setViewMode('gestion')}
          className={`flex-1 py-3 md:py-4 rounded-md md:rounded-md font-black text-[10px] md:text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 min-w-[100px] ${viewMode === 'gestion' ? 'bg-emerald-600 text-white shadow-lg' : 'text-slate-400 hover:bg-slate-50'}`}
        >
          <i className="fa-solid fa-hand-holding-dollar"></i>
          {((t as any).loans?.tabs || {}).management}
        </button>
        <button
          onClick={() => setViewMode('renovaciones')}
          className={`flex-1 py-3 md:py-4 rounded-md md:rounded-md font-black text-[10px] md:text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 min-w-[100px] ${viewMode === 'renovaciones' ? 'bg-blue-600 text-white shadow-lg' : 'text-slate-400 hover:bg-slate-50'}`}
        >
          <i className="fa-solid fa-rotate"></i>
          {((t as any).loans?.tabs || {}).renewals}
        </button>
        <button
          onClick={() => setViewMode('vencidos')}
          className={`flex-1 py-3 md:py-4 rounded-md md:rounded-md font-black text-[10px] md:text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 min-w-[100px] ${viewMode === 'vencidos' ? 'bg-red-600 text-white shadow-lg' : 'text-slate-400 hover:bg-slate-50'}`}
        >
          <i className="fa-solid fa-calendar-xmark"></i>
          {((t as any).loans?.tabs || {}).overdue}
        </button>
        <button
          onClick={() => setViewMode('ocultos')}
          className={`flex-1 py-3 md:py-4 rounded-md md:rounded-md font-black text-[10px] md:text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 min-w-[100px] ${viewMode === 'ocultos' ? 'bg-slate-800 text-white shadow-lg' : 'text-slate-400 hover:bg-slate-50'}`}
        >
          <i className="fa-solid fa-eye-slash"></i>
          {((t as any).loans?.tabs || {}).hidden}
        </button>
      </div>

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white p-4 md:p-6 rounded-md md:rounded-md border border-slate-100 shadow-sm">
        <div className="w-full md:w-auto text-center md:text-left">
          <h2 className="text-xl md:text-2xl font-black text-slate-900 uppercase tracking-tighter flex items-center justify-center md:justify-start gap-3">
            <i className={`fa-solid ${viewMode === 'gestion' ? 'fa-money-bill-wave text-blue-600' : viewMode === 'renovaciones' ? 'fa-rotate text-emerald-600' : viewMode === 'vencidos' ? 'fa-triangle-exclamation text-red-600' : 'fa-eye-slash text-slate-900'}`}></i>
            {viewMode === 'gestion' ? (t as any).loans.title : viewMode === 'renovaciones' ? (t as any).loans.headers.renewalsTitle : viewMode === 'vencidos' ? (t as any).loans.headers.overdueTitle : (t as any).loans.headers.hiddenTitle}
          </h2>
          <p className="text-[9px] md:text-[10px] font-black text-slate-400 uppercase tracking-widest mt-1">
            {viewMode === 'gestion' ? (t as any).loans.subtitle : viewMode === 'renovaciones' ? (t as any).loans.headers.renewalsSub : viewMode === 'vencidos' ? (t as any).loans.headers.overdueSub : (t as any).loans.headers.hiddenSub}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto items-center">
          {viewMode === 'vencidos' && filteredLoans.length > 0 && (
            <button
              onClick={handlePrintOverdueReport}
              className="w-full sm:w-auto bg-slate-900 text-white px-6 py-3.5 rounded-md font-black text-[10px] uppercase tracking-widest shadow-xl active:scale-95 transition-all flex items-center justify-center gap-2"
            >
              <i className="fa-solid fa-print"></i>
              {(t as any).loans.actions.print}
            </button>
          )}
          <div className="relative w-full md:w-80">
            <FastInput
              type="search"
              inputMode="search"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              delay={250}
              placeholder={state.settings.language === 'fr' ? 'Rechercher...' : state.settings.language === 'pt' ? 'Pesquisar...' : 'Buscar...'}
              value={searchTerm}
              onValueChange={setSearchTerm}
              className="w-full bg-slate-50 border border-slate-200 rounded-md md:rounded-md py-3 md:py-4 pl-10 md:pl-12 pr-4 text-base md:text-sm font-black text-slate-800 outline-none focus:ring-2 focus:ring-blue-500 shadow-inner"
            />
            <i className="fa-solid fa-search absolute left-4 top-1/2 -translate-y-1/2 text-slate-300"></i>
          </div>
        </div>
      </div>

      {/* FILTROS POR FRECUENCIA + FILTRO FIJO DE DÍAS SIN PAGAR - solo en Gestión */}
      {viewMode === 'gestion' && (
        <div className="space-y-2">
          <div className="bg-white p-1.5 md:p-2 rounded-md border border-slate-100 shadow-sm grid grid-cols-5 gap-1 md:gap-2">
            {([
              { key: 'all',              label: ((t as any).loans?.filters || {}).all,          active: 'bg-slate-900 text-white shadow-lg',   idle: 'text-slate-500 hover:bg-slate-50' },
              { key: 'Diaria',           label: ((t as any).loans?.filters || {}).daily,        active: 'bg-amber-500 text-white shadow-lg',   idle: 'text-slate-500 hover:bg-amber-50 hover:text-amber-600' },
              { key: Frequency.WEEKLY,    label: ((t as any).loans?.filters || {}).weekly,       active: 'bg-violet-600 text-white shadow-lg',  idle: 'text-slate-500 hover:bg-violet-50 hover:text-violet-600' },
              { key: Frequency.BIWEEKLY,  label: ((t as any).loans?.filters || {}).biweekly,     active: 'bg-blue-600 text-white shadow-lg',    idle: 'text-slate-500 hover:bg-blue-50 hover:text-blue-600' },
              { key: Frequency.MONTHLY,   label: ((t as any).loans?.filters || {}).monthly,      active: 'bg-slate-600 text-white shadow-lg',   idle: 'text-slate-500 hover:bg-slate-50 hover:text-slate-600' },
            ] as const).map(tab => {
              const count =
                tab.key === 'all'
                  ? filteredLoans.filter(l => !(l as any)._isNewClient).length
                  : tab.key === 'Diaria'
                    ? filteredLoans.filter(l => !(l as any)._isNewClient && (l.frequency === Frequency.DAILY || l.frequency === Frequency.DAILY_MF || l.frequency === 'Diaria' as any)).length
                    : filteredLoans.filter(l => !(l as any)._isNewClient && l.frequency === tab.key).length;
              return (
                <button
                  key={tab.key}
                  onClick={() => setFrequencyFilter(tab.key as any)}
                  className={`py-2 md:py-2.5 px-1 rounded-md font-black uppercase transition-all flex flex-col items-center justify-center gap-1 ${frequencyFilter === tab.key ? tab.active : tab.idle}`}
                >
                  <span className="text-[8px] sm:text-[10px] tracking-tight sm:tracking-widest leading-none truncate max-w-full">
                    {tab.label}
                  </span>
                  <span className={`text-[9px] sm:text-[10px] font-black px-2 py-0.5 rounded-full leading-none font-mono ${frequencyFilter === tab.key ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'}`}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Barra fija de filtro por días desde el último pago */}
          <div className="bg-slate-900 text-white px-3 py-2 rounded-md border border-rose-500/40 shadow-lg flex items-center justify-center gap-2.5 flex-wrap">
            <span className="text-[9px] md:text-[10px] font-black uppercase tracking-wider text-rose-300">
              Filtrar por días sin pagar:
            </span>
            <FastInput
              type="number"
              min="0"
              placeholder=""
              value={minDaysSinceLastPay}
              onChange={(e) => setMinDaysSinceLastPay(e.target.value)}
              style={{ backgroundColor: '#ffffff', color: '#0f172a' }}
              className="w-24 px-2.5 py-1.5 bg-white text-slate-900 placeholder:text-slate-400 border border-rose-400 rounded-md text-xs font-black font-mono text-center shadow-sm focus:outline-none focus:ring-2 focus:ring-rose-400"
            />
            {minDaysFilterNum !== null && (
              <>
                <span className="text-[9px] font-black uppercase tracking-wider text-amber-300 font-mono">
                  {frequencyFilteredLoans.length} clientes
                </span>
                <button
                  type="button"
                  onClick={() => setMinDaysSinceLastPay('')}
                  className="px-2.5 py-1 bg-slate-700 hover:bg-slate-600 text-white rounded text-[9px] font-black uppercase tracking-wider shrink-0"
                >
                  Limpiar
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {(viewMode === 'gestion' || viewMode === 'renovaciones') && (
        <>
          <div className="grid grid-cols-1 gap-4 md:gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {paginatedLoans.length === 0 ? (
              <div className="col-span-full py-16 md:py-20 bg-white rounded-md md:rounded-md border-2 border-dashed border-slate-100 flex flex-col items-center justify-center text-slate-400 text-center px-4">
                <i className="fa-solid fa-folder-open text-4xl md:text-5xl mb-4 opacity-10"></i>
                <p className="text-[10px] md:text-xs font-black uppercase tracking-widest">
                  {viewMode === 'renovaciones' ? ((t as any).loans?.emptyStates || {}).noRenewals : ((t as any).loans?.emptyStates || {}).noPending}
                </p>
              </div>
            ) : (
              (Array.isArray(paginatedLoans) ? paginatedLoans : []).map((loan) => {
                const client = (Array.isArray(state.clients) ? state.clients : []).find(c => c.id === loan.clientId);
                
                // Usar métricas consolidadas calculadas en filteredLoans
                const totalPaid = (loan as any)._consolidatedPaid;
                const balance = (loan as any)._consolidatedBalance;
                const daysOverdue = (loan as any)._consolidatedMora;
                
                // Recopilar logs de TODOS los préstamos de este cliente (para el historial de la tarjeta)
                const clientLoans = (Array.isArray(state.loans) ? state.loans : []).filter(l => l.clientId === loan.clientId && (l.status === LoanStatus.ACTIVE || l.status === LoanStatus.DEFAULT));
                const cardLoanLogs = (Array.isArray(state.collectionLogs) ? state.collectionLogs : [])
                  .filter(l => clientLoans.some(cl => cl.id === l.loanId) && (l.type === CollectionLogType.PAYMENT || l.type === CollectionLogType.NO_PAGO || l.type === CollectionLogType.PENALTY) && !l.isOpening && !l.deletedAt);
                
                const progress = Math.min(100, (totalPaid / loan.totalAmount) * 100);
                const installmentsPaid = Number((totalPaid / loan.installmentValue).toFixed(1));
                
                // Último movimiento global del cliente (para botón borrar) y último pago real (para badge)
                const sortedCardLogs = [...cardLoanLogs].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
                const lastPayLog = sortedCardLogs[0];
                const lastRealPaymentLog = sortedCardLogs.find(l => l.type === CollectionLogType.PAYMENT && (l.amount || 0) > 0);

                return (
                  <div key={loan.id} className="bg-slate-900 rounded-md md:rounded-md border border-slate-800 shadow-xl hover:shadow-2xl transition-all group overflow-hidden flex flex-col">
                    <div className="p-4 md:p-6 space-y-3 md:space-y-4 flex-1">
                      {(() => {
                        const hasHomeGps = hasValidGpsCoords(client?.domicilioLocation);
                        const hasBizGps = hasValidGpsCoords(client?.location);
                        const isMarkingHome = markingGpsKey === `${loan.id}-CASA`;
                        const isMarkingBiz = markingGpsKey === `${loan.id}-NEGOCIO`;
                        return (
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="w-10 h-10 md:w-11 md:h-11 shrink-0 bg-slate-800 text-slate-300 rounded-md flex items-center justify-center text-lg md:text-xl font-black shadow-inner group-hover:bg-blue-600 group-hover:text-white transition-all uppercase border border-slate-700">
                              {client?.name.charAt(0)}
                            </div>

                            <div className="flex items-center gap-1.5 flex-1 justify-center">
                              <button
                                disabled={isMarkingHome}
                                onClick={() => handleGpsButtonClick(client, loan, 'CASA')}
                                title={hasHomeGps ? 'Ver ubicación de Casa en Google Maps' : 'Sin ubicación de Casa — Toca para marcar tu GPS actual'}
                                className={`h-10 px-2.5 rounded-md text-[8px] font-black uppercase flex flex-col items-center justify-center gap-0.5 transition-all shadow-sm border shrink-0 ${
                                  hasHomeGps
                                    ? 'bg-emerald-950/70 text-emerald-400 hover:bg-emerald-600 hover:text-white border-emerald-500/60'
                                    : 'bg-red-950/80 text-red-400 hover:bg-red-600 hover:text-white border-red-500/60'
                                }`}
                              >
                                <i className={`fa-solid ${isMarkingHome ? 'fa-spinner fa-spin' : 'fa-house-chimney'} text-xs`}></i>
                                <span className="leading-none">{((t as any).loans?.card || {}).home}</span>
                              </button>

                              <button
                                disabled={isMarkingBiz}
                                onClick={() => handleGpsButtonClick(client, loan, 'NEGOCIO')}
                                title={hasBizGps ? 'Ver ubicación de Negocio en Google Maps' : 'Sin ubicación de Negocio — Toca para marcar tu GPS actual'}
                                className={`h-10 px-2.5 rounded-md text-[8px] font-black uppercase flex flex-col items-center justify-center gap-0.5 transition-all shadow-sm border shrink-0 ${
                                  hasBizGps
                                    ? 'bg-sky-950/70 text-sky-400 hover:bg-blue-600 hover:text-white border-sky-500/60'
                                    : 'bg-red-950/80 text-red-400 hover:bg-red-600 hover:text-white border-red-500/60'
                                }`}
                              >
                                <i className={`fa-solid ${isMarkingBiz ? 'fa-spinner fa-spin' : 'fa-briefcase'} text-xs`}></i>
                                <span className="leading-none">{((t as any).loans?.card || {}).business}</span>
                              </button>

                              <button
                                onClick={() => handleDirectWhatsApp(client?.phone || '')}
                                className="w-10 h-10 shrink-0 bg-emerald-900/35 text-emerald-400 rounded-full flex items-center justify-center hover:bg-emerald-600 hover:text-white transition-all shadow-sm border border-emerald-500/50 text-base"
                                title="Chat Directo WhatsApp"
                              >
                                <i className="fa-brands fa-whatsapp"></i>
                              </button>
                            </div>

                            <span className={`h-10 px-2.5 shrink-0 rounded-md text-[8px] md:text-[9px] font-black uppercase border flex items-center justify-center text-center leading-tight ${daysOverdue > 0 ? 'bg-red-950/80 text-red-400 border-red-500/60 animate-pulse' : 'bg-emerald-900/30 text-emerald-400 border-emerald-900/50'}`}>
                              {daysOverdue > 0 ? `${daysOverdue} ${((t as any).loans?.card || {}).daysOverdue}` : ((t as any).loans?.card || {}).upToDate}
                            </span>
                          </div>
                        );
                      })()}

                      <div className="min-w-0">
                        <h4 className="font-black text-white text-base md:text-lg uppercase tracking-tight truncate">{client?.name}</h4>
                        {(() => {
                          const assignedCollector = loan.collectorId
                            ? (Array.isArray(state.users) ? state.users : []).find(u => u.id === loan.collectorId)
                            : null;
                          if (!assignedCollector) return null;
                          return (
                            <span className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 bg-blue-900/40 border border-blue-700/40 rounded-full text-[8px] font-black text-blue-300 uppercase tracking-wide">
                              <i className="fa-solid fa-user-tie text-[7px]"></i>
                              {assignedCollector.name}
                            </span>
                          );
                        })()}
                        <div className="flex flex-col gap-2 mt-1">
                          <p className="text-[8px] md:text-[9px] font-bold text-slate-400 uppercase tracking-widest flex items-center gap-1 truncate">
                            <i className="fa-solid fa-location-dot"></i> {client?.address}
                          </p>
                          
                          {/* FRECUENCIA DEL PRÉSTAMO + ÚLTIMO PAGO */}
                          <div className="flex items-center justify-between gap-2 mt-0.5 py-0.5 flex-wrap">
                            {balance > 0.01 && (() => {
                              const DIAS = ((t as any).loans?.card || {}).daysOfWeek || ['DOMINGOS','LUNES','MARTES','MIÉRCOLES','JUEVES','VIERNES','SÁBADOS'];
                              const startDate = new Date(loan.createdAt.split('T')[0] + 'T00:00:00');
                              const diaSemana = DIAS[startDate.getDay()];
                              if (loan.frequency === Frequency.DAILY || loan.frequency === 'Diaria' as any) {
                                return (
                                  <span className="text-amber-400 text-xs md:text-sm font-black uppercase tracking-tight flex items-center gap-1.5 shrink-0">
                                    <i className="fa-solid fa-sun text-xs"></i> {((t as any).loans?.card || {}).freqDaily || 'DIARIO · LUN A SÁB'}
                                  </span>
                                );
                              } else if (loan.frequency === Frequency.DAILY_MF) {
                                return (
                                  <span className="text-emerald-400 text-xs md:text-sm font-black uppercase tracking-tight flex items-center gap-1.5 shrink-0">
                                    <i className="fa-solid fa-calendar-day text-xs"></i> {((t as any).loans?.card || {}).freqDailyMF || 'DIARIO · LUN A VIE'}
                                  </span>
                                );
                              } else if (loan.frequency === Frequency.WEEKLY) {
                                return (
                                  <span className="text-violet-400 text-xs md:text-sm font-black uppercase tracking-tight flex items-center gap-1.5 shrink-0">
                                    <i className="fa-solid fa-calendar-week text-xs"></i> {(((t as any).loans?.card || {}).freqWeekly || 'SEMANAL · ')} {diaSemana}
                                  </span>
                                );
                              } else if (loan.frequency === Frequency.BIWEEKLY) {
                                return (
                                  <span className="text-blue-400 text-xs md:text-sm font-black uppercase tracking-tight flex items-center gap-1.5 shrink-0">
                                    <i className="fa-solid fa-calendar-days text-xs"></i> {((t as any).loans?.card || {}).freqBiweekly || 'QUINCENAL'}
                                  </span>
                                );
                              } else {
                                return (
                                  <span className="text-slate-300 text-xs md:text-sm font-black uppercase tracking-tight flex items-center gap-1.5 shrink-0">
                                    <i className="fa-solid fa-calendar text-xs"></i> {((t as any).loans?.card || {}).freqMonthly || 'MENSUAL'}
                                  </span>
                                );
                              }
                            })()}

                            {(() => {
                              if (!lastRealPaymentLog) {
                                return (
                                  <div className="ml-auto px-2 py-1 rounded-md bg-slate-800/70 border border-slate-700/70 text-[8px] font-black uppercase tracking-wider text-slate-500">
                                    Sin pagos aún
                                  </div>
                                );
                              }
                              const nowMid = new Date();
                              nowMid.setHours(0, 0, 0, 0);
                              const payDateObj = new Date(lastRealPaymentLog.date);
                              const payMid = new Date(payDateObj);
                              payMid.setHours(0, 0, 0, 0);
                              const diffDays = Math.max(0, Math.round((nowMid.getTime() - payMid.getTime()) / (1000 * 60 * 60 * 24)));
                              const daysLabel = diffDays === 0 ? 'HOY' : diffDays === 1 ? 'AYER' : `HACE ${diffDays} DÍAS`;
                              const DIAS_SEMANA = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
                              const payDateLabel = `${DIAS_SEMANA[payDateObj.getDay()]} ${String(payDateObj.getDate()).padStart(2, '0')}/${String(payDateObj.getMonth() + 1).padStart(2, '0')}/${String(payDateObj.getFullYear()).slice(-2)}`;
                              const isTransfer = !!lastRealPaymentLog.isVirtual;
                              return (
                                <div
                                  className={`ml-auto px-2.5 py-1 rounded-md border flex flex-col items-end leading-tight ${
                                    isTransfer
                                      ? 'bg-sky-950/60 border-sky-500/40'
                                      : 'bg-emerald-950/60 border-emerald-500/40'
                                  }`}
                                  title={`Último pago: ${payDateLabel}`}
                                >
                                  <span className="text-[8px] font-black uppercase tracking-wider text-slate-300">
                                    Últ. pago · <span className="text-amber-300">{daysLabel}</span>
                                  </span>
                                  <span className="text-[11px] md:text-xs font-black text-white tracking-tight mt-0.5">
                                    {payDateLabel}
                                  </span>
                                  <span className="text-[10px] font-black uppercase tracking-wide flex items-center gap-1.5 mt-0.5">
                                    <span className={isTransfer ? 'text-sky-400' : 'text-emerald-400'}>
                                      <i className={`fa-solid ${isTransfer ? 'fa-building-columns' : 'fa-money-bill-wave'} mr-1 text-[8px]`}></i>
                                      {isTransfer ? 'TRANSF.' : 'EFECTIVO'}
                                    </span>
                                    <span className="text-white font-mono">
                                      {formatCurrency(lastRealPaymentLog.amount || 0, state.settings)}
                                    </span>
                                  </span>
                                </div>
                              );
                            })()}
                          </div>
                        </div>
                      </div>

                      {balance > 0.01 ? (
                        <>
                          <div className="bg-slate-950 p-3 md:p-4 rounded-md md:rounded-md space-y-2 md:space-y-3 border border-slate-800 shadow-inner">
                            <div className="flex justify-between items-center opacity-60">
                              <p className="text-[7px] md:text-[8px] font-black text-slate-500 uppercase tracking-tighter">{((t as any).loans?.card || {}).approvedAmount}</p>
                              <p className="text-[10px] md:text-xs font-black text-slate-400 font-mono">{formatCurrency((loan as any)._consolidatedPrincipal || loan.principal, state.settings)}</p>
                            </div>
                            
                            {loan.interestRate > 0 && (
                              <div className="flex justify-between items-center border-b border-slate-800/50 pb-2">
                                <p className="text-[7px] md:text-[8px] font-black text-slate-500 uppercase tracking-tighter">{((t as any).loans?.card || {}).totalAmount}</p>
                                <p className="text-[10px] md:text-xs font-black text-slate-300 font-mono">{formatCurrency((loan as any)._consolidatedTotalAmount || loan.totalAmount, state.settings)}</p>
                              </div>
                            )}

                            <div className="flex justify-between items-center pt-1">
                              <p className="text-[7px] md:text-[8px] font-black text-slate-500 uppercase">{((t as any).loans?.card || {}).installment}</p>
                              <p className="text-sm md:text-lg font-black text-blue-400 font-mono">{formatCurrency((loan as any)._consolidatedInstallmentValue || loan.installmentValue, state.settings)}</p>
                            </div>
                            <div className="flex justify-between items-center pt-1.5 md:pt-2 border-t border-slate-800">
                              <p className="text-[7px] md:text-[8px] font-black text-slate-500 uppercase">{((t as any).loans?.card || {}).balance}</p>
                              <p className="text-xs md:text-sm font-black text-red-400 font-mono">{formatCurrency(balance, state.settings)}</p>
                            </div>
                          </div>

                          <div className="space-y-1">
                            <div className="flex justify-between text-[7px] md:text-[8px] font-black text-slate-500 uppercase tracking-widest">
                              <span>{((t as any).loans?.card || {}).progress}</span>
                              <span className="text-white font-mono">{installmentsPaid} / {loan.totalInstallments} <span className="opacity-40 ml-1">{((t as any).loans?.card || {}).installments}</span></span>
                            </div>
                            <div className="w-full h-1.5 md:h-2 bg-slate-800 rounded-full overflow-hidden shadow-inner">
                              <div className="h-full bg-emerald-500 transition-all duration-1000" style={{ width: `${progress}%` }}></div>
                            </div>
                          </div>
                        </>
                      ) : (loan as any)._isNewClient ? (
                        <div className="bg-slate-900/50 rounded-md p-5 flex flex-col items-center text-center space-y-4 border border-white/5 shadow-2xl relative overflow-hidden group">
                          {/* Sello de Nuevo Cliente */}
                          <div className="absolute -right-4 -top-4 w-20 h-20 bg-blue-500/10 rounded-full blur-2xl group-hover:bg-blue-500/20 transition-all"></div>
                          
                          <div className="w-14 h-14 bg-blue-500/20 rounded-full flex items-center justify-center border border-blue-500/30 shadow-lg shadow-blue-500/10">
                            <i className="fa-solid fa-user-plus text-blue-400 text-2xl"></i>
                          </div>

                          <div>
                            <span className="bg-blue-600 text-white text-[8px] font-black px-3 py-1 rounded-full uppercase tracking-widest shadow-lg shadow-blue-500/20">Cliente sin Crédito</span>
                            <h3 className="text-base font-black text-white uppercase tracking-tight mt-3">Habilitar Cartera</h3>
                            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1.5 px-4 leading-relaxed opacity-80">
                              Este cliente ha sido cargado pero aún no cuenta con un crédito activo.
                            </p>
                          </div>

                          <div className="w-full pt-2">
                            <button 
                              onClick={() => {
                                localStorage.setItem('quick_renewal_client', JSON.stringify(client));
                                setActiveTab('clients');
                                setTimeout(() => {
                                  window.dispatchEvent(new CustomEvent('open_add_loan_modal', { detail: client }));
                                }, 100);
                              }}
                              className="w-full py-4 bg-blue-600 hover:bg-blue-700 text-white rounded-md font-black text-[10px] uppercase tracking-[0.15em] shadow-xl shadow-blue-500/20 active:scale-95 transition-all flex items-center justify-center gap-3 border-b-4 border-blue-800"
                            >
                              <i className="fa-solid fa-plus-circle text-xs"></i>
                              CARGAR CREDITO
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="bg-slate-900/50 rounded-md p-5 flex flex-col items-center text-center space-y-4 border border-white/5 shadow-2xl relative overflow-hidden group">
                          {/* Sello de Liquidado */}
                          <div className="absolute -right-4 -top-4 w-20 h-20 bg-emerald-500/10 rounded-full blur-2xl group-hover:bg-emerald-500/20 transition-all"></div>
                          
                          <div className="w-14 h-14 bg-emerald-500/20 rounded-full flex items-center justify-center border border-emerald-500/30 shadow-lg shadow-emerald-500/10">
                            <i className="fa-solid fa-check-double text-emerald-400 text-2xl"></i>
                          </div>

                          <div>
                            <span className="bg-emerald-500 text-white text-[8px] font-black px-3 py-1 rounded-full uppercase tracking-widest shadow-lg shadow-emerald-500/20">Crédito Liquidado</span>
                            <h3 className="text-base font-black text-white uppercase tracking-tight mt-3">¡Listo para Renovar!</h3>
                            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1.5 px-4 leading-relaxed opacity-80">
                              El cliente ha completado todos sus pagos con éxito.
                            </p>
                          </div>

                          <div className="w-full pt-2">
                            <button 
                              onClick={() => {
                                localStorage.setItem('quick_renewal_client', JSON.stringify(client));
                                setActiveTab('clients');
                                setTimeout(() => {
                                  window.dispatchEvent(new CustomEvent('open_add_loan_modal', { detail: client }));
                                }, 100);
                              }}
                              className="w-full py-4 bg-emerald-500 hover:bg-emerald-600 text-white rounded-md font-black text-[10px] uppercase tracking-[0.15em] shadow-xl shadow-emerald-500/20 active:scale-95 transition-all flex items-center justify-center gap-3 border-b-4 border-emerald-700"
                            >
                              <i className="fa-solid fa-bolt-lightning text-xs"></i>
                              Nueva Renovación Directa
                            </button>
                          </div>
                          
                          <div className="flex items-center gap-2 w-full">
                            <div className="h-px bg-white/10 flex-1"></div>
                            <span className="text-[7px] font-black text-slate-600 uppercase tracking-widest">Opciones de Historial</span>
                            <div className="h-px bg-white/10 flex-1"></div>
                          </div>
                        </div>
                      )}

                      {/* TABLA DE HISTORIAL DESPLEGABLE (ESTILO IMAGEN 2) */}
                      {expandedHistory[loan.id] && (
                        <div className="mt-4 bg-slate-900 rounded-md overflow-hidden animate-slideDown border border-white/5 shadow-2xl">
                          <div className="p-3 bg-slate-800/50 flex justify-between items-center border-b border-white/5">
                            <h5 className="text-[9px] font-black text-white uppercase tracking-widest flex items-center gap-2">
                              <i className="fa-solid fa-clock-rotate-left"></i> {state.settings.language === 'fr' ? 'HISTORIQUE RÉCENT' : state.settings.language === 'pt' ? 'HISTÓRICO RECENTE' : 'Historial Reciente'}
                            </h5>
                            <button onClick={() => toggleHistory(loan.id)} className="text-white/40 hover:text-white"><i className="fa-solid fa-xmark"></i></button>
                          </div>
                          <div className="overflow-x-auto">
                            <table className="w-full text-left">
                              <thead>
                                <tr className="text-[7px] font-black text-slate-500 uppercase tracking-tighter border-b border-white/5">
                                  <th className="px-3 py-2">{state.settings.language === 'fr' ? 'DATE / HEURE' : state.settings.language === 'pt' ? 'DATA / HORA' : 'Fecha / Hora'}</th>
                                  <th className="px-3 py-2">{state.settings.language === 'fr' ? 'Concept' : state.settings.language === 'pt' ? 'Conceito' : 'Concepto'}</th>
                                  <th className="px-3 py-2">OBS.</th>
                                  <th className="px-3 py-2 text-right">{state.settings.language === 'fr' ? 'Montant' : state.settings.language === 'pt' ? 'Valor' : 'Monto'}</th>
                                  <th className="px-3 py-2 text-center">{state.settings.language === 'fr' ? 'Actions' : state.settings.language === 'pt' ? 'Ações' : 'Acciones'}</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-white/5">
                                {cardLoanLogs.length === 0 ? (
                                  <tr><td colSpan={5} className="px-3 py-6 text-center text-[8px] font-bold text-slate-500 uppercase tracking-widest">{state.settings.language === 'fr' ? 'Aucun paiement récent' : state.settings.language === 'pt' ? 'Sem abonos recentes' : 'Sin abonos recientes'}</td></tr>
                                ) : (
                                  [...cardLoanLogs].sort((a,b) => new Date(b.date).getTime() - new Date(a.date).getTime()).slice(0, 5).map(log => (
                                    <tr key={log.id} className="text-[9px] font-bold text-slate-300 hover:bg-white/5">
                                      <td className="px-3 py-2">{formatDate(log.date)}<br/><span className="text-[7px] opacity-40">{new Date(log.date).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}</span></td>
                                      <td className={`px-3 py-2 uppercase text-[8px] font-black ${
                                        log.type === CollectionLogType.NO_PAGO 
                                          ? 'text-red-500' 
                                          : log.type === CollectionLogType.PENALTY
                                            ? 'text-orange-500'
                                            : log.isRenewal 
                                              ? 'text-amber-500' 
                                              : log.isVirtual 
                                                ? 'text-sky-400' 
                                                : 'text-emerald-500'
                                      }`}>
                                        {log.type === CollectionLogType.PENALTY ? 'MORA / PENALIZACIÓN' : (log.isRenewal ? 'Renovación' : (log.type === CollectionLogType.PAYMENT ? (state.settings.language === 'fr' ? 'Paiement Reçu' : state.settings.language === 'pt' ? 'Pagamento Recebido' : 'Abono Recibido') : 'No Pago'))}
                                      </td>
                                      <td className="px-3 py-2 uppercase text-[7px] text-slate-400 font-medium max-w-[100px] truncate" title={log.notes || ''}>{log.type === CollectionLogType.NO_PAGO && log.notes ? log.notes : '-'}</td>
                                      <td className="px-3 py-2 text-right font-black text-white">{log.type === CollectionLogType.NO_PAGO ? '-' : formatCurrency(log.amount || 0, state.settings)}</td>
                                      <td className="px-3 py-2 text-center">
                                        {isAdminOrManager && (
                                          <button 
                                            onClick={() => deleteCollectionLog?.(log.id)}
                                            className="w-6 h-6 bg-red-500/10 text-red-500 rounded-md hover:bg-red-500 hover:text-white transition-all"
                                          >
                                            <i className="fa-solid fa-trash-can text-[8px]"></i>
                                          </button>
                                        )}
                                      </td>
                                    </tr>
                                  ))
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="p-3 md:p-4 bg-slate-800 border-t border-slate-700 flex flex-col gap-2">
                      <div className={`grid gap-2 ${isAdminOrManager ? (lastPayLog ? 'grid-cols-5' : 'grid-cols-4') : 'grid-cols-3'}`}>
                        <button
                          onClick={() => handleReprintLastReceipt(loan.id)}
                          className="w-full h-10 md:h-11 rounded-md bg-slate-700 text-slate-300 hover:bg-slate-600 hover:text-white transition-all flex items-center justify-center shadow-sm active:scale-95 border border-slate-600"
                          title={((t as any).loans?.card || {}).printLast || "Imprimir Último"}
                        >
                          <i className="fa-solid fa-print text-sm"></i>
                        </button>
                        <button
                          onClick={() => handleShareLastReceiptAsPhoto(loan.id)}
                          className="w-full h-10 md:h-11 rounded-md bg-emerald-900/40 text-emerald-400 hover:bg-emerald-600 hover:text-white transition-all flex items-center justify-center shadow-sm active:scale-95 border border-emerald-800"
                          title={((t as any).loans?.card || {}).photoWhatsApp || "Foto WhatsApp"}
                        >
                          <i className="fa-solid fa-camera text-sm"></i>
                        </button>
                        <button
                          onClick={() => toggleHistory(loan.id)}
                          className={`w-full h-10 md:h-11 rounded-md transition-all flex items-center justify-center shadow-sm active:scale-95 border ${expandedHistory[loan.id] ? 'bg-blue-600 text-white border-blue-500' : 'bg-blue-900/40 text-blue-400 hover:bg-blue-600 hover:text-white border-blue-800'}`}
                          title={((t as any).loans?.card || {}).paymentHistory || "Historial de Pagos"}
                        >
                          <i className="fa-solid fa-history text-sm"></i>
                        </button>
                        {isAdminOrManager && lastPayLog && (
                          <button
                            onClick={() => deleteCollectionLog?.(lastPayLog.id)}
                            className="w-full h-10 md:h-11 rounded-md bg-red-900/40 text-red-400 hover:bg-red-600 hover:text-white transition-all flex items-center justify-center shadow-sm active:scale-95 border border-red-800"
                            title={((t as any).loans?.card || {}).deleteLast || "Borrar Último"}
                          >
                            <i className="fa-solid fa-trash-can text-sm"></i>
                          </button>
                        )}
                        {isAdminOrManager && (
                          <button
                            onClick={() => setPenaltyLoanId(loan.id)}
                            className="w-full h-10 md:h-11 rounded-md bg-orange-900/40 text-orange-400 hover:bg-orange-600 hover:text-white transition-all flex items-center justify-center shadow-sm active:scale-95 border border-orange-800"
                            title="Agregar Penalización"
                          >
                            <i className="fa-solid fa-triangle-exclamation text-sm"></i>
                          </button>
                        )}
                      </div>
                      {balance > 0.01 && (
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            onClick={() => {
                              setNoPayLoanId(loan.id);
                              setNoPayNotes('');
                            }}
                            className="w-full py-3 bg-slate-700 border border-slate-600 rounded-md font-black text-[10px] md:text-xs text-red-400 uppercase tracking-widest hover:bg-red-900/20 transition-all active:scale-95"
                          >
                            {((t as any).loans?.card || {}).noPaymentBtn || 'No Pago'}
                          </button>
                          <button
                            onClick={() => handleOpenPayment(loan)}
                            className="w-full py-3 bg-emerald-600 text-white rounded-md font-black text-[10px] md:text-xs uppercase tracking-widest shadow-lg shadow-emerald-900/20 hover:bg-emerald-500 transition-all active:scale-95"
                          >
                            {((t as any).loans?.card || {}).payBtn || 'Pagar'}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* CONTROLES DE PAGINACIÓN */}
          {filteredLoans.length > ITEMS_PER_PAGE && (
            <div className="flex justify-between items-center pt-4 pb-20 px-2">
              <button
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="px-6 py-3 bg-white border border-slate-200 rounded-md font-black text-[10px] uppercase shadow-sm disabled:opacity-50"
              >
                {((t as any).loans?.pagination || {}).prev}
              </button>
              <span className="text-[10px] font-black text-slate-400">
                {((t as any).loans?.pagination || {}).page} {currentPage} {((t as any).loans?.pagination || {}).of} {totalPages}
              </span>
              <button
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                className="px-6 py-3 bg-white border border-slate-200 rounded-md font-black text-[10px] uppercase shadow-sm disabled:opacity-50"
              >
                {((t as any).loans?.pagination || {}).next}
              </button>
            </div>
          )}
        </>
      )}

      {viewMode === 'vencidos' && (
        <div className="bg-white rounded-md border border-slate-200 shadow-xl overflow-hidden flex flex-col">
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse min-w-[900px]">
              <thead>
                <tr className="bg-slate-900 text-white text-[9px] font-black uppercase tracking-widest">
                  <th className="px-6 py-5 border-r border-white/10">{state.settings.language === 'fr' ? 'CLIENT / ID' : state.settings.language === 'pt' ? 'CLIENTE / ID' : 'Cliente / ID'}</th>
                  <th className="px-6 py-5 border-r border-white/10">{state.settings.language === 'fr' ? 'CONTACT' : state.settings.language === 'pt' ? 'CONTATO' : 'Contacto'}</th>
                  <th className="px-6 py-5 border-r border-white/10">{state.settings.language === 'fr' ? 'LOCALISATION' : state.settings.language === 'pt' ? 'LOCALIZAÇÃO' : 'Ubicación'}</th>
                  <th className="px-6 py-5 border-r border-white/10 text-center">{state.settings.language === 'fr' ? 'JOURS DE RETARD' : state.settings.language === 'pt' ? 'DIAS DE ATRASO' : 'Días Mora'}</th>
                  <th className="px-6 py-5 border-r border-white/10 text-center">{state.settings.language === 'fr' ? 'QUOTAS PAYÉES' : state.settings.language === 'pt' ? 'PARCELAS PAGAS' : 'Cuotas Pagadas'}</th>
                  <th className="px-6 py-5 border-r border-white/10 text-right">{state.settings.language === 'fr' ? 'VALEUR QUOTA' : state.settings.language === 'pt' ? 'VALOR PARCELA' : 'Valor Cuota'}</th>
                  <th className="px-6 py-5 border-r border-white/10 text-right">{state.settings.language === 'fr' ? 'SOLDE PEND.' : state.settings.language === 'pt' ? 'SALDO PEND.' : 'Saldo Pend.'}</th>
                  <th className="px-6 py-5 text-center">{state.settings.language === 'fr' ? 'GESTION' : state.settings.language === 'pt' ? 'GESTÃO' : 'Gestión'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(paginatedLoans || []).length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-24 text-center text-slate-300 font-black uppercase tracking-[0.3em]">No hay créditos en mora actualmente en esta página</td>
                  </tr>
                ) : (
                  (Array.isArray(paginatedLoans) ? paginatedLoans : []).map((loan) => {
                    const client = (Array.isArray(state.clients) ? state.clients : []).find(c => c.id === loan.clientId);
                    
                    const totalPaid = (loan as any)._consolidatedPaid;
                    const balance = (loan as any)._consolidatedBalance;
                    const mora = (loan as any)._consolidatedMora;

                    const installmentsPaid = Number((totalPaid / loan.installmentValue).toFixed(1));

                    return (
                      <tr key={loan.id} className="hover:bg-red-50/30 transition-colors text-[11px] font-bold text-slate-700">
                        <td className="px-6 py-4 border-r border-slate-100">
                          <p className="text-slate-900 font-black uppercase truncate max-w-[200px]">{client?.name}</p>
                          <p className="text-[8px] text-slate-400 font-black tracking-widest">{client?.documentId}</p>
                        </td>
                        <td className="px-6 py-4 border-r border-slate-100 uppercase text-blue-600 font-black">{client?.phone}</td>
                        <td className="px-6 py-4 border-r border-slate-100 uppercase truncate max-w-[200px] text-slate-400">{client?.address}</td>
                        <td className="px-6 py-4 border-r border-slate-100 text-center">
                          <span className="inline-flex items-center justify-center w-10 h-10 bg-red-100 text-red-600 rounded-md font-black shadow-inner">
                            {mora}
                          </span>
                        </td>
                        <td className="px-6 py-4 border-r border-slate-100 text-center font-mono font-black text-slate-500">
                          {Number((totalPaid / loan.installmentValue).toFixed(1))} / {loan.totalInstallments}
                        </td>
                        <td className="px-6 py-4 border-r border-slate-100 text-right font-mono font-black text-slate-900">{formatCurrency(loan.installmentValue, state.settings)}</td>
                        <td className="px-6 py-4 border-r border-slate-100 text-right font-mono font-black text-red-600">{formatCurrency(balance, state.settings)}</td>
                        <td className="px-6 py-4 text-center">
                          <button
                            onClick={() => handleOpenPayment(loan)}
                            className="w-10 h-10 rounded-md bg-emerald-50 text-emerald-600 border border-emerald-100 hover:bg-emerald-600 hover:text-white transition-all active:scale-90 flex items-center justify-center mx-auto shadow-sm"
                          >
                            <i className="fa-solid fa-dollar-sign"></i>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* CONTROLES DE PAGINACIÓN VENCIDOS */}
          {filteredLoans.length > ITEMS_PER_PAGE && (
            <div className="flex justify-between items-center p-4 bg-slate-50 border-t border-slate-200">
              <button
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="px-6 py-3 bg-white border border-slate-200 rounded-md font-black text-[10px] uppercase shadow-sm disabled:opacity-50"
              >{(((t as any).loans?.pagination || {})?.prev || 'Anterior')}</button>
              <span className="text-[10px] font-black text-slate-400">
                {(((t as any).loans?.pagination || {})?.page || 'Página')} {currentPage} {(((t as any).loans?.pagination || {})?.of || 'de')} {totalPages}
              </span>
              <button
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                className="px-6 py-3 bg-white border border-slate-200 rounded-md font-black text-[10px] uppercase shadow-sm disabled:opacity-50"
              >{(((t as any).loans?.pagination || {})?.next || 'Siguiente')}</button>
            </div>
          )}
        </div>
      )}

      {/* NUEVA VISTA: CLIENTES OCULTOS (EXCEL) */}
      {viewMode === 'ocultos' && (
        <div className="bg-white rounded-md border border-slate-200 shadow-xl overflow-hidden flex flex-col">
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse min-w-[800px]">
              <thead>
                <tr className="bg-slate-800 text-white text-[9px] font-black uppercase tracking-widest">
                  <th className="px-6 py-5 border-r border-white/10">{state.settings.language === 'fr' ? 'DATE INSCRIPTION' : state.settings.language === 'pt' ? 'DATA REGISTRO' : 'Fecha Registro'}</th>
                  <th className="px-6 py-5 border-r border-white/10">{state.settings.language === 'fr' ? 'CLIENT / ID' : state.settings.language === 'pt' ? 'CLIENTE / ID' : 'Cliente / ID'}</th>
                  <th className="px-6 py-5 border-r border-white/10">{state.settings.language === 'fr' ? 'TÉLÉPHONE' : state.settings.language === 'pt' ? 'TELEFONE' : 'Teléfono'}</th>
                  <th className="px-6 py-5 border-r border-white/10 text-right">{state.settings.language === 'fr' ? 'SOLDE ARCHIVÉ' : state.settings.language === 'pt' ? 'SALDO ARQUIVADO' : 'Saldo Archivador'}</th>
                  <th className="px-6 py-5 text-center">{state.settings.language === 'fr' ? 'ACTIONS' : state.settings.language === 'pt' ? 'AÇÕES' : 'Acciones'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-bold text-[11px]">
                {(hiddenClientsData || []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-6 py-24 text-center text-slate-300 font-black uppercase tracking-[0.3em]">{state.settings.language === 'fr' ? 'Aucun client caché actuellement' : state.settings.language === 'pt' ? 'Não há clientes ocultos atualmente' : 'No hay clientes ocultos actualmente'}</td>
                  </tr>
                ) : (
                  (Array.isArray(hiddenClientsData) ? hiddenClientsData : []).map(client => (
                    <tr key={client.id} className="hover:bg-slate-50 transition-colors">
                      <td className="px-6 py-4 uppercase text-slate-500 border-r border-slate-100">{client.createdAt ? new Date(client.createdAt).toLocaleDateString() : '---'}</td>
                      <td className="px-6 py-4 uppercase text-slate-900 border-r border-slate-100">{client.name}<br /><span className="text-[8px] text-slate-400">ID: {client.documentId}</span></td>
                      <td className="px-6 py-4 text-blue-600 border-r border-slate-100">{client.phone}</td>
                      <td className="px-6 py-4 text-right font-mono text-slate-600 border-r border-slate-100">{formatCurrency(client.balance, state.settings)}</td>
                      <td className="px-6 py-4 text-center">
                        {isAdminOrManager && (
                          <button
                            onClick={() => handleRestoreClient(client)}
                            className="px-4 py-2 bg-emerald-500 text-white rounded-md font-black text-[9px] uppercase tracking-widest active:scale-90 transition-all shadow-md flex items-center justify-center mx-auto gap-2"
                          >
                            <i className="fa-solid fa-eye"></i>{(((t as any).loans?.filters || {})?.tableHeaders?.restore || 'RESTAURAR')}</button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="p-4 bg-slate-900 text-white flex justify-between items-center text-[10px] font-black uppercase tracking-widest">
            <span>{state.settings.language === 'fr' ? 'Enregistrements archivés' : state.settings.language === 'pt' ? 'Registros no Arquivo' : 'Registros en Archivo'}: {hiddenClientsData.length}</span>
            <span className="text-slate-500">{state.settings.language === 'fr' ? 'Audit des clients cachés' : state.settings.language === 'pt' ? 'Auditoria de Clientes Ocultos' : 'Auditoría de Clientes Ocultos'}</span>
          </div>
        </div>
      )}

      {/* MODALES DE PAGO OMITIDOS POR BREVEDAD */}
      {showPaymentInput && createPortal(
        <div className="fixed inset-0 bg-[#0f172a]/95 flex items-start justify-center z-[9999] p-2 overflow-y-auto pt-10 md:pt-20" style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh' }}>
          <div className="bg-white rounded-md shadow-2xl w-full max-sm overflow-hidden animate-scaleIn border border-white/20">
            <div className="p-5 md:p-6 bg-slate-900 text-white flex justify-between items-center sticky top-0 z-10">
              <div><h3 className="text-base md:text-lg font-black uppercase tracking-tighter">{state.settings.language === 'fr' ? 'ENREGISTRER PAIEMENT' : state.settings.language === 'pt' ? 'REGISTRAR PAGAMENTO' : 'Registrar Abono'}</h3></div>
              <button onClick={resetUI} className="w-8 h-8 bg-white/10 text-white rounded-md flex items-center justify-center hover:bg-red-600 transition-all"><i className="fa-solid fa-xmark text-lg"></i></button>
            </div>
            <div className="p-5 md:p-6 space-y-4 md:space-y-6">
              <div className={`grid ${state.currentUser?.role === Role.ADMIN ? 'grid-cols-4' : 'grid-cols-3'} gap-1 mb-6 bg-slate-50 p-1 rounded-md border border-slate-200`}>
                <button onClick={() => setMethod('cash')} className={`py-2 rounded-md text-[8px] font-black uppercase border transition-all ${!isVirtualPayment && !isRenewalPayment && !isQrPayment ? 'bg-slate-900 text-white shadow-md' : 'bg-slate-50 text-slate-400 active:bg-slate-100'}`}>{state.settings.language === 'fr' ? 'Espèces' : state.settings.language === 'pt' ? 'Dinheiro' : 'Efectivo'}</button>
                <button onClick={() => setMethod('virtual')} className={`py-2 rounded-md text-[8px] font-black uppercase border transition-all ${isVirtualPayment ? 'bg-blue-600 text-white shadow-md' : 'bg-slate-50 text-slate-400 active:bg-slate-100'}`}>{state.settings.language === 'fr' ? 'Virement' : state.settings.language === 'pt' ? 'Transfer.' : 'Transf.'}</button>
                {state.currentUser?.role === Role.ADMIN && (
                  <button onClick={() => setMethod('qr')} className={`py-2 rounded-md text-[8px] font-black uppercase border transition-all ${isQrPayment ? 'bg-purple-600 text-white shadow-md' : 'bg-slate-50 text-slate-400 active:bg-slate-100'}`}>QR</button>
                )}
                <button onClick={() => setMethod('renewal')} className={`py-2 rounded-md text-[8px] font-black uppercase border transition-all ${isRenewalPayment ? 'bg-amber-600 text-white shadow-md' : 'bg-slate-50 text-slate-400 active:bg-slate-100'}`}>{state.settings.language === 'fr' ? 'Renouveler' : state.settings.language === 'pt' ? 'Renovar' : 'Renovar'}</button>
              </div>

              {isWaitingForQrPayment ? (
                <div className="space-y-6 py-4 animate-scaleIn">
                  {qrCodePayload ? (
                    <div className="flex flex-col items-center justify-center">
                      <div className="p-3 bg-white rounded-md border-2 border-purple-200 shadow-lg">
                        <img src={qrCodePayload} alt="QR de Pago" className="w-48 h-48 mx-auto" />
                      </div>
                      <p className="text-[10px] font-black text-slate-800 uppercase mt-4 tracking-widest animate-pulse flex items-center justify-center gap-2">
                        <i className="fa-solid fa-spinner animate-spin text-purple-600"></i> Esperando confirmación...
                      </p>
                      <p className="text-[8px] text-slate-400 mt-1 uppercase font-bold tracking-widest leading-none">Monto: {formatCurrency(paymentAmount, state.settings)}</p>
                    </div>
                  ) : (
                    <div className="py-8 flex flex-col items-center justify-center gap-3">
                      <i className="fa-solid fa-circle-notch fa-spin text-4xl text-purple-600"></i>
                      <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Generando QR de Bancard...</p>
                    </div>
                  )}
                  
                  <div className="pt-4 border-t border-slate-100">
                    <button
                      onClick={handleCancelQrLoans}
                      className="w-full py-4 bg-red-50 text-red-600 border border-red-200 rounded-md font-black uppercase text-[10px] tracking-widest active:scale-95 transition-all flex items-center justify-center gap-2"
                    >
                      <i className="fa-solid fa-ban"></i> Cancelar Espera
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {isQrPayment && !hasQrConfig && (
                    <div className="bg-purple-50 p-4 rounded-md border border-purple-200 text-center mb-4 animate-fadeIn">
                      <i className="fa-solid fa-triangle-exclamation text-purple-600 text-xl mb-2"></i>
                      <p className="text-[10px] font-black text-purple-800 uppercase tracking-widest">{state.settings.language === 'fr' ? 'Configuration Requise' : state.settings.language === 'pt' ? 'Configuração Necessária' : 'Configuración Requerida'}</p>
                      <p className="text-[8px] text-purple-600 mt-1 uppercase font-bold leading-normal">{state.settings.language === 'fr' ? 'Le gérant doit configurer les identifiants Bancard dans les Options pour activer ce paiement.' : state.settings.language === 'pt' ? 'O gerente deve configurar as credenciais Bancard em Opções para ativar este pagamento.' : 'El Gerente debe configurar las credenciales de Bancard en Opciones para habilitar este cobro.'}</p>
                    </div>
                  )}

                  {(!isQrPayment || hasQrConfig) && (
                    <div className="relative mb-6">
                      <span className="absolute left-5 top-1/2 -translate-y-1/2 text-2xl font-black text-slate-300">$</span>
                      <FastInput type="number" autoFocus value={paymentAmount === 0 ? '' : paymentAmount} onChange={(e) => setPaymentAmount(Number(e.target.value))} className="w-full pl-12 pr-5 py-8 md:py-10 bg-slate-50 border border-slate-200 rounded-md md:rounded-md text-3xl md:text-5xl font-black text-center text-slate-900 outline-none focus:ring-4 focus:ring-emerald-500/20 shadow-inner" />
                    </div>
                  )}

                  {(!isQrPayment || hasQrConfig) ? (
                    <button
                      onClick={() => {
                        if (isQrPayment) {
                          handleGenerateQrLoans();
                        } else {
                          if (selectedLoanId) {
                            spawnMoneyConfirmAnim();
                            handleQuickAction(selectedLoanId, CollectionLogType.PAYMENT, paymentAmount, isVirtualPayment, isRenewalPayment);
                          }
                        }
                      }}
                      disabled={isProcessingPayment}
                      className={`w-full py-4 md:py-5 ${isQrPayment ? 'bg-purple-600 hover:bg-purple-700 shadow-purple-500/20' : 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-500/20'} text-white rounded-md md:rounded-md font-black uppercase text-xs md:text-sm tracking-widest shadow-2xl active:scale-95 transition-all disabled:opacity-50 flex items-center justify-center gap-2`}
                    >
                      {isProcessingPayment ? (
                        <i className="fa-solid fa-circle-notch animate-spin mr-2"></i>
                      ) : isQrPayment ? (
                        <>
                          <i className="fa-solid fa-qrcode"></i> Generar QR de Cobro
                        </>
                      ) : state.settings.language === 'fr' ? 'CONFIRMER PAIEMENT' : state.settings.language === 'pt' ? 'CONFIRMAR PAGAMENTO' : 'Confirmar Cobro'}
                    </button>
                  ) : null}
                </>
              )}
            </div>
          </div>
        </div>, document.body
      )}

      {editingReceipt && createPortal(
        <div className="fixed inset-0 bg-[#0f172a]/95 flex items-start justify-center z-[9999] p-4 overflow-y-auto pt-10 md:pt-20" style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh' }}>
          <div className="bg-white rounded-md shadow-2xl w-full max-w-lg overflow-hidden animate-scaleIn border border-white/20">
            <div className="p-5 bg-slate-900 text-white flex justify-between items-center sticky top-0 z-10">
              <div>
                <h3 className="text-base font-black uppercase tracking-tighter leading-none">Editor de Recibo</h3>
                <p className="text-[10px] font-bold opacity-70 uppercase tracking-widest mt-1">Verifique y edite los datos</p>
              </div>
              <button onClick={resetUI} className="w-8 h-8 bg-white/10 text-white rounded-md flex items-center justify-center hover:bg-red-600 transition-all">
                <i className="fa-solid fa-xmark text-lg"></i>
              </button>
            </div>

            <div className="p-6 space-y-6 max-h-[70vh] overflow-y-auto bg-slate-50 custom-scrollbar pb-24">
              {/* SECCIÓN EMPRESA */}
              <div className="space-y-4">
                <h4 className="text-[10px] font-black text-blue-600 uppercase tracking-widest border-b border-blue-100 pb-2 flex justify-between">
                  <span>Datos de Empresa</span>
                  <span className="text-[8px] opacity-70">Puedes editar etiquetas y valores</span>
                </h4>
                <div className="grid grid-cols-1 gap-4">
                  <div className="space-y-1">
                    <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Nombre Empresa</label>
                    <FastInput
                      type="text"
                      value={editingReceipt.companyNameManual ?? state.settings.companyName ?? ''}
                      onChange={(e) => setEditingReceipt({ ...editingReceipt, companyNameManual: e.target.value })}
                      className="w-full px-3 py-3 bg-white border border-slate-200 rounded-md text-xs font-black text-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Etiqueta 1 (Ej: MARCA)</label>
                      <input
                        type="text"
                        disabled
                        value="MARCA:"
                        className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-md text-[10px] font-black text-slate-500 cursor-not-allowed"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Valor Marca</label>
                      <FastInput
                        type="text"
                        value={editingReceipt.companyAliasManual ?? state.settings.companyAlias ?? ''}
                        onChange={(e) => setEditingReceipt({ ...editingReceipt, companyAliasManual: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md text-[11px] font-black text-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Etiqueta 2 (Ej: TEL. PUBLICO)</label>
                      <FastInput
                        type="text"
                        value={editingReceipt.contactLabelManual ?? ((t as any).receipt?.publicPhone || "TEL. PUBLICO")}
                        onChange={(e) => setEditingReceipt({ ...editingReceipt, contactLabelManual: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-blue-200 rounded-md text-[10px] font-black text-blue-700 outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Valor Teléfono/Letras</label>
                      <FastInput
                        type="text"
                        value={editingReceipt.contactPhoneManual ?? state.settings.contactPhone ?? ''}
                        onChange={(e) => setEditingReceipt({ ...editingReceipt, contactPhoneManual: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md text-[11px] font-black text-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Etiqueta 3 (Ej: ID EMPRESA)</label>
                      <FastInput
                        type="text"
                        value={editingReceipt.companyIdentifierLabelManual ?? ((t as any).receipt?.companyId || "ID EMPRESA")}
                        onChange={(e) => setEditingReceipt({ ...editingReceipt, companyIdentifierLabelManual: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-blue-200 rounded-md text-[10px] font-black text-blue-700 outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Valor ID</label>
                      <FastInput
                        type="text"
                        value={editingReceipt.companyIdentifierManual ?? state.settings.companyIdentifier ?? ''}
                        onChange={(e) => setEditingReceipt({ ...editingReceipt, companyIdentifierManual: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md text-[11px] font-black text-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Etiqueta Banco</label>
                      <FastInput
                        type="text"
                        value={editingReceipt.shareLabelManual ?? state.settings.shareLabel ?? 'BANCO'}
                        onChange={(e) => setEditingReceipt({ ...editingReceipt, shareLabelManual: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-blue-200 rounded-md text-[10px] font-black text-blue-700 outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Cuenta/Alias</label>
                      <FastInput
                        type="text"
                        value={editingReceipt.shareValueManual ?? state.settings.shareValue ?? ''}
                        onChange={(e) => setEditingReceipt({ ...editingReceipt, shareValueManual: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md text-[11px] font-black text-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Etiqueta 5 (Ej: NUMERO CO)</label>
                      <FastInput
                        type="text"
                        value={editingReceipt.supportLabelManual ?? ((t as any).receipt?.publicPhone || "NUMERO CO")}
                        onChange={(e) => setEditingReceipt({ ...editingReceipt, supportLabelManual: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-blue-200 rounded-md text-[10px] font-black text-blue-700 outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Valor 5</label>
                      <FastInput
                        type="text"
                        value={editingReceipt.supportPhoneManual ?? state.settings.technicalSupportPhone ?? ''}
                        onChange={(e) => setEditingReceipt({ ...editingReceipt, supportPhoneManual: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md text-[11px] font-black text-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* SECCIÓN CLIENTE Y FECHAS */}
              <div className="space-y-4">
                <h4 className="text-[10px] font-black text-emerald-600 uppercase tracking-widest border-b border-emerald-100 pb-2">Datos del Cliente e Importes</h4>
                <div className="grid grid-cols-1 gap-3">
                  <div className="space-y-1">
                    <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Cobrador Asignado</label>
                    <FastInput
                      type="text"
                      value={editingReceipt.collectorName ?? ''}
                      placeholder="Nombre del Cobrador"
                      onChange={(e) => setEditingReceipt({ ...editingReceipt, collectorName: e.target.value })}
                      className="w-full px-3 py-3 bg-white border border-slate-200 rounded-md text-xs font-black text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500 uppercase"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Nombre del Cliente</label>
                    <FastInput
                      type="text"
                      value={editingReceipt.clientName}
                      onChange={(e) => setEditingReceipt({ ...editingReceipt, clientName: e.target.value })}
                      className="w-full px-3 py-3 bg-white border border-slate-200 rounded-md text-xs font-black text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Fecha / Hora Recibo</label>
                      <FastInput
                        type="text"
                        value={editingReceipt.fullDateTimeManual ?? ''}
                        placeholder="Automático (Ahora)"
                        onChange={(e) => setEditingReceipt({ ...editingReceipt, fullDateTimeManual: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-emerald-200 rounded-md text-[10px] font-black text-emerald-700 outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Días de Atraso</label>
                      <FastInput
                        type="number"
                        value={editingReceipt.daysOverdue}
                        onChange={(e) => setEditingReceipt({ ...editingReceipt, daysOverdue: Number(e.target.value) })}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md text-[11px] font-black text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Inicio Préstamo</label>
                      <FastInput
                        type="text"
                        value={editingReceipt.startDate}
                        onChange={(e) => setEditingReceipt({ ...editingReceipt, startDate: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md text-[10px] font-black text-slate-700 outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Vencimiento</label>
                      <FastInput
                        type="text"
                        value={editingReceipt.expiryDate}
                        onChange={(e) => setEditingReceipt({ ...editingReceipt, expiryDate: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md text-[10px] font-black text-slate-700 outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label className="text-[7px] font-black text-slate-400 uppercase tracking-widest ml-1">Saldo Ant.</label>
                    <FastInput
                      type="number"
                      value={editingReceipt.previousBalance}
                      onChange={(e) => setEditingReceipt({ ...editingReceipt, previousBalance: Number(e.target.value) })}
                      className="w-full px-2 py-2 bg-white border border-slate-200 rounded-md text-[10px] font-black text-slate-800 outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[7px] font-black text-slate-400 uppercase tracking-widest ml-1">Abono</label>
                    <FastInput
                      type="number"
                      value={editingReceipt.amountPaid}
                      onChange={(e) => setEditingReceipt({ ...editingReceipt, amountPaid: Number(e.target.value) })}
                      className="w-full px-2 py-2 bg-white border border-emerald-300 rounded-md text-[10px] font-black text-emerald-700 outline-none shadow-sm"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[7px] font-black text-slate-400 uppercase tracking-widest ml-1">Saldo Act.</label>
                    <FastInput
                      type="number"
                      value={editingReceipt.remainingBalance}
                      onChange={(e) => setEditingReceipt({ ...editingReceipt, remainingBalance: Number(e.target.value) })}
                      className="w-full px-2 py-2 bg-white border border-red-300 rounded-md text-[10px] font-black text-red-700 outline-none shadow-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Cuotas Pagadas</label>
                    <FastInput
                      type="number"
                      value={editingReceipt.paidInstallments}
                      onChange={(e) => setEditingReceipt({ ...editingReceipt, paidInstallments: Number(e.target.value) })}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md text-[11px] font-black text-slate-800 text-center"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Total Cuotas</label>
                    <FastInput
                      type="number"
                      value={editingReceipt.totalInstallments}
                      onChange={(e) => setEditingReceipt({ ...editingReceipt, totalInstallments: Number(e.target.value) })}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md text-[11px] font-black text-slate-800 text-center"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="p-5 bg-white border-t border-slate-100 flex gap-3 sticky bottom-0">
              <button
                onClick={async () => {
                  if (!editingReceipt) return;
                  const finalReceipt = generateReceiptText(editingReceipt, state.settings);
                  setReceipt(finalReceipt);
                  setEditingReceipt(null); // This line removes the editor UI by setting editingReceipt to null

                  // Silent print
                  const { printText } = await import('../services/bluetoothPrinterService');
                  printText(finalReceipt).catch(() => { });

                  // WhatsApp Automático
                  const client = (Array.isArray(state.clients) ? state.clients : []).find(c => c.name === editingReceipt.clientName);
                  if (client) {
                    const phone = (client.phone || '').replace(/\D/g, '');
                    window.open(`https://wa.me/${normalizePhone(phone, state.settings.country)}?text=${encodeURIComponent("registro")}`, '_blank');
                  }
                }}
                className="flex-1 py-4 bg-emerald-600 text-white rounded-md font-black uppercase text-xs tracking-widest shadow-xl active:scale-95 transition-all flex items-center justify-center gap-2"
              >
                <i className="fa-solid fa-paper-plane"></i> FINALIZAR Y ENVIAR
              </button>
            </div>
          </div>
        </div>, document.body
      )}

      {receipt && createPortal(
        <div className="fixed inset-0 bg-[#0f172a]/95 flex items-start justify-center z-[9999] p-4 overflow-y-auto pt-10 md:pt-20" style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh' }}>
          <div className="bg-white rounded-md text-center max-w-sm w-full animate-scaleIn shadow-2xl overflow-hidden">
            {/* Header de navegación en el ticket */}
            <div className="flex justify-between items-center px-6 py-4 border-b border-slate-100 italic bg-white sticky top-0">
              <button onClick={resetUI} className="text-slate-400 hover:text-slate-600 transition-all active:scale-90">
                <i className="fa-solid fa-arrow-left text-lg"></i>
              </button>
              <span className="text-[10px] font-black text-slate-300 uppercase tracking-widest">{((t as any).receipt?.viewTitle) || 'VISTA DE COMPROBANTE'}</span>
              <button onClick={resetUI} className="text-slate-400 hover:text-red-500 transition-all active:scale-90">
                <i className="fa-solid fa-xmark text-xl"></i>
              </button>
            </div>

            <div className="p-6 md:p-8">
              <div className="w-16 h-16 bg-green-100 text-green-600 rounded-md flex items-center justify-center mx-auto mb-6 text-3xl shadow-xl border border-green-200">
                <i className="fa-solid fa-check-double"></i>
              </div>
              <h3 className="text-xl font-black text-slate-800 mb-6 uppercase tracking-tighter">{((t as any).receipt?.successMsg) || '¡Gestión Exitosa!'}</h3>
              <div className="bg-slate-50 p-4 md:p-6 rounded-md md:rounded-md font-mono text-[9px] md:text-[10px] text-left mb-8 max-h-60 overflow-y-auto border border-slate-200 text-black font-black shadow-inner whitespace-pre-wrap leading-relaxed">
                <ColoredReceipt receipt={receipt || ''} />
              </div>
              <div className="flex flex-col gap-2">
                <button onClick={resetUI} className="w-full py-4 bg-slate-900 text-white rounded-md font-black uppercase text-[10px] tracking-widest shadow-2xl active:scale-95 transition-all">{((t as any).receipt?.finish) || 'Finalizar y Salir'}</button>
                <button
                  onClick={async () => {
                    const { printText } = await import('../services/bluetoothPrinterService');
                    printText(receipt || '').catch(e => alert("Error impresión: " + e));
                  }}
                  className="w-full py-4 bg-purple-600 text-white rounded-md font-black uppercase text-[10px] tracking-widest shadow-xl active:scale-95 transition-all"
                >
                  <i className="fa-solid fa-print mr-2"></i> {((t as any).receipt?.reprint) || 'Re-Imprimir Ticket'}
                </button>
                <button
                  disabled={isSharing}
                  onClick={handleShareReceiptPDF}
                  className={`w-full py-4 bg-emerald-600 text-white rounded-md font-black uppercase text-[10px] tracking-widest shadow-xl active:scale-95 transition-all flex items-center justify-center gap-2 ${isSharing ? 'opacity-50' : ''}`}
                >
                  {isSharing ? <i className="fa-solid fa-spinner animate-spin"></i> : <i className="fa-brands fa-whatsapp"></i>}
                  {isSharing ? ((t as any).receipt?.generatingPdf || 'GENERANDO PDF...') : ((t as any).receipt?.sendWhatsapp || 'Enviar por WhatsApp (PDF)')}
                </button>
                <button
                  disabled={isSharing}
                  onClick={handleShareReceiptPhoto}
                  className={`w-full py-4 bg-emerald-500 text-white rounded-md font-black uppercase text-[10px] tracking-widest shadow-xl active:scale-95 transition-all flex items-center justify-center gap-2 ${isSharing ? 'opacity-50' : ''}`}
                >
                  {isSharing ? <i className="fa-solid fa-spinner animate-spin"></i> : <i className="fa-solid fa-camera"></i>}
                  {isSharing ? ((t as any).receipt?.generatingPhoto || 'GENERANDO FOTO...') : ((t as any).receipt?.sendPhoto || 'ENVIAR FOTO DE RECIBO')}
                </button>
              </div>
            </div>
          </div>
        </div>, document.body
      )}

      {/* MODAL DE OBSERVACIÓN NO PAGO */}
      {noPayLoanId && createPortal(
        <div className="fixed inset-0 bg-slate-300/80 backdrop-blur-sm flex items-center justify-center z-[9999] p-4" style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh' }}>
          <div className="bg-slate-800 border border-slate-700 rounded-md shadow-2xl w-full max-w-md overflow-hidden animate-scaleIn">
            <div className="p-4 bg-slate-900 border-b border-slate-800 flex justify-between items-center">
              <h3 className="text-sm font-black text-white uppercase tracking-widest text-red-500">
                <i className="fa-solid fa-triangle-exclamation mr-2"></i> MOTIVO DE NO PAGO
              </h3>
              <button onClick={() => setNoPayLoanId(null)} className="text-slate-400 hover:text-white transition-colors">
                <i className="fa-solid fa-xmark text-lg"></i>
              </button>
            </div>
            <div className="p-6 space-y-6">
              <div>
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2">Observación (Opcional pero recomendado)</label>
                <textarea
                  value={noPayNotes}
                  onChange={e => setNoPayNotes(e.target.value)}
                  placeholder="Ej: Cliente de viaje, local cerrado, pidió pasar mañana..."
                  className="w-full h-24 p-3 bg-slate-900 border border-slate-700 text-white text-sm font-medium rounded-md outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500 transition-all resize-none"
                  autoFocus
                />
              </div>
              <div className="flex gap-3">
                <button
                  onClick={() => setNoPayLoanId(null)}
                  className="flex-1 py-3 bg-slate-700 hover:bg-slate-600 text-white font-black text-[10px] uppercase tracking-widest rounded-md transition-all active:scale-95"
                >
                  Cancelar
                </button>
                <button
                  onClick={() => {
                    spawnNoPayConfirmAnim();
                    handleQuickAction(noPayLoanId, CollectionLogType.NO_PAGO, undefined, false, false, noPayNotes);
                    setNoPayLoanId(null);
                  }}
                  className="flex-1 py-3 bg-red-600 hover:bg-red-500 text-white font-black text-[10px] uppercase tracking-widest rounded-md shadow-lg shadow-red-900/50 transition-all active:scale-95 flex justify-center items-center gap-2"
                >
                  <i className="fa-solid fa-save"></i> Guardar No Pago
                </button>
              </div>
            </div>
          </div>
        </div>, document.body
      )}

      {/* CONTENEDOR OCULTO PARA CAPTURA DE RECIBO EN IMAGEN */}
      {receipt && (
        <div id="receipt-container-hidden-loans" style={{ position: 'fixed', left: '-5000px', top: '0', opacity: '0', pointerEvents: 'none', zIndex: -1, background: '#ffffff', width: '400px', padding: '8px', boxSizing: 'border-box' }}>
          <PrintableReceiptCard receipt={receipt || ''} settings={state.settings} cardRef={receiptCardRef} />
        </div>
      )}

      {/* Modal de Penalización — solo Admin/Gerente */}
      {penaltyLoan && isAdminOrManager && (
        <PenaltyModal
          loan={penaltyLoan}
          state={state}
          onClose={() => setPenaltyLoanId(null)}
          onSuccess={handlePenaltySuccess}
        />
      )}

    </div>
  );
};

export default Loans;
