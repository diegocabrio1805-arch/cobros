import React, { useState, useMemo, useEffect, useRef } from 'react';
import FastInput from './FastInput';
import { AppState, CollectionLog, CollectionLogType, PaymentStatus, Role, LoanStatus, Client, Loan, Penalty } from '../types';
import { formatCurrency, generateReceiptText, getReceiptCollectorName, getDaysOverdue, getLocalDateStringForCountry, generateUUID, calculateTotalPaidFromLogs, convertReceiptForWhatsApp, parseAmount, normalizePhone, getSearchRelevanceScore } from '../utils/helpers';
import { getTranslation } from '../utils/translations';
import { generateNoPaymentAIReminder } from '../services/geminiService';
import { supabase } from '../utils/supabaseClient';
import { ColoredReceipt, PrintableReceiptCard } from './ColoredReceipt';
import PenaltyModal from './PenaltyModal';
import { Geolocation } from '@capacitor/geolocation';
import PullToRefresh from './PullToRefresh';
import { getFastLocation } from '../utils/gpsHelper';
import { spawnMoneyConfirmAnim, spawnNoPayConfirmAnim } from '../utils/moneyConfirmAnim';
import { Share } from '@capacitor/share';
import { Capacitor } from '@capacitor/core';
// Helper optimizado: abre WhatsApp sin delay ni bloqueo de popup
const openWhatsApp = (phone: string, text: string, countryCode: string) => {
  const targetPhone = normalizePhone(phone, countryCode);
  const wpUrl = `https://wa.me/${targetPhone}?text=${encodeURIComponent(text)}`;
  if (Capacitor.isNativePlatform()) {
    window.open(wpUrl, '_system');
  } else {
    window.open(wpUrl, '_blank');
  }
};
interface CollectionRouteProps {
  state: AppState;
  addCollectionAttempt: (log: CollectionLog, skipSync?: boolean) => void;
  deleteCollectionLog?: (logId: string) => void;
  updateClient?: (client: Client) => void;
  deleteClient?: (clientId: string) => void;
  onForceSync?: (silent?: boolean, message?: string, fullSync?: boolean, skipPull?: boolean) => Promise<void>;
  activeLocation?: { lat: number, lng: number, timestamp: number } | null;
  onUpdateLoan?: (loan: Loan) => void;
}

const CollectionRoute: React.FC<CollectionRouteProps> = ({ state, addCollectionAttempt, deleteCollectionLog, updateClient, deleteClient, onForceSync, activeLocation, onUpdateLoan }) => {
  const [viewMode, setViewMode] = useState<'active' | 'hidden'>('active');
  const [selectedClient, setSelectedClient] = useState<string | null>(null);
  const [amountInput, setAmountInput] = useState<string>('0');
  const [isVirtualProcessing, setIsVirtualProcessing] = useState(false);
  const [isRenewalProcessing, setIsRenewalProcessing] = useState(false);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [isSharing, setIsSharing] = useState(false);
  const receiptCardRef = useRef<HTMLDivElement>(null);
  const qrChannelRef = useRef<any>(null);
  // FIX CRÍTICO-1: Evitar doble débito si el callback QR y un clic manual ocurren simultáneamente
  const qrPaymentProcessedRef = useRef(false);

  // ── Penalty state ──────────────────────────────────────────────────────────
  const [penaltyLoanId, setPenaltyLoanId] = useState<string | null>(null);
  const penaltyLoan = penaltyLoanId
    ? (Array.isArray(state.loans) ? state.loans : []).find(l => l.id === penaltyLoanId) ?? null
    : null;

  // --- BANCARD QR INTEGRATION STATES ---
  const [isQrProcessing, setIsQrProcessing] = useState(false);
  const [qrCodePayload, setQrCodePayload] = useState<string | null>(null);
  const [isWaitingForQrPayment, setIsWaitingForQrPayment] = useState(false);
  const [hasQrConfig, setHasQrConfig] = useState(false);

  // Fase A2: Cache en memoria por gerenteId para evitar consultar credenciales_bancard en cada clic de cliente
  useEffect(() => {
    const checkQrConfig = async () => {
      if (!state.currentUser) return;
      const managerId = state.currentUser.role === Role.COLLECTOR
        ? state.currentUser.managedBy
        : state.currentUser.id;
      if (!managerId) {
        setHasQrConfig(false);
        return;
      }
      const cache = (window as any).__bancardQrConfigCache as Map<string, boolean> | undefined
        || ((window as any).__bancardQrConfigCache = new Map<string, boolean>());
      if (cache.has(managerId)) {
        setHasQrConfig(cache.get(managerId)!);
        return;
      }
      try {
        const { data, error } = await supabase
          .from('credenciales_bancard')
          .select('id')
          .eq('gerente_id', managerId)
          .maybeSingle();
        if (!error) {
          const configured = !!data;
          cache.set(managerId, configured);
          setHasQrConfig(configured);
        } else {
          setHasQrConfig(false);
        }
      } catch (err) {
        setHasQrConfig(false);
      }
    };
    checkQrConfig();
  }, [state.currentUser?.id, state.currentUser?.managedBy, state.currentUser?.role]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchTerm);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const isAdminOrManager = state.currentUser?.role === Role.ADMIN || state.currentUser?.role === Role.MANAGER;
  const currentUserId = state.currentUser?.id;
  const [selectedCollectorFilter, setSelectedCollectorFilter] = useState<string>(isAdminOrManager ? 'all' : (currentUserId || ''));

  const countryTodayStr = getLocalDateStringForCountry(state.settings.country);

  const [startDate, setStartDate] = useState<string>(countryTodayStr);
  const [endDate, setEndDate] = useState<string>(countryTodayStr);

  const ITEMS_PER_PAGE = 15;
  const [currentPage, setCurrentPage] = useState(1);

  const t = getTranslation(state.settings.language);

  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearch, selectedCollectorFilter, viewMode]);

  const isViewingToday = useMemo(() => {
    return startDate === countryTodayStr && endDate === countryTodayStr;
  }, [startDate, endDate, countryTodayStr]);

  const routeLoans = useMemo(() => {
    let loans = (Array.isArray(state.loans) ? state.loans : []).filter(l => !l.deletedAt && !(l as any).deleted_at && (l.status === LoanStatus.ACTIVE || l.status === LoanStatus.PAID || l.status === LoanStatus.DEFAULT));
    if (isAdminOrManager && selectedCollectorFilter !== 'all') {
      const filterLower = selectedCollectorFilter.toLowerCase();
      loans = loans.filter(l => (l.collectorId || (l as any).collector_id)?.toLowerCase() === filterLower);
    } else if (!isAdminOrManager && currentUserId) {
      const myLower = currentUserId.toLowerCase();
      loans = loans.filter(l => (l.collectorId || (l as any).collector_id)?.toLowerCase() === myLower);
    }
    // Consolidar a 1 préstamo principal por cliente (igual que Cartera/Clientes y Cobros) para no duplicar saldos
    const byClient = new Map<string, Loan[]>();
    loans.forEach(l => {
      const cId = l.clientId || (l as any).client_id;
      if (!cId) return;
      if (!byClient.has(cId)) byClient.set(cId, []);
      byClient.get(cId)!.push(l);
    });
    const deduplicated: Loan[] = [];
    byClient.forEach(clientLoans => {
      const sorted = [...clientLoans].sort((a, b) => {
        const aActive = (a.status === LoanStatus.ACTIVE || a.status === LoanStatus.DEFAULT) ? 0 : 1;
        const bActive = (b.status === LoanStatus.ACTIVE || b.status === LoanStatus.DEFAULT) ? 0 : 1;
        if (aActive !== bActive) return aActive - bActive;
        const aLegacy = String(a.id || '').startsWith('L-') ? 1 : 0;
        const bLegacy = String(b.id || '').startsWith('L-') ? 1 : 0;
        if (aLegacy !== bLegacy) return aLegacy - bLegacy;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
      if (sorted[0]) deduplicated.push(sorted[0]);
    });
    return deduplicated;
  }, [state.loans, selectedCollectorFilter, isAdminOrManager, currentUserId]);

  const gpsStatus = { text: '', color: '', textColor: '', animate: '' };

  const handleRecoverClient = (client: Client) => {
    if (updateClient && confirm(`¿RECUPERAR CLIENTE ${client.name.toUpperCase()} A LA RUTA ACTIVA?`)) {
      updateClient({ ...client, isHidden: false });
    }
  };

  const handleDeleteClient = (client: Client) => {
    if (deleteClient && confirm(`¿ESTÁ SEGURO DE ELIMINAR A ${client.name.toUpperCase()}?\n\nESTA ACCIÓN BORRARÁ TODO SU HISTORIAL DE CRÉDITOS Y PAGOS.\nNO SE PUEDE DESHACER.`)) {
      deleteClient(client.id);
    }
  };

  // ── Penalty handler ───────────────────────────────────────────────────────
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

    // Actualiza el loan en el estado local a través del callback del padre
    if (onUpdateLoan) onUpdateLoan(updatedLoan);
    setPenaltyLoanId(null);
    // Sincronizar para que el cobrador vea los cambios
    if (onForceSync) onForceSync(true, 'Penalización aplicada ✓', false, true);
  };

  // OPTIMIZATION: Index payment logs & no-pay logs by loanId in a single O(N) pass (Fase A1)
  const { logsByLoan, noPayLogsByLoan } = useMemo(() => {
    const paymentMap: Record<string, CollectionLog[]> = {};
    const noPayMap: Record<string, CollectionLog[]> = {};
    (Array.isArray(state.collectionLogs) ? state.collectionLogs : []).forEach(log => {
      if (!log || log.deletedAt || (log as any).deleted_at) return;
      if (log.isOpening || (log as any).is_opening) return;
      const logType = String(log.type || '').toUpperCase();
      if (logType === 'PAGO' || logType === CollectionLogType.PAYMENT) {
        if (!paymentMap[log.loanId]) paymentMap[log.loanId] = [];
        paymentMap[log.loanId].push(log);
      } else if (logType === 'NO_PAGO' || log.type === CollectionLogType.NO_PAGO) {
        if (!noPayMap[log.loanId]) noPayMap[log.loanId] = [];
        noPayMap[log.loanId].push(log);
      }
    });
    return { logsByLoan: paymentMap, noPayLogsByLoan: noPayMap };
  }, [state.collectionLogs]);

  const enrichedRoute = useMemo(() => {
    const parseLocal = (s: string) => {
      if (!s) return new Date();
      const parts = s.split('-').map(Number);
      return new Date(parts[0], parts[1] - 1, parts[2]);
    };

    const startLimit = parseLocal(startDate);
    startLimit.setHours(0, 0, 0, 0);
    const endLimit = parseLocal(endDate);
    endLimit.setHours(23, 59, 59, 999);

    const clientsMap = (Array.isArray(state.clients) ? state.clients : []).reduce((acc, c) => {
      acc[c.id] = c;
      return acc;
    }, {} as Record<string, any>);

    const usersMap = (Array.isArray(state.users) ? state.users : []).reduce((acc, u) => {
      acc[u.id.toLowerCase()] = u;
      return acc;
    }, {} as Record<string, any>);

    return (Array.isArray(routeLoans) ? routeLoans : []).map(loan => {
      const client = clientsMap[loan.clientId];
      const loanLogs = logsByLoan[loan.id] || [];

      // Regla de Oro: Histórico total respetando el corte de MIGRACIÓN EXCEL para determinar saldo y mora
      const totalPaidAllTime = calculateTotalPaidFromLogs(loan, state.collectionLogs, loanLogs);

      const rangeLogs = (Array.isArray(loanLogs) ? loanLogs : []).filter(log => {
        const logDate = new Date(log.date);
        return logDate >= startLimit && logDate <= endLimit;
      });

      const totalPaidInRange = (Array.isArray(rangeLogs) ? rangeLogs : [])
        .filter(log => log.type === CollectionLogType.PAYMENT)
        .reduce((acc, curr) => acc + (curr.amount || 0), 0);

      const noPayLogs = noPayLogsByLoan[loan.id] || [];
      const hasNoPayReport = noPayLogs.some(log => {
        const logDate = new Date(log.date);
        return logDate >= startLimit && logDate <= endLimit;
      });
      
      const collectorIdLower = (loan.collectorId || (loan as any).collector_id || '').toLowerCase();
      const collector = usersMap[collectorIdLower];

      // CALCULO DE SALDO PENDIENTE REAL HASTA HOY
      const todayEnd = new Date();
      todayEnd.setHours(23, 59, 59, 999);

      // Suma de lo que debería haber pagado hasta el final del día de hoy
      const dueUntilToday = (Array.isArray(loan.installments) ? loan.installments : [])
        .filter(inst => new Date(inst.dueDate + 'T00:00:00') <= todayEnd)
        .reduce((acc, inst) => acc + inst.amount, 0);

      // FIX MEDIA-CL4: Redondeo seguro para evitar imprecisiones de punto flotante en JS
      // Si lo pagado históricamente cubre o supera lo debido hasta hoy, el saldo es 0 (Al Día)
      const realDailyBalance = Math.round(Math.max(0, dueUntilToday - totalPaidAllTime) * 100) / 100;

      const totalBalance = Math.round(Math.max(0, loan.totalAmount - totalPaidAllTime) * 100) / 100;

      return {
        ...loan,
        client,
        collectorName: collector?.name || 'Admin',
        paidPeriod: totalPaidInRange, // Lo que pagó hoy (para reportes de recaudo)
        visitedNoPayment: hasNoPayReport,
        dailyBalance: isViewingToday ? realDailyBalance : 0,
        totalBalance: totalBalance
      };
    }).filter(item => {
      if (!isViewingToday) {
        if (viewMode === 'hidden') return item.client?.isHidden;
        return (item.paidPeriod > 0 || item.visitedNoPayment) && !item.client?.isHidden;
      }
      if (viewMode === 'hidden') return item.client?.isHidden;
      return item.status !== LoanStatus.PAID && item.totalBalance > 0.01 && !item.client?.isHidden;
    }).sort((a, b) => {
      if (viewMode === 'hidden') {
        const dateA = a.client?.createdAt ? new Date(a.client.createdAt).getTime() : 0;
        const dateB = b.client?.createdAt ? new Date(b.client.createdAt).getTime() : 0;
        return dateB - dateA; // Más recientes arriba
      }
      return 0; // Mantener orden original en ruta activa
    });
  }, [routeLoans, logsByLoan, noPayLogsByLoan, state.clients, startDate, endDate, isViewingToday, state.users, viewMode]);

  const filteredRoute = useMemo(() => {
    const validEnriched = Array.isArray(enrichedRoute) ? enrichedRoute : [];
    const q = debouncedSearch.trim();
    if (!q) return validEnriched;
    const s = q.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, "");
    const searchClean = s.replace(/\D/g, '');
    return validEnriched.filter(item => {
      const nameNorm = (item.client?.name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, "");
      const addressNorm = (item.client?.address || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, "");
      const docNorm = (item.client?.documentId || '').replace(/\s+/g, "").toLowerCase();
      const idNorm = (item.client?.id || '').replace(/\s+/g, "").toLowerCase();
      const phoneNorm = (item.client?.phone || '').replace(/\D/g, '');
      const secondaryPhoneNorm = (item.client?.secondaryPhone || '').replace(/\D/g, '');

      return nameNorm.includes(s) ||
        addressNorm.includes(s) ||
        docNorm.includes(s) ||
        idNorm.includes(s) ||
        (searchClean ? (phoneNorm.includes(searchClean) || secondaryPhoneNorm.includes(searchClean)) : false);
    }).sort((a, b) => {
      const sA = getSearchRelevanceScore(q, a.client?.name, a.client?.documentId, a.client?.phone, a.client?.secondaryPhone, a.client?.address);
      const sB = getSearchRelevanceScore(q, b.client?.name, b.client?.documentId, b.client?.phone, b.client?.secondaryPhone, b.client?.address);
      return sA - sB;
    });
  }, [enrichedRoute, debouncedSearch]);

  const totalCollectedInView = useMemo(() => {
    return (Array.isArray(filteredRoute) ? filteredRoute : []).reduce((acc, curr) => acc + (curr.paidPeriod || 0), 0);
  }, [filteredRoute]);

  const totalPages = Math.ceil((Array.isArray(filteredRoute) ? filteredRoute.length : 0) / ITEMS_PER_PAGE);
  const paginatedRoute = useMemo(() => {
    const validFiltered = Array.isArray(filteredRoute) ? filteredRoute : [];
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return validFiltered.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredRoute, currentPage]);

  const resetUI = () => {
    if ((window as any).qrPaymentTimer) {
      clearTimeout((window as any).qrPaymentTimer);
    }
    if (qrChannelRef.current) {
      supabase.removeChannel(qrChannelRef.current);
      qrChannelRef.current = null;
    }
    setReceipt(null);
    setSelectedClient(null);
    setIsProcessing(false);
    setIsVirtualProcessing(false);
    setIsRenewalProcessing(false);
    setIsQrProcessing(false);
    setQrCodePayload(null);
    setIsWaitingForQrPayment(false);
    setAmountInput('0');
  };

  const handleOpenPayment = (clientId: string, loan: any) => {
    if (!isViewingToday) return;
    setSelectedClient(clientId);
    const instVal = Number(loan?.installmentValue) || 0;
    const paidPer = Number(loan?.paidPeriod) || 0;
    const initialAmount = Math.max(0, instVal - paidPer);
    setAmountInput(initialAmount.toString());
    setIsVirtualProcessing(false);
    setIsRenewalProcessing(false);
    setIsQrProcessing(false);
    setQrCodePayload(null);
    setIsWaitingForQrPayment(false);
  };

  const triggerPrintTicket = (receiptText: string) => {
    const printWin = window.open('', '_blank', 'width=400,height=600');
    if (printWin) {
      const pre = printWin.document.createElement('pre');
      pre.style.cssText = 'font-family:monospace;white-space:pre-wrap;padding:20px;font-size:12px;margin:0;';
      pre.textContent = receiptText;
      printWin.document.body.innerHTML = '';
      printWin.document.body.appendChild(pre);
      printWin.focus();
      printWin.print();
      printWin.close();
    }
  };

  const setMethodInRoute = (method: 'cash' | 'virtual' | 'renewal' | 'qr') => {
    const wasRenewal = isRenewalProcessing;
    setIsVirtualProcessing(method === 'virtual');
    setIsRenewalProcessing(method === 'renewal');
    setIsQrProcessing(method === 'qr');

    const loan = (Array.isArray(enrichedRoute) ? enrichedRoute : []).find(l => l.clientId === selectedClient);
    if (!loan) return;
    if (method === 'renewal') {
      const totalPaid = calculateTotalPaidFromLogs(loan, state.collectionLogs);
      setAmountInput(Math.max(0, loan.totalAmount - totalPaid).toString());
    } else if (wasRenewal) {
      setAmountInput(Math.max(0, loan.installmentValue - (loan.paidPeriod || 0)).toString());
    }
  };

  const handleGenerateQr = async () => {
    if (!selectedClient || !state.currentUser) return;
    const loan = (Array.isArray(state.loans) ? state.loans : []).find(l => l.clientId === selectedClient && l.status !== LoanStatus.PAID);
    if (!loan) {
      alert("No se encontró ningún préstamo activo para este cliente.");
      return;
    }

    setIsProcessing(true);
    setIsWaitingForQrPayment(true);
    
    try {
      const amount = parseAmount(amountInput);
      const uniqueRef = `bancard_ref_${generateUUID().slice(0,8)}`;

      // 1. Insertar el pago en estado PENDING en la tabla pagos_qr de Supabase
      const { data: pagoQrData, error } = await supabase
        .from('pagos_qr')
        .insert({
          loan_id: loan.id,
          collector_id: state.currentUser.id,
          amount: amount,
          status: 'PENDING',
          bancard_process_id: uniqueRef
        })
        .select()
        .single();

      if (error) {
        throw new Error(error.message);
      }

      // 2. Generar el código QR scannable de prueba
      setTimeout(() => {
        const mockPayload = `Bancard-QR|Monto:${amount}|Comercio:${state.settings.companyName || 'Anexo Cobro'}|Ref:${uniqueRef}`;
        setQrCodePayload(`https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(mockPayload)}`);
        setIsProcessing(false);
      }, 1500);

      // 3. Suscribirse en Supabase Realtime a cambios en este pago QR
      if (qrChannelRef.current) {
        supabase.removeChannel(qrChannelRef.current);
      }

      const channel = supabase
        .channel(`pago_qr_${pagoQrData.id}`)
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'pagos_qr',
            filter: `id=eq.${pagoQrData.id}`
          },
          async (payload: any) => {
            console.log("Cambio detectado en tiempo real:", payload);
            if (payload.new && payload.new.status === 'COMPLETED') {
              if (qrPaymentProcessedRef.current) return; // 🛡️ Guard CRÍTICO-1
              qrPaymentProcessedRef.current = true;
              
              // Limpiar la suscripción y el QR
              if (qrChannelRef.current) {
                supabase.removeChannel(qrChannelRef.current);
                qrChannelRef.current = null;
              }
              setIsWaitingForQrPayment(false);
              setQrCodePayload(null);
              
              // Registrar abono real
              await handleAction(
                selectedClient!,
                loan.id,
                CollectionLogType.PAYMENT,
                amount,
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
      setIsProcessing(false);
      setIsWaitingForQrPayment(false);
    }
  };

  const handleCancelQr = async () => {
    if (qrChannelRef.current) {
      supabase.removeChannel(qrChannelRef.current);
      qrChannelRef.current = null;
    }

    const loan = (Array.isArray(state.loans) ? state.loans : []).find(l => l.clientId === selectedClient && l.status !== LoanStatus.PAID);
    if (loan && state.currentUser) {
      try {
        await supabase
          .from('pagos_qr')
          .update({ status: 'CANCELLED' })
          .eq('loan_id', loan.id)
          .eq('status', 'PENDING');
      } catch (err) {
        console.warn("[QR] No se pudo cancelar el registro en DB:", err);
      }
    }

    setIsWaitingForQrPayment(false);
    setQrCodePayload(null);
    setIsProcessing(false);
    setMethodInRoute('cash');
  };

  const handleAction = async (clientId: string, loanId: string, type: CollectionLogType, customAmount?: number, isVirtual: boolean = false, isRenewal: boolean = false) => {
    if (isProcessing) return;
    const loan = (Array.isArray(state.loans) ? state.loans : []).find(l => l.id === loanId);
    if (!loan) return;

    setIsProcessing(true);
    try {
      const amountToApply = customAmount || parseAmount(amountInput);
      const logId = generateUUID();

      let currentLocation = await getFastLocation(activeLocation);

      const log: CollectionLog = {
        id: logId,
        clientId,
        loanId,
        type,
        amount: type === CollectionLogType.PAYMENT ? amountToApply : undefined,
        date: new Date().toISOString(),
        location: currentLocation,
        isVirtual,
        isRenewal,
        companySnapshot: state.settings
      };

      // Add record via parent callback, omitting auto-sync to let onForceSync handle it efficiently
      addCollectionAttempt(log, true);

      let syncPromise: Promise<void> = Promise.resolve();
      if (type === CollectionLogType.PAYMENT || type === CollectionLogType.NO_PAGO) {
        const syncMsg = currentLocation.lat === 0 ? "Registrando (Sin GPS)..." : "Registrando...";
        if (onForceSync) {
          const rawSync = onForceSync(true, syncMsg, false, true).catch(() => {});
          if (type === CollectionLogType.PAYMENT) {
            syncPromise = Promise.race([
              rawSync,
              new Promise<void>(resolve => window.setTimeout(resolve, 3000))
            ]);
          }
        }
      }

      const client = (Array.isArray(state.clients) ? state.clients : []).find(c => c.id === clientId);

      if (client && type === CollectionLogType.PAYMENT) {
        const installments = Array.isArray(loan.installments) ? loan.installments : [];
        // Regla de Oro: Recalculamos el total abonado BASADO EN EL HISTORIAL (incluyendo el nuevo pago)
        const totalPaidHistory = calculateTotalPaidFromLogs(loan, state.collectionLogs) + amountToApply;

        const overdueDays = getDaysOverdue(loan, state.settings, totalPaidHistory);
        const lastDueDate = installments.length > 0 ? installments[installments.length - 1].dueDate : loan.createdAt;

        // Cuotas pagadas basadas en el dinero total / valor cuota
        const progress = totalPaidHistory / (loan.installmentValue || 1);
        const formattedProgress = progress % 1 === 0 ? progress : Math.floor(progress * 10) / 10;

        const receiptText = generateReceiptText({
          clientName: client.name,
          collectorName: getReceiptCollectorName(loan, client, state.users, state.currentUser, state.loans),
          amountPaid: amountToApply,
          previousBalance: Math.max(0, (loan.totalAmount || 0) - (totalPaidHistory - amountToApply)),
          loanId,
          startDate: loan.createdAt,
          expiryDate: lastDueDate,
          daysOverdue: overdueDays,
          remainingBalance: Math.max(0, (loan.totalAmount || 0) - totalPaidHistory),
          paidInstallments: Number(formattedProgress), // Pasamos el progreso calculado
          totalInstallments: loan.totalInstallments || 0,
          isRenewal,
          isVirtual,
          installmentValue: loan.installmentValue,
          totalPaidAmount: totalPaidHistory,
          principal: loan.totalAmount,
          frequency: loan.frequency
        }, state.settings);

        // Mostramos el recibo inmediatamente para dar feedback al usuario (No esperar a la impresora)
        setReceipt(receiptText);
        setIsProcessing(false);

        // Disparamos la impresión automática en segundo plano
        import('../services/bluetoothPrinterService').then(({ printText }) => {
          printText(receiptText).catch(e => console.error("Auto print failed:", e));
        });
        
        // WhatsApp optimizado: espera al menos 1.5s (buffer Bluetooth / animación $)
        // y confirmación de subida a Supabase (máx. 3s) antes de pasar la app a segundo plano.
        const minBtDelay = new Promise<void>(resolve => window.setTimeout(resolve, 1500));
        Promise.all([minBtDelay, syncPromise]).finally(() => {
          openWhatsApp(client.phone, 'registro', state.settings.country);
        });
      } else if (client && type === CollectionLogType.NO_PAGO) {
        const totalPaid = calculateTotalPaidFromLogs(loan, state.collectionLogs);
        const remainingBalance = Math.max(0, loan.totalAmount - totalPaid);
        const daysOverdue = getDaysOverdue(loan, state.settings, totalPaid);
        
        let msg = '';
        if (client.customNoPayMessage) {
          msg = client.customNoPayMessage
              .replace('{cliente}', client.name)
              .replace('{saldo}', formatCurrency(remainingBalance, state.settings))
              .replace('{atraso}', daysOverdue.toString());
        } else {
          msg = `Hola ${client.name}, te informamos que hoy no se registró tu pago. Tu saldo pendiente es de ${formatCurrency(remainingBalance, state.settings)} y cuentas con ${daysOverdue} días de atraso. Por favor, ponte al día para evitar inconvenientes gracias`;
        }
        
        // Mostrar GIF animado de No Pago por 2 segundos antes de abrir WhatsApp
        spawnNoPayConfirmAnim();
        const noPayPhone = client.phone;
        const noPayMsg = msg;
        const noPayCountry = state.settings.country;
        setTimeout(() => {
          openWhatsApp(noPayPhone, noPayMsg, noPayCountry);
        }, 2050);
        resetUI();
      }
    } catch (e) {
      console.error(e);
      resetUI();
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDeleteHistoryPayment = (loanId: string) => {
    const parseLocal = (s: string) => {
      const parts = s.split('-').map(Number);
      return new Date(parts[0], parts[1] - 1, parts[2]);
    };
    const startLimit = parseLocal(startDate);
    startLimit.setHours(0, 0, 0, 0);
    const endLimit = parseLocal(endDate);
    endLimit.setHours(23, 59, 59, 999);

    const targetLogs = (Array.isArray(state.collectionLogs) ? state.collectionLogs : [])
      .filter(l => l.loanId === loanId && l.type === CollectionLogType.PAYMENT && !l.deletedAt)
      .filter(l => {
        const d = new Date(l.date);
        return d >= startLimit && d <= endLimit;
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    if (targetLogs.length > 0) {
      deleteCollectionLog?.(targetLogs[0].id);
    } else {
      alert("No hay pagos para este crédito en el rango seleccionado.");
    }
  };

  const handleShareReceiptPDF = async () => {
    if (!receiptCardRef.current || !receipt || isSharing) return;
    setIsSharing(true);

    try {
      const html2canvas = (await import('html2canvas')).default;
      const { jsPDF } = await import('jspdf');

      // 1. Mostrar temporalmente para captura
      const container = document.getElementById('receipt-container-hidden-route');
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

      const { Filesystem, Directory } = await import('@capacitor/filesystem');
      const savedFile = await Filesystem.writeFile({
        path: fileName,
        data: pdfBase64,
        directory: Directory.Cache
      });

      await Share.share({
        title: 'Recibo de Pago',
        text: 'Comprobante de Operacin',
        url: savedFile.uri,
        dialogTitle: 'Enviar Recibo por WhatsApp'
      });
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
      const container = document.getElementById('receipt-container-hidden-route');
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

      if (!canvas) throw new Error("No se pudo crear el lienzo.");

      // Obtener nombre del cliente del recibo para el nombre del archivo (sanitizado para Android Cache)
      const clientMatch = receipt.match(/CLIENTE: (.*)\n/);
      const clientName = (clientMatch ? clientMatch[1].trim() : 'Recibo').replace(/[^a-zA-Z0-9_-]/g, '_');
      const fileName = `Recibo_${clientName}_${new Date().getTime()}.jpg`;

      if (!Capacitor.isNativePlatform()) {
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.8));
        if (blob) {
          const blobUrl = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = blobUrl;
          link.download = fileName;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
        }
      } else {
        const { Filesystem, Directory } = await import('@capacitor/filesystem');
        const { Share } = await import('@capacitor/share');

        const base64Data = canvas.toDataURL('image/jpeg', 0.8).split(',')[1];

        const savedFile = await Filesystem.writeFile({
          path: fileName,
          data: base64Data,
          directory: Directory.Cache
        });

        await Share.share({
          title: 'Recibo de Pago',
          text: 'Comprobante de Operacin',
          url: savedFile.uri,
          dialogTitle: 'Enviar Foto de Recibo por WhatsApp'
        });
      }
    } catch (err) {
      console.error(err);
      alert("Error al generar imagen del recibo.");
    } finally {
      setIsSharing(false);
      const container = document.getElementById('receipt-container-hidden-route');
      if (container) {
        container.style.display = 'none';
        container.style.visibility = 'hidden';
        container.style.left = '-5000px';
      }
    }
  };

  return (
    <PullToRefresh onRefresh={async () => { if (onForceSync) await onForceSync(false); }}>
      <div className="w-full max-w-6xl mx-auto space-y-4 pb-32 animate-fadeIn px-1 md:px-0">
        <div className="bg-white p-4 md:p-5 rounded-md md:rounded-md border border-slate-200 shadow-sm space-y-4">
          <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
            <div className="flex items-center gap-3 md:gap-4 w-full md:w-auto">
              <div className={`w-10 h-10 md:w-12 md:h-12 shrink-0 ${isViewingToday ? 'bg-emerald-600 shadow-emerald-500/20' : 'bg-blue-600 shadow-blue-500/20'} rounded-md md:rounded-md flex items-center justify-center text-white shadow-xl`}>
                <i className={`fa-solid ${isViewingToday ? 'fa-route' : 'fa-clock-rotate-left'} text-lg md:text-xl`}></i>
              </div>
              <div className="min-w-0">
                <h2 className="text-base md:text-lg font-black text-slate-800 uppercase tracking-tighter truncate">Planilla de Ruta</h2>
                <p className="text-[8px] md:text-[9px] font-black uppercase text-slate-500 tracking-widest truncate">
                  {selectedCollectorFilter === 'all' ? 'CONSOLIDADO' : (Array.isArray(state.users) ? state.users : []).find(u => u.id === selectedCollectorFilter)?.name.toUpperCase()}
                </p>
                <div className="flex items-center gap-1.5 mt-1">
                  <span className={`text-[7px] font-black uppercase tracking-widest text-slate-400`}>GPS Registrador Activo</span>
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full lg:w-auto">
              {isAdminOrManager && (
                <div className="bg-slate-100 px-3 py-1.5 rounded-md border border-slate-200 flex items-center gap-2 shadow-inner">
                  <i className="fa-solid fa-user-gear text-emerald-600 text-[10px]"></i>
                  <select
                    value={selectedCollectorFilter}
                    onChange={(e) => setSelectedCollectorFilter(e.target.value)}
                    className="bg-transparent border-none outline-none text-[9px] font-black text-black uppercase tracking-widest cursor-pointer w-full focus:ring-0"
                  >
                    <option value="all">TODAS LAS RUTAS</option>
                    {(Array.isArray(state.users) ? state.users : [])
                      .filter(u => 
                        u.role === Role.COLLECTOR && (
                          state.currentUser?.role === Role.ADMIN ||
                          u.id.toLowerCase() === currentUserId?.toLowerCase() || 
                          (u.managedBy || (u as any).managed_by)?.toLowerCase() === currentUserId?.toLowerCase()
                        )
                      )
                      .map(u => (
                        <option key={u.id} value={u.id}>{u.name.toUpperCase()}</option>
                      ))
                    }
                  </select>
                </div>
              )}
              <div className="flex items-center justify-between gap-2 bg-slate-100 px-3 py-1.5 rounded-md border border-slate-200 shadow-inner">
                <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="bg-transparent text-[9px] font-black text-black outline-none uppercase w-full" />
                <span className="text-slate-400 font-bold">-</span>
                <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="bg-transparent text-[9px] font-black text-black outline-none uppercase w-full" />
              </div>
              {onForceSync && (
                <button
                  onClick={() => onForceSync(false)}
                  className="bg-emerald-100 text-emerald-700 px-4 py-3 rounded-md border border-emerald-200 flex items-center gap-2 hover:bg-emerald-200 transition-all active:scale-95 shadow-sm"
                >
                  <i className="fa-solid fa-rotate text-[10px] animate-spin-slow"></i>
                  <span className="text-[9px] font-black uppercase tracking-widest">Sincronizar</span>
                </button>
              )}
            </div>

            <div className="flex gap-2 border-t border-slate-100 pt-3">
              <button onClick={() => setViewMode('active')} className={`flex-1 py-3 text-[9px] font-black uppercase tracking-widest rounded-md transition-all ${viewMode === 'active' ? 'bg-slate-900 text-white shadow-lg' : 'bg-slate-50 text-slate-400 hover:bg-slate-100'}`}>Ruta Activa</button>
              <button onClick={() => setViewMode('hidden')} className={`flex-1 py-3 text-[9px] font-black uppercase tracking-widest rounded-md transition-all ${viewMode === 'hidden' ? 'bg-red-600 text-white shadow-lg' : 'bg-slate-50 text-slate-400 hover:bg-slate-100'}`}>Ocultos / Incobrables</button>
            </div>
          </div>

          <div className="flex flex-col md:flex-row items-center gap-3 w-full border-t border-slate-100 pt-3 md:pt-4">
            <div className="relative w-full">
              <FastInput type="search" inputMode="search" autoComplete="off" autoCorrect="off" spellCheck={false} delay={250} placeholder="Filtrar por nombre..." value={searchTerm} onValueChange={setSearchTerm} className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-md md:rounded-md text-base md:text-xs font-bold outline-none focus:ring-2 focus:ring-emerald-500 shadow-inner text-black" />
              <i className="fa-solid fa-search absolute left-4 top-1/2 -translate-y-1/2 text-slate-300 text-[10px] md:text-xs"></i>
            </div>
            <div className="bg-slate-900 px-5 md:px-6 py-3 rounded-md md:rounded-md border border-slate-800 flex flex-row md:flex-col justify-between md:justify-center items-center md:items-end shrink-0 shadow-xl w-full md:w-auto">
              <span className="text-[7px] font-black text-slate-500 uppercase md:mb-0.5">Recaudo</span>
              <span className="text-base md:text-lg font-black text-emerald-400 font-mono leading-none">{formatCurrency(totalCollectedInView, state.settings)}</span>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-md md:rounded-md border border-slate-200 shadow-xl overflow-hidden">
          <div className="overflow-x-auto mobile-scroll-container">
            <table className="w-full text-left border-collapse min-w-[600px]">
              <thead>
                <tr className="bg-slate-100 text-slate-500 text-[8px] md:text-[9px] font-black uppercase border-b border-slate-200">
                  <th className="px-3 md:px-4 py-4">Cliente</th>
                  {viewMode === 'hidden' ? (
                    <>
                      <th className="px-3 md:px-4 py-4 text-center">Registro</th>
                      <th className="px-3 md:px-4 py-4 text-center">Teléfono</th>
                      <th className="px-3 md:px-4 py-4 text-center line-clamp-1">Saldo Deuda</th>
                    </>
                  ) : (
                    <>
                      <th className="px-3 md:px-4 py-4 text-center">Base</th>
                      <th className="px-3 md:px-4 py-4 text-center bg-emerald-50/50">Abono</th>
                      <th className="px-3 md:px-4 py-4 text-center">Estatus</th>
                    </>
                  )}
                  <th className="px-3 md:px-4 py-4 text-center">Gestión</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(Array.isArray(paginatedRoute) ? paginatedRoute : []).map((item) => (
                  <tr key={item.id} className={`hover:bg-slate-50/80 transition-all ${item.paidPeriod > 0 ? 'bg-emerald-50/10' : ''}`}>
                    <td className="px-3 md:px-4 py-4">
                      <p className="text-[10px] md:text-[11px] font-black text-slate-800 uppercase tracking-tighter truncate max-w-[150px]">{item.client?.name}</p>
                      <p className="text-[7px] font-black text-blue-500 uppercase tracking-widest mt-0.5 truncate">{item.client?.address}</p>
                    </td>
                    {viewMode === 'hidden' ? (
                      <>
                        <td className="px-3 md:px-4 py-4 text-center font-mono text-[9px] text-slate-500 truncate">
                          {item.client?.createdAt ? new Date(item.client.createdAt).toLocaleDateString('es-CO') : '-'}
                        </td>
                        <td className="px-3 md:px-4 py-4 text-center font-black text-[9px] text-slate-600 whitespace-nowrap">
                          {item.client?.phone}
                        </td>
                        <td className="px-3 md:px-4 py-4 text-center font-black font-mono text-[10px] text-red-600">
                          {formatCurrency(item.totalBalance || 0, state.settings)}
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-3 md:px-4 py-4 text-center font-mono text-[9px] md:text-[10px] text-slate-500">{formatCurrency(item.installmentValue, state.settings)}</td>
                        <td className={`px-3 md:px-4 py-4 text-center font-black font-mono text-[10px] md:text-[11px] ${item.paidPeriod > 0 ? 'text-emerald-600' : 'text-slate-300'}`}>
                          {item.paidPeriod > 0 ? formatCurrency(item.paidPeriod, state.settings) : '-'}
                        </td>
                        <td className="px-3 md:px-4 py-4 text-center font-bold text-[9px] md:text-[10px]">
                          {isViewingToday ? (
                            <span className={`font-mono ${item.dailyBalance > 0 ? 'text-red-500' : 'text-emerald-400'}`}>{item.dailyBalance > 0 ? formatCurrency(item.dailyBalance, state.settings) : 'AL DÍA'}</span>
                          ) : (
                            <span className={`text-[7px] md:text-[8px] font-black uppercase px-2 py-1 rounded-md ${item.paidPeriod > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>{item.paidPeriod > 0 ? 'Cobro' : 'No Pago'}</span>
                          )}
                        </td>
                      </>
                    )}
                    <td className="px-3 md:px-4 py-4">
                      <div className="flex items-center justify-center gap-2">
                        {viewMode === 'hidden' ? (
                          <div className="flex gap-2">
                            <button onClick={() => item.client && handleRecoverClient(item.client)} className="px-4 py-3 bg-blue-600 text-white rounded-md font-black text-[9px] uppercase active:scale-95 transition-all shadow-md">RECUPERAR</button>
                            {isAdminOrManager && <button onClick={() => item.client && handleDeleteClient(item.client)} className="px-4 py-3 bg-red-600 text-white rounded-md font-black text-[9px] uppercase active:scale-95 transition-all shadow-md">ELIMINAR</button>}
                          </div>
                        ) : isViewingToday ? (
                          item.paidPeriod === 0 && !item.visitedNoPayment ? (
                            <div className="flex gap-2">
                              <button onClick={() => handleOpenPayment(item.clientId, item)} className="px-4 py-3 bg-emerald-600 text-white rounded-md font-black text-[9px] uppercase active:scale-95 transition-all shadow-md">Abonar</button>
                              {isAdminOrManager && <button onClick={() => item.client && handleDeleteClient(item.client)} className="px-4 py-3 bg-red-600 text-white rounded-md font-black text-[9px] uppercase active:scale-95 transition-all shadow-md">ELIMINAR</button>}
                            </div>
                          ) : (
                            <div className="flex gap-1.5">
                              <span className={`text-[7px] md:text-[8px] font-black uppercase px-2 py-2 rounded-md flex items-center ${item.paidPeriod > 0 ? 'bg-emerald-50 text-emerald-600' : 'bg-red-50 text-red-600'}`}>{item.paidPeriod > 0 ? 'RECIBIDO' : 'MORA'}</span>
                              {isAdminOrManager && (
                                <>
                                  <button onClick={() => handleOpenPayment(item.clientId, item)} className="w-9 h-9 text-blue-500 bg-white border border-blue-100 rounded-md flex items-center justify-center shadow-sm active:scale-90"><i className="fa-solid fa-plus-circle"></i></button>
                                  {item.paidPeriod > 0 && (
                                    <button onClick={() => handleDeleteHistoryPayment(item.id)} className="w-9 h-9 text-red-500 bg-white border border-red-100 rounded-md flex items-center justify-center shadow-sm active:scale-90"><i className="fa-solid fa-trash-can"></i></button>
                                  )}
                                  <button
                                    id={`penalty-btn-${item.id}`}
                                    title="Agregar Penalización"
                                    onClick={() => setPenaltyLoanId(item.id)}
                                    className="w-9 h-9 text-orange-500 bg-white border border-orange-200 rounded-md flex items-center justify-center shadow-sm active:scale-90 hover:bg-orange-50 transition-all"
                                  >
                                    <i className="fa-solid fa-triangle-exclamation"></i>
                                  </button>
                                  <button onClick={() => item.client && handleDeleteClient(item.client)} className="px-3 py-2 bg-red-600 text-white rounded-md font-black text-[8px] uppercase active:scale-95 transition-all shadow-md">ELIMINAR</button>
                                </>
                              )}
                            </div>
                          )
                        ) : (
                          isAdminOrManager && item.paidPeriod > 0 && (
                            <button onClick={() => handleDeleteHistoryPayment(item.id)} className="w-9 h-9 rounded-md bg-red-50 text-red-600 flex items-center justify-center border border-red-100 active:scale-90 transition-all shadow-sm">
                              <i className="fa-solid fa-trash-can"></i>
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {totalPages > 1 && (
          <div className="flex justify-center items-center gap-3 py-6">
            <button disabled={currentPage === 1} onClick={() => setCurrentPage(prev => prev - 1)} className="p-3 bg-white border border-slate-200 rounded-md text-slate-400 disabled:opacity-30 active:scale-90 shadow-sm"><i className="fa-solid fa-chevron-left"></i></button>
            <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest px-4">{currentPage} de {totalPages}</span>
            <button disabled={currentPage === totalPages} onClick={() => setCurrentPage(prev => prev + 1)} className="p-3 bg-white border border-slate-200 rounded-md text-slate-400 disabled:opacity-30 active:scale-90 shadow-sm"><i className="fa-solid fa-chevron-right"></i></button>
          </div>
        )}

        {selectedClient && (
          <div className="fixed inset-0 bg-slate-900/98 flex items-center justify-center z-[1200] p-2">
            <div className="bg-white rounded-md shadow-2xl w-full max-sm p-6 text-center animate-scaleIn border border-white/20">
              <div className="w-14 h-14 bg-emerald-50 text-emerald-600 rounded-md flex items-center justify-center mx-auto mb-4 text-xl border border-emerald-100">
                <i className="fa-solid fa-hand-holding-dollar"></i>
              </div>
              <h3 className="text-base font-black text-slate-800 mb-4 uppercase tracking-tighter">Registrar Abono</h3>

              <div className={`grid ${state.currentUser?.role === Role.ADMIN ? 'grid-cols-4' : 'grid-cols-3'} gap-1 mb-6 bg-slate-50 p-1 rounded-md border border-slate-200`}>
                <button onClick={() => setMethodInRoute('cash')} className={`py-3 rounded-md text-[8px] font-black uppercase transition-all ${!isVirtualProcessing && !isRenewalProcessing && !isQrProcessing ? 'bg-slate-900 text-white shadow-md' : 'text-slate-400 hover:bg-slate-100'}`}>Efectivo</button>
                <button onClick={() => setMethodInRoute('virtual')} className={`py-3 rounded-md text-[8px] font-black uppercase transition-all ${isVirtualProcessing ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-100'}`}>Transf.</button>
                {state.currentUser?.role === Role.ADMIN && (
                  <button onClick={() => setMethodInRoute('qr')} className={`py-3 rounded-md text-[8px] font-black uppercase transition-all ${isQrProcessing ? 'bg-purple-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-100'}`}>QR</button>
                )}
                <button onClick={() => setMethodInRoute('renewal')} className={`py-3 rounded-md text-[8px] font-black uppercase transition-all ${isRenewalProcessing ? 'bg-amber-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-100'}`}>Renovar</button>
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
                      <p className="text-[8px] text-slate-400 mt-1 uppercase font-bold tracking-widest leading-none">Monto: {formatCurrency(parseAmount(amountInput), state.settings)}</p>
                    </div>
                  ) : (
                    <div className="py-8 flex flex-col items-center justify-center gap-3">
                      <i className="fa-solid fa-circle-notch fa-spin text-4xl text-purple-600"></i>
                      <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Generando QR de Bancard...</p>
                    </div>
                  )}
                  
                  <div className="pt-4 border-t border-slate-100">
                    <button
                      onClick={handleCancelQr}
                      className="w-full py-4 bg-red-50 text-red-600 border border-red-200 rounded-md font-black uppercase text-[10px] tracking-widest active:scale-95 transition-all flex items-center justify-center gap-2"
                    >
                      <i className="fa-solid fa-ban"></i> Cancelar Espera
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {isQrProcessing && !hasQrConfig && (
                    <div className="bg-purple-50 p-4 rounded-md border border-purple-200 text-center mb-4 animate-fadeIn">
                      <i className="fa-solid fa-triangle-exclamation text-purple-600 text-xl mb-2"></i>
                      <p className="text-[10px] font-black text-purple-800 uppercase tracking-widest">Configuración Requerida</p>
                      <p className="text-[8px] text-purple-600 mt-1 uppercase font-bold leading-normal">El Gerente debe configurar las credenciales de Bancard en Opciones para habilitar este cobro.</p>
                    </div>
                  )}

                  {(!isQrProcessing || hasQrConfig) && (
                    <div className="relative mb-6">
                      <span className="absolute left-5 top-1/2 -translate-y-1/2 text-2xl font-black text-slate-300">$</span>
                      <FastInput
                        type="text"
                        inputMode="numeric"
                        autoFocus
                        value={amountInput}
                        onChange={(e) => setAmountInput(e.target.value)}
                        className="w-full pl-12 pr-5 py-8 text-3xl font-black bg-slate-50 rounded-md text-center outline-none border-2 border-transparent focus:border-emerald-500 transition-all text-slate-900 shadow-inner"
                      />
                    </div>
                  )}

                  <div className="space-y-2">
                    {(!isQrProcessing || hasQrConfig) ? (
                      <button
                        onClick={() => {
                          if (!enrichedRoute || !selectedClient) return;
                          const item = enrichedRoute.find(l => l.clientId === selectedClient);
                          if (!item) return;

                          const finalAmount = parseAmount(amountInput);

                          // FIX MEDIA-CL2: Bloquear pagos nulos
                          if (finalAmount <= 0) {
                              alert('El monto a pagar debe ser mayor a cero.');
                              return;
                          }

                          // FIX MEDIA-CL1: Alerta si el monto supera el saldo adeudado
                          const currentBalance = item.totalBalance;
                          if (finalAmount > currentBalance + 0.01) {
                              if (!confirm(`¡ATENCIÓN!\n\nEl monto $${formatCurrency(finalAmount, state.settings)} supera el saldo pendiente del cliente ($${formatCurrency(currentBalance, state.settings)}).\n\n¿Estás seguro de continuar con este monto excedido?`)) {
                                  return;
                              }
                          }

                          const threshold = 500;
                          if (finalAmount > 0 && finalAmount < threshold) {
                            if (!confirm(`¡ATENCIÓN!\n\nHas ingresado un monto inusualmente bajo de ${formatCurrency(finalAmount, state.settings)}.\n\n¿Estás SEGURO de que este monto es correcto y no quisiste poner un número mayor?`)) {
                              return;
                            }
                          }

                          if (isQrProcessing) {
                            handleGenerateQr();
                          } else {
                            spawnMoneyConfirmAnim();
                            handleAction(selectedClient!, item.id, CollectionLogType.PAYMENT, finalAmount, isVirtualProcessing, isRenewalProcessing);
                          }
                        }}
                        className={`w-full font-black py-5 ${isQrProcessing ? 'bg-purple-600 hover:bg-purple-700 shadow-purple-500/20' : 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-500/20'} text-white rounded-md shadow-xl uppercase text-[10px] tracking-widest active:scale-95 transition-all flex items-center justify-center gap-2`}
                      >
                        {isQrProcessing ? (
                          <>
                            <i className="fa-solid fa-qrcode text-sm animate-pulse"></i> Generar QR de Cobro
                          </>
                        ) : (
                          'Confirmar e Imprimir'
                        )}
                      </button>
                    ) : null}
                    <button onClick={resetUI} className="w-full py-3 text-[9px] font-black text-slate-400 uppercase tracking-widest hover:text-red-500 transition-colors">CERRAR</button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {receipt && (
          <div className="fixed inset-0 bg-slate-900/98 flex items-center justify-center z-[1160] p-4 overflow-y-auto">
            <div className="bg-white rounded-md text-center max-w-sm w-full animate-scaleIn shadow-2xl overflow-hidden">
              {/* Header de navegación en el ticket */}
              <div className="flex justify-between items-center px-6 py-4 border-b border-slate-100 italic bg-white sticky top-0">
                <button onClick={() => setReceipt(null)} className="text-slate-400 hover:text-slate-600 transition-all active:scale-90">
                  <i className="fa-solid fa-arrow-left text-lg"></i>
                </button>
                <span className="text-[10px] font-black text-slate-300 uppercase tracking-widest">{((t as any).receipt?.viewTitle) || 'VISTA DE COMPROBANTE'}</span>
                <button onClick={() => setReceipt(null)} className="text-slate-400 hover:text-red-500 transition-all active:scale-90">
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
                  <button onClick={() => setReceipt(null)} className="w-full py-4 bg-slate-900 text-white rounded-md font-black uppercase text-[10px] tracking-widest shadow-2xl active:scale-95 transition-all">{((t as any).receipt?.finish) || 'Finalizar y Salir'}</button>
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
          </div>
        )}

        {/* CONTENEDOR OCULTO PARA CAPTURA DE RECIBO EN IMAGEN */}
        {receipt && (
          <div id="receipt-container-hidden-route" style={{ position: 'fixed', left: '-5000px', top: '0', opacity: '0', pointerEvents: 'none', zIndex: -1, background: '#ffffff', width: '400px', padding: '8px', boxSizing: 'border-box' }}>
            <PrintableReceiptCard receipt={receipt || ''} settings={state.settings} cardRef={receiptCardRef} />
          </div>
        )}
      </div>

      {/* Modal de Penalización — solo Admin/Gerente */}
      {penaltyLoan && isAdminOrManager && (
        <PenaltyModal
          loan={penaltyLoan}
          state={state}
          onClose={() => setPenaltyLoanId(null)}
          onSuccess={handlePenaltySuccess}
        />
      )}
    </PullToRefresh>
  );
};

export default CollectionRoute;


