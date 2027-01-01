import { AppState, User, Role, AppSettings, Client, Loan, CollectionLog, CollectionLogType, LoanStatus, PaymentStatus, PaymentRecord, CommissionBracket, Expense, IsolatedExpense } from '../types';
import { supabase } from '../utils/supabaseClient';
import { Preferences } from '@capacitor/preferences';
import { calculateTotalPaidFromLogs, formatCurrency, generateUUID, getShiftDate } from '../utils/helpers';
import { connectToPrinter, startConnectionKeeper, stopConnectionKeeper } from '../services/bluetoothPrinterService';
import { StorageService } from '../utils/localforageStorage';
import React from 'react';
export const useAppActions = (
  state: AppState,
  setState: React.Dispatch<React.SetStateAction<AppState>>,
  setActiveTab: (tab: string) => void,
  sync: any // From useAppSyncEngine
) => {
  const { pullData, handleRealtimeData, pushUser, pushSettings, handleForceSync, pushClient, pushLoan, deleteRemoteLoan, pushLog, pushPayment, pushBulk, deleteRemoteLog, deleteRemotePayment, deleteRemoteClient, addToQueue, addToQueueBulk, pushRenewal, immediateSave } = sync;

  const handleLogin = async (user: User) => {
    const normalizedRole = (user.role as string).toLowerCase() === 'admin' ? Role.ADMIN : user.role;
    const normalizedUser = { ...user, role: normalizedRole };
    
    // FASE B: Setear el Tenant en el Storage INMEDIATAMENTE
    StorageService.setTenantId(normalizedUser.id);

    // GUARDAR PREFERENCES INMEDIATAMENTE PARA EVITAR QUE INITIAL_SESSION LO KICKEE
    // Esto previene que en modo local (React Strict Mode) se cierre la sesión instantáneamente
    Preferences.set({ key: 'NATIVE_CURRENT_USER', value: JSON.stringify(normalizedUser) }).catch(console.error);

    // FASE E: Cargar la caché local del usuario ANTES de mostrar la pantalla vacía
    const localData = await StorageService.getItem<AppState>('prestamaster_v3');
    
    // Determinar si la caché local tiene datos útiles (para decidir si forzamos Full Sync)
    const hasLocalCache = localData && Array.isArray(localData.clients) && localData.clients.length > 0;

    if (localData) {
        setState(prev => ({
            ...prev,
            currentUser: normalizedUser,
            clients: localData.clients || [],
            loans: localData.loans || [],
            payments: [],
            expenses: localData.expenses || [],
            isolatedExpenses: localData.isolatedExpenses || [],
            collectionLogs: localData.collectionLogs || [],
            simulatedOrders: localData.simulatedOrders || []
        }));
    } else {
        setState(prev => ({ ...prev, currentUser: normalizedUser }));
    }

    setActiveTab(normalizedRole === Role.COLLECTOR ? 'route' : 'dashboard');
    
    // FASE D: Limpiar basuras de forma asíncrona no bloqueante (Conservando a los últimos 5)
    setTimeout(() => {
      try {
        let recentTenants: string[] = [];
        const savedTenants = localStorage.getItem('recent_tenants');
        if (savedTenants) {
          recentTenants = JSON.parse(savedTenants);
        }
        
        // Evitar duplicados y mover al usuario actual al frente
        recentTenants = recentTenants.filter(id => id !== normalizedUser.id);
        recentTenants.unshift(normalizedUser.id);
        
        // Conservar solo los 5 más recientes
        if (recentTenants.length > 5) {
          recentTenants = recentTenants.slice(0, 5);
        }
        
        localStorage.setItem('recent_tenants', JSON.stringify(recentTenants));
        StorageService.cleanupOldTenants(recentTenants);
      } catch (e) {
        console.warn("Error actualizando recent_tenants", e);
        StorageService.cleanupOldTenants([normalizedUser.id]);
      }
    }, 5000);

    setTimeout(() => {
      // SEGURIDAD: Si no hay caché local útil, forzar Full Sync explícitamente ignorando cualquier timestamp
      const shouldFullSync = !hasLocalCache;
      
      pullData(shouldFullSync).then((newData: any) => {
        if (newData) handleRealtimeData(newData);
      });
    }, 500);

    // Intentamos conectar a la impresora y arrancar el keeper después de un breve delay
    // para evitar solapamiento con permisos de GPS
    setTimeout(() => {
      connectToPrinter(undefined).catch(() => { });
      startConnectionKeeper();
    }, 2000);
  };

  const handleLogout = async () => {
    // A04 OWASP: Logout Shield - Bloquear cierre de sesión sin internet o con cobros pendientes
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      alert("🛑 ALERTA DE SEGURIDAD 🛑\n\nNo puedes cerrar sesión sin conexión a internet. Conéctate primero para evitar pérdida de datos o quedar sin acceso.");
      return;
    }
    try {
      const localforage = (await import('localforage')).default;
      const forageRaw = await localforage.getItem<any>('syncQueue');
      const forageQueue = Array.isArray(forageRaw) ? forageRaw : (typeof forageRaw === 'string' ? JSON.parse(forageRaw) : []);
      const lsRaw = localStorage.getItem('syncQueue');
      const lsQueue = lsRaw ? JSON.parse(lsRaw) : [];
      const totalPending = (Array.isArray(forageQueue) ? forageQueue.length : 0) + (Array.isArray(lsQueue) ? lsQueue.length : 0);
      if (totalPending > 0) {
        alert("🛑 ALERTA DE SEGURIDAD 🛑\n\nNo puedes cerrar sesión. Tienes cobros o pedidos sin subir al servidor. Conéctate a internet y espera a que sincronice primero para evitar pérdida de dinero.");
        return; // Aborta el logout
      }
    } catch (e) {
      console.warn("[AppSec] Error validando syncQueue durante logout", e);
    }

    // Detener el keeper de Bluetooth (FIX multi-sesión: limpia estado para el próximo usuario)
    stopConnectionKeeper();

    // A04 OWASP: Logout Limpio (Multi-Tenant Offline Cache)
    if (sync?.cancelPendingSave) {
      sync.cancelPendingSave();
    }
    setState((prev: AppState) => ({ 
      ...prev, 
      currentUser: null, 
      clients: [], 
      loans: [], 
      payments: [], 
      expenses: [], 
      isolatedExpenses: [], 
      collectionLogs: [],
      simulatedOrders: [], // AÑADIDO
      branchSettings: {} // AÑADIDO
    }));
    try { await Preferences.remove({ key: 'NATIVE_CURRENT_USER' }); } catch(e){}
    
    // AÑADIDO POR AUDITORÍA: Destruir caché local y timestamps para forzar Full Sync al reingresar
    try {
      const syncKeyMs = StorageService.getSyncKey('last_sync_timestamp_v10');
      const syncKeyV8 = StorageService.getSyncKey('last_sync_timestamp_v8_2');
      localStorage.removeItem(syncKeyMs);
      localStorage.removeItem(syncKeyV8);
      await StorageService.removeItem('prestamaster_v3');
    } catch(e) {}

    StorageService.setTenantId(''); // Limpiar el tenant local en memoria RAM
    
    if (navigator.onLine) {
      try { await supabase.auth.signOut({ scope: 'local' }); } catch(e){}
    }
  };

  const addUser = async (user: User) => {
    const newUser = { ...user, managedBy: user.managedBy || (state.currentUser?.role === Role.MANAGER || state.currentUser?.role === Role.ADMIN ? state.currentUser.id : undefined) };

    if (newUser.role === Role.MANAGER) {
      const defaultSettings: AppSettings = {
        language: state.settings.language,
        country: state.settings.country,
        numberFormat: state.settings.numberFormat,
        companyName: 'A COMPLETAR',
        companyAlias: 'A COMPLETAR',
        contactPhone: 'A COMPLETAR',
        companyIdentifier: 'A COMPLETAR',
        shareLabel: 'A COMPLETAR',
        shareValue: 'A COMPLETAR',
        receiptPrintMargin: 2
      };

      setState(prev => ({
        ...prev,
        branchSettings: { ...(prev.branchSettings || {}), [newUser.id]: defaultSettings }
      }));
      await pushSettings(newUser.id, defaultSettings);
    }

    await pushUser(newUser);
    setState(prev => ({ ...prev, users: [...prev.users, newUser] }));
    await handleForceSync(false);
  };

  const updateUser = async (updatedUser: User) => {
    const userWithStamp = { ...updatedUser, updated_at: new Date().toISOString() };
    setState(prev => ({ ...prev, users: prev.users.map(u => u.id === userWithStamp.id ? userWithStamp : u), currentUser: state.currentUser?.id === userWithStamp.id ? userWithStamp : state.currentUser }));
    pushUser(userWithStamp);

    if (navigator.onLine) {
      // FIX RACE CONDITION: Bypass Queue para la perilla y forzar a Supabase a actualizar instantáneamente
      supabase.from('profiles').update({ watch_expires_at: updatedUser.watchExpiresAt || null }).eq('id', updatedUser.id).then(() => {}, () => {});
      
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session) {
          const oldUser = state.users.find(u => u.id === updatedUser.id);
          const usernameChanged = !!(oldUser && oldUser.username !== updatedUser.username);
          const passwordChanged = !!(typeof updatedUser.password === 'string' && updatedUser.password.length > 0 && oldUser?.password !== updatedUser.password);

          if (usernameChanged || passwordChanged) {
            const payload: any = { userId: updatedUser.id };
            if (usernameChanged) payload.newUsername = updatedUser.username;
            if (passwordChanged) payload.newPassword = updatedUser.password;

            await supabase.functions.invoke('update-auth-user', { body: payload });
          }
        }
      } catch (authSyncErr) {
        console.error('[updateUser] Auth sync error:', authSyncErr);
      }
    }

    handleForceSync(false);
  };

  const deleteUser = async (userId: string) => {
    const deletedTimestamp = new Date().toISOString();
    const usersToDelete = state.users.filter(u => u.id === userId || u.managedBy === userId);
    usersToDelete.forEach(u => {
      pushUser({ ...u, blocked: true, deletedAt: deletedTimestamp, updated_at: deletedTimestamp } as any);
    });

    setState(prev => ({ ...prev, users: prev.users.filter(u => u.id !== userId && u.managedBy !== userId) }));
    await handleForceSync(false);
  };

  const checkAndPurgeExpiredCollectors = async () => {
    // Solo permitir que administradores ejecuten la purga para evitar colisiones
    if (state.currentUser?.role !== Role.ADMIN) return;
    if (!navigator.onLine) return;

    const TWENTY_DAYS_MS = 20 * 24 * 60 * 60 * 1000;
    const now = new Date().getTime();
    
    // Identificar cobradores que llevan más de 20 días eliminados
    const expiredCollectors = (Array.isArray(state.users) ? state.users : []).filter(u => {
      if (u.deletedAt || (u as any).deleted_at) {
        const deletedTime = new Date(u.deletedAt || (u as any).deleted_at).getTime();
        return (now - deletedTime) > TWENTY_DAYS_MS;
      }
      return false;
    });

    if (expiredCollectors.length === 0) return;

    console.log('[Purge] Encontrados cobradores expirados listos para borrado definitivo:', expiredCollectors.map(u => u.name));

    for (const collector of expiredCollectors) {
      try {
        // 1. Identificar préstamos activos o asociados a este cobrador
        const loansToDelete = (Array.isArray(state.loans) ? state.loans : []).filter(l => 
          (l.collectorId || (l as any).collector_id) === collector.id
        );
        const loanIds = loansToDelete.map(l => l.id);
        const clientIds = new Set(loansToDelete.map(l => l.clientId || (l as any).client_id));

        // Borrar Logs y Pagos vinculados a esos préstamos/clientes
        for (const loanId of loanIds) {
           await supabase.from('collection_logs').delete().eq('loanId', loanId);
           await supabase.from('payments').delete().eq('loanId', loanId);
           await supabase.from('loans').delete().eq('id', loanId);
        }
        
        // Borrar Clientes
        for (const clientId of Array.from(clientIds)) {
           await supabase.from('clients').delete().eq('id', clientId);
        }
        
        // Borrar Perfil del Cobrador (Hard Delete real)
        await supabase.from('profiles').delete().eq('id', collector.id);
        
        console.log(`[Purge] Purga completada para cobrador: ${collector.name}`);
      } catch (e) {
        console.error(`[Purge] Error purgado definitivo de ${collector.name}:`, e);
      }
    }
  };

  const internalGetBranchId = (user: User | null): string => {
    if (!user) return 'none';
    if (user.role === Role.ADMIN || user.role === Role.MANAGER) return user.id;
    return user.managedBy || 'none';
  };

  const updateSettings = async (newSettings: AppSettings, targetBranchId?: string) => {
    const branchId = targetBranchId || internalGetBranchId(state.currentUser);
    const SYSTEM_ADMIN_ID = 'b3716a78-fb4f-4918-8c0b-92004e3d63ec';
    const isMasterAdmin = state.currentUser?.id === SYSTEM_ADMIN_ID;
    
    // Only update the global settings object if we are editing the master admin's own branch
    const shouldUpdateGlobal = isMasterAdmin && branchId === SYSTEM_ADMIN_ID;

    const newState = { 
      ...state, 
      settings: shouldUpdateGlobal ? newSettings : state.settings,
      branchSettings: { ...(state.branchSettings || {}), [branchId]: newSettings } 
    };
    
    setState(newState);
    if (immediateSave) immediateSave(newState);
    pushSettings(branchId, newSettings);
    handleForceSync(false);
  };

  const addClient = async (client: Client, loan?: Loan) => {
    const branchId = internalGetBranchId(state.currentUser);
    const newClient = { ...client, branchId, isActive: true, createdAt: new Date().toISOString(), updated_at: new Date().toISOString() };
    const newState = { ...state, clients: [...state.clients, newClient] };
    setState(newState);
    immediateSave(newState);
    pushClient(newClient);
    if (loan) addLoan(loan);
    handleForceSync(false);
  };

  // Al habilitar un crédito, los pedidos pendientes de ese cliente quedan finiquitados:
  // se borran de Supabase (DELETE_SIMULATED_ORDER) para que no queden "pedidos zombie".
  const getOrderIdsForClient = (clientId: string): string[] =>
    (Array.isArray(state.simulatedOrders) ? state.simulatedOrders : [])
      .filter(o => (o.clientId || (o as any).client_id) === clientId)
      .map(o => o.id);

  const purgeOrdersRemote = (orderIds: string[]) => {
    orderIds.forEach(id => addToQueue('DELETE_SIMULATED_ORDER', { id }));
  };

  const addLoan = async (loan: Loan) => {
    const branchId = internalGetBranchId(state.currentUser);
    const newLoan = { ...loan, branchId, updated_at: new Date().toISOString() };
    const orderIds = getOrderIdsForClient(newLoan.clientId);
    const newState = {
      ...state,
      loans: [newLoan, ...state.loans],
      simulatedOrders: (state.simulatedOrders || []).filter(o => !orderIds.includes(o.id))
    };
    setState(newState);
    immediateSave(newState);
    pushLoan(newLoan);
    purgeOrdersRemote(orderIds);
    handleForceSync(false);
  };

  const updateClient = async (updatedClient: Client) => {
    const clientWithStamp = { ...updatedClient, updated_at: new Date().toISOString() };
    setState(prev => ({ ...prev, clients: prev.clients.map(c => c.id === clientWithStamp.id ? clientWithStamp : c) }));
    pushClient(clientWithStamp);
    handleForceSync(false);
  };

  const deleteClient = async (clientId: string) => {
    const client = state.clients.find(c => c.id === clientId);
    if (!client) return;

    // Trigger remote & local deletion (soft-delete + hard-delete cascade)
    await deleteRemoteClientAction(clientId);
  };

  const updateLoan = async (updatedLoan: Loan) => {
    const loanWithStamp = { ...updatedLoan, updated_at: new Date().toISOString() };
    setState(prev => ({ ...prev, loans: prev.loans.map(l => l.id === loanWithStamp.id ? loanWithStamp : l) }));
    pushLoan(loanWithStamp);
    handleForceSync(false);
  };

  const renewLoan = async (newLoan: Loan, previousLoanIds: string[]) => {
    const branchId = internalGetBranchId(state.currentUser);
    const stampedNewLoan = { 
      ...newLoan, 
      branchId, 
      updated_at: new Date().toISOString() 
    };

    const orderIds = getOrderIdsForClient(stampedNewLoan.clientId);

    // 1. Actualización Local (Optimistic UI)
    setState(prev => ({
      ...prev,
      simulatedOrders: (prev.simulatedOrders || []).filter(o => !orderIds.includes(o.id)),
      loans: [
        stampedNewLoan,
        ...prev.loans.map(l => 
          previousLoanIds.includes(l.id) ? { ...l, status: LoanStatus.PAID, updated_at: new Date().toISOString() } : l
        )
      ]
    }));

    // 2. Sincronización Blindada (Atómica)
    await pushRenewal(stampedNewLoan, previousLoanIds);
    purgeOrdersRemote(orderIds);
    
    // 3. Forzar sincronización
    handleForceSync(false, "RENOVACIÓN BLINDADA PROCESADA");
  };

  const recalculateAllLoansBalances = async () => {
    try {
      const updatedLoans = state.loans.map(loan => {
        const totalPaid = calculateTotalPaidFromLogs(loan, state.collectionLogs);
        const balance = Math.max(0, loan.totalAmount - totalPaid);
        const isPaid = balance <= 0;
        const status = isPaid ? LoanStatus.PAID : loan.status;

        return {
          ...loan,
          totalPaid,
          balance,
          status,
          updatedAt: new Date().toISOString()
        };
      });

      setState(prev => ({ ...prev, loans: updatedLoans }));
      alert('Todos los saldos han sido recalculados y sincronizados correctamente.');
    } catch (error) {
      console.error('Error en recalculación global:', error);
      alert('No se pudo completar la recalculación global.');
    }
  };

  const recalculateLoanStatus = async (loanId: string, providedLogs?: CollectionLog[]) => {
    let finalUpdatedLoan: Loan | null = null;
    
    setState(prev => {
      const loan = prev.loans.find(l => l.id === loanId);
      if (!loan) return prev;

      const useLogs = providedLogs || prev.collectionLogs;
      const totalPaid = calculateTotalPaidFromLogs(loan, useLogs);
      const balance = Math.round(Math.max(0, loan.totalAmount - totalPaid) * 100) / 100;

      const newInstallments = (loan.installments || []).map(i => ({ ...i, paidAmount: 0, status: PaymentStatus.PENDING }));
      let totalToApply = totalPaid;
      for (let i = 0; i < newInstallments.length && totalToApply > 0.01; i++) {
        const inst = newInstallments[i];
        const appliedToInst = Math.round(Math.min(totalToApply, inst.amount) * 100) / 100;
        inst.paidAmount = appliedToInst;
        totalToApply = Math.round((totalToApply - appliedToInst) * 100) / 100;
        inst.status = inst.paidAmount >= inst.amount - 0.01 ? PaymentStatus.PAID : (inst.paidAmount > 0 ? PaymentStatus.PARTIAL : PaymentStatus.PENDING);
      }

      const isPaid = balance <= 0.01;
      let newStatus = loan.status;
      if (isPaid) {
        newStatus = LoanStatus.PAID;
      } else if (loan.status === LoanStatus.PAID) {
        newStatus = LoanStatus.ACTIVE;
      }

      finalUpdatedLoan = {
        ...loan,
        totalPaid,
        balance,
        installments: newInstallments,
        status: newStatus,
        updatedAt: new Date().toISOString()
      };

      return { ...prev, loans: prev.loans.map(l => l.id === loanId ? finalUpdatedLoan! : l) };
    });

    if (finalUpdatedLoan) {
      await pushLoan(finalUpdatedLoan);
    }
    return finalUpdatedLoan;
  };

  const deleteLoan = async (loanId: string) => {
    const loan = state.loans.find(l => l.id === loanId);
    if (!loan) return;

    const client = state.clients.find(c => c.id === loan.clientId);
    const collector = state.users.find(u => u.id === loan.collectorId);
    const deletedByUser = state.users.find(u => u.id === state.currentUser?.id);
    
    const userBranchId = (state.currentUser?.role as any) === Role.COLLECTOR 
      ? (state.currentUser?.managedBy || state.currentUser?.id) 
      : state.currentUser?.id;

    const newAuditLog: CollectionLog = {
      id: crypto.randomUUID(),
      loanId: loan.id,
      clientId: loan.clientId,
      branchId: userBranchId,
      type: CollectionLogType.DELETED_PAYMENT,
      amount: loan.totalAmount,
      date: new Date().toISOString(),
      location: { lat: 0, lng: 0 },
      recordedBy: state.currentUser?.id,
      collectorId: loan.collectorId,
      notes: JSON.stringify({
        tipo: 'CREDITO_ELIMINADO',
        clienteNombre: client ? client.name : 'Desconocido',
        cobradorNombre: collector ? collector.name : 'Desconocido',
        eliminadoPorNombre: deletedByUser?.name || 'Administrador',
        montoTotal: loan.totalAmount,
        capital: loan.principal,
        cuotas: loan.totalInstallments,
        frecuencia: loan.frequency,
        estado: loan.status,
        fechaCredito: loan.createdAt
      })
    };

    setState(prev => ({ 
      ...prev, 
      loans: prev.loans.filter(l => l.id !== loanId),
      collectionLogs: [newAuditLog, ...prev.collectionLogs]
    }));
    // CRITICAL: pushLog primero para evitar race condition con isProcessingRef
    pushLog(newAuditLog);
    deleteRemoteLoan(loanId);
    await handleForceSync(false);
  };

  const addCollectionAttempt = async (log: CollectionLog, skipSync: boolean = false) => {

    const branchId = internalGetBranchId(state.currentUser);
    





    // Sello Permanente: Verificar si el cobrador está bajo vigilancia en este momento exacto
    const isWatched = state.currentUser?.watchExpiresAt === getShiftDate(state.settings.country);

    const newLog: CollectionLog = {
      source: 'APP_MOBILE',
      is_migration: false,
      ...log,
      branchId,
      recordedBy: state.currentUser?.id,
      updated_at: new Date().toISOString(),
      isWatched
    };












    // NO llamar pushLog aqui todavía - se llama abajo después del setState para garantizar
    // que el estado local esté actualizado antes de intentar sincronizar

    const newPaymentsForSync: PaymentRecord[] = [];

    if (newLog.type === CollectionLogType.OPENING) {
      setState(prev => ({ ...prev, collectionLogs: [newLog, ...prev.collectionLogs] }));
      pushLog(newLog); // Solo para OPENING que retorna inmediatamente
      if (!skipSync) handleForceSync(true);
      return;
    }

    if (newLog.type === CollectionLogType.PAYMENT && newLog.amount && newLog.loanId) {
      let totalToApply = Math.round(newLog.amount * 100) / 100;
      const loan = state.loans.find(l => l.id === newLog.loanId);
      
      if (loan) {
        const newInstallments = (loan.installments || []).map(i => ({ ...i }));

        for (let i = 0; i < newInstallments.length && totalToApply > 0.01; i++) {
          const inst = newInstallments[i];
          if (inst.status === PaymentStatus.PAID) continue;

          const remainingInInst = Math.round((inst.amount - (inst.paidAmount || 0)) * 100) / 100;
          const appliedToInst = Math.min(totalToApply, remainingInInst);
          inst.paidAmount = Math.round(((inst.paidAmount || 0) + appliedToInst) * 100) / 100;
          totalToApply = Math.round((totalToApply - appliedToInst) * 100) / 100;
          inst.status = inst.paidAmount >= inst.amount - 0.01 ? PaymentStatus.PAID : PaymentStatus.PARTIAL;

          const pRec: PaymentRecord = {
            id: `pay-${newLog.id}-${inst.number}`,
            loanId: newLog.loanId,
            clientId: newLog.clientId,
            collectorId: state.currentUser?.id,
            branchId: loan.branchId || branchId,
            amount: appliedToInst,
            date: newLog.date,
            installmentNumber: inst.number,
            isVirtual: newLog.isVirtual || false,
            isRenewal: newLog.isRenewal || false,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
          };

          newPaymentsForSync.push(pRec);
        }
      }
    }

    // Actualizar logs en el estado local (sin inflar RAM/IndexedDB con payments sin uso en UI)
    const newState = { ...state, payments: [], collectionLogs: [newLog, ...state.collectionLogs] };
    setState(newState);
    immediateSave(newState);

    if (newPaymentsForSync.length > 0) {
      for (const p of newPaymentsForSync) pushPayment(p);
    }
    pushLog(newLog);

    // Delegar el cálculo numérico total del balance a la rutina blindada
    if (newLog.loanId) {
      setTimeout(() => recalculateLoanStatus(newLog.loanId!), 0);
    }

    if (!skipSync) handleForceSync(true);
  };

  const deleteCollectionLog = async (logId: string) => {
    if (state.currentUser?.role === Role.COLLECTOR) {
      alert("ERROR: No tienes permisos para eliminar registros.");
      return;
    }

    const logToDelete = state.collectionLogs.find(l => l.id === logId);
    if (!logToDelete) return;

    const client = state.clients.find(c => c.id === logToDelete.clientId) ||
                   (logToDelete.loanId ? state.clients.find(c => state.loans.find(l => l.id === logToDelete.loanId)?.clientId === c.id) : undefined);
    const clientName = client ? client.name.toUpperCase() : '';
    const clientText = clientName ? ` DEL CLIENTE ${clientName}` : '';

    if (!confirm(`¿ESTÁ SEGURO DE ELIMINAR EL REGISTRO DE ${logToDelete.type === CollectionLogType.PAYMENT ? 'PAGO' : 'GESTIÓN'}${clientText} POR ${formatCurrency(logToDelete.amount || 0, state.settings)}?`)) {
      return;
    }

    try {
      // --- Guardado de Auditoría Completa para Pagos Eliminados ---
      let newAuditLog: CollectionLog | null = null;
      if (logToDelete.type === CollectionLogType.PAYMENT) {
        const client = state.clients.find(c => c.id === logToDelete.clientId);
        const collector = state.users.find(u => u.id === (logToDelete.collectorId || logToDelete.recordedBy));
        const deletedByUser = state.users.find(u => u.id === state.currentUser?.id);
        const loan = state.loans.find(l => l.id === logToDelete.loanId);

        const userBranchId = (state.currentUser?.role as any) === Role.COLLECTOR 
          ? (state.currentUser?.managedBy || state.currentUser?.id) 
          : state.currentUser?.id;

        newAuditLog = {
          id: generateUUID(),
          loanId: logToDelete.loanId,
          clientId: logToDelete.clientId,
          branchId: userBranchId,
          type: CollectionLogType.DELETED_PAYMENT,
          amount: logToDelete.amount || 0,
          date: new Date().toISOString(),
          location: { lat: 0, lng: 0 },
          recordedBy: state.currentUser?.id,
          collectorId: logToDelete.collectorId || logToDelete.recordedBy,
          notes: JSON.stringify({
            tipo: 'PAGO_ELIMINADO',
            clienteNombre: client ? client.name : 'Desconocido',
            cobradorNombre: collector ? collector.name : 'Desconocido',
            eliminadoPorNombre: deletedByUser?.name || 'Administrador',
            montoPago: logToDelete.amount || 0,
            fechaOriginalPago: logToDelete.date,
            creditoId: logToDelete.loanId,
            capitalCredito: loan ? loan.principal : 0
          })
        };
      }

      let logsForRecalc: CollectionLog[] = [];

      setState(prev => {
        const updatedLogs = prev.collectionLogs.filter(l => l.id !== logId);
        if (newAuditLog) updatedLogs.push(newAuditLog);
        logsForRecalc = updatedLogs;

        const updatedPayments = prev.payments.filter(p => !p.id.startsWith(`pay-${logId}-`));

        return { ...prev, collectionLogs: updatedLogs, payments: updatedPayments };
      });

      if (logToDelete.loanId) {
        // Ejecución asíncrona, no bloquea el setState
        setTimeout(() => recalculateLoanStatus(logToDelete.loanId!, logsForRecalc), 0);
      }

      // CRITICAL: Encolar el audit log PRIMERO, antes de los DELETEs.
      // Si se encola después, el primer processQueue() disparado por deleteRemoteLog()
      // pone isProcessingRef=true y bloquea el pushLog, dejando el PAGO_ELIMINADO atrapado.
      if (newAuditLog) {
        pushLog(newAuditLog);
      }

      deleteRemoteLog(logId);
      const related = state.payments.filter(p => p.id.startsWith(`pay-${logId}-`));
      for (const p of related) deleteRemotePayment(p.id);
      if (navigator.onLine) {
        const nowDel = new Date().toISOString();
        supabase.from('payments').update({ deleted_at: nowDel, updated_at: nowDel }).like('id', `pay-${logId}-%`).then(() => {});
      }

      await handleForceSync(true, "Pago eliminado y sincronizado");

    } catch (err: any) {
      console.error("Critical error deleting log:", err);
      alert("Error al eliminar el registro.");
    }
  };

  const updateCollectionLog = async (logId: string, newAmount: number) => {
    try {
      const logToUpdate = state.collectionLogs.find(l => l.id === logId);
      if (!logToUpdate) return;

      const stamp = new Date().toISOString();

      // 1. OPTIMISTIC UI: Actualizar local inmediatamente (sin importar red)
      const updatedLog = { ...logToUpdate, amount: newAmount, updated_at: stamp };
      const updatedLogs = state.collectionLogs.map(l => l.id === logId ? updatedLog : l);
      setState(prev => ({ ...prev, collectionLogs: updatedLogs }));

      if (logToUpdate.loanId) {
        await recalculateLoanStatus(logToUpdate.loanId, updatedLogs);
      }

      // 2. OFFLINE GUARD: Encolar si no hay red → nunca se pierde el dato
      if (!navigator.onLine) {
        // ADD_LOG hace upsert en Supabase, actualizará el registro existente por ID
        addToQueue('ADD_LOG', updatedLog);
        console.log('[Offline] updateCollectionLog encolado para sync posterior:', logId);
      } else {
        await supabase.from('collection_logs')
          .update({ amount: newAmount, updated_at: stamp })
          .eq('id', logId);
      }

      if (logToUpdate.type === CollectionLogType.PAYMENT) {
        const updatedPayments = state.payments.map(p =>
          p.id.startsWith(`pay-${logId}-`) ? { ...p, amount: newAmount, updated_at: stamp } : p
        );
        setState(prev => ({ ...prev, payments: updatedPayments }));

        if (!navigator.onLine) {
          // Encolar cada PaymentRecord actualizado para sync posterior
          updatedPayments
            .filter(p => p.id.startsWith(`pay-${logId}-`))
            .forEach(p => addToQueue('ADD_PAYMENT', { ...p, amount: newAmount, updated_at: stamp }));
        } else {
          await supabase.from('payments')
            .update({ amount: newAmount, updated_at: stamp })
            .eq('logId', logId);
        }
      }
    } catch (error: any) {
      console.error('Error updating collection log:', error);
      alert('Error al actualizar el cobro');
    }
  };

  const addBulkData = async (clients: Client[], loans: Loan[], logs: CollectionLog[]) => {
    const branchId = internalGetBranchId(state.currentUser);
    const timestamp = new Date().toISOString();

    // Helper para generar IDs únicos robustos
    const generateId = () => {
        if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
        return Math.random().toString(36).substring(2, 12) + Date.now().toString(36);
    };

    const newClients = clients.map(c => ({ ...c, isHidden: false, deletedAt: undefined, branchId: c.branchId || branchId, createdAt: c.createdAt || timestamp, updated_at: timestamp }));
    const newLoans = loans.map(l => ({ ...l, branchId: l.branchId || branchId, updated_at: timestamp }));
    const newLogs = logs.map(l => ({ ...l, branchId: l.branchId || branchId, recordedBy: state.currentUser?.id, updated_at: timestamp }));

    const allNewPayments: PaymentRecord[] = [];
    const updatedLoansWithPayments = newLoans.map(loan => {
      // Evitar aplicar duplicadamente los logs de migración inicial sobre las cuotas (porque excelHelper ya lo hace internamente)
      const loanLogs = newLogs.filter(log => log.loanId === loan.id && log.type === CollectionLogType.PAYMENT && (!log.id.startsWith("LOG-MIG-") && !(log.notes || "").includes("MIGRACIÓN EXCEL")));
      let totalToApply = loanLogs.reduce((sum, log) => sum + (log.amount || 0), 0);
      
      const newInstallments = (loan.installments || []).map(i => ({ ...i }));
      
      if (totalToApply > 0) {
        for (let i = 0; i < newInstallments.length && totalToApply > 0.01; i++) {
          const inst = newInstallments[i];
          if (inst.status === PaymentStatus.PAID) continue;

          const remainingInInst = Math.round((inst.amount - (inst.paidAmount || 0)) * 100) / 100;
          const appliedToInst = Math.min(totalToApply, remainingInInst);
          inst.paidAmount = Math.round(((inst.paidAmount || 0) + appliedToInst) * 100) / 100;
          totalToApply = Math.round((totalToApply - appliedToInst) * 100) / 100;
          inst.status = inst.paidAmount >= inst.amount - 0.01 ? PaymentStatus.PAID : PaymentStatus.PARTIAL;

          allNewPayments.push({
            id: `pay-bulk-${generateId()}`, // FIXED: ID único real
            loanId: loan.id,
            clientId: loan.clientId,
            collectorId: loan.collectorId,
            branchId: loan.branchId || branchId,
            amount: appliedToInst,
            date: loan.createdAt,
            installmentNumber: inst.number,
            isVirtual: false,
            isRenewal: false,
            created_at: timestamp,
            updated_at: timestamp
          });
        }
      }

      const instPaidSum = newInstallments.reduce((sum, inst) => sum + (inst.paidAmount || 0), 0);
      const totalPaidSoFar = totalToApply > 0
        ? instPaidSum
        : (typeof loan.totalPaid === 'number' && !isNaN(loan.totalPaid) ? loan.totalPaid : instPaidSum);
      const currentBalance = totalToApply > 0
        ? Math.round((loan.totalAmount - totalPaidSoFar) * 100) / 100
        : (typeof loan.balance === 'number' && !isNaN(loan.balance) ? loan.balance : Math.round((loan.totalAmount - totalPaidSoFar) * 100) / 100);
      const allPaid = newInstallments.length > 0 && newInstallments.every(inst => inst.status === PaymentStatus.PAID);

      return { 
        ...loan, 
        installments: newInstallments, 
        status: (allPaid && currentBalance <= 0.01) || currentBalance <= 0 ? LoanStatus.PAID : LoanStatus.ACTIVE,
        totalPaid: totalPaidSoFar,
        balance: currentBalance,
        updatedAt: timestamp
      };
    });

    // Cerrar cualquier préstamo viejo activo de los clientes importados que no forme parte de esta planilla
    // para evitar créditos duplicados que alteren el saldo en pantalla.
    const normalizeNameForImport = (s: string) => (s || '').normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const importedClientIds = new Set(newClients.map(c => c.id));
    const importedClientNormNames = new Set(newClients.map(c => normalizeNameForImport(c.name)).filter(Boolean));
    const matchingExistingClientIds = new Set<string>(importedClientIds);
    (Array.isArray(state.clients) ? state.clients : []).forEach(c => {
      if (c && c.id && importedClientNormNames.has(normalizeNameForImport(c.name))) {
        matchingExistingClientIds.add(c.id);
      }
    });

    const importedLoanIds = new Set(updatedLoansWithPayments.map(l => l.id));
    const newLogIds = new Set(newLogs.map(l => l.id));
    const validUuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const supersededLoansToClose = (Array.isArray(state.loans) ? state.loans : [])
      .filter(l =>
        matchingExistingClientIds.has(l.clientId || (l as any).client_id) &&
        !importedLoanIds.has(l.id) &&
        (l.status === LoanStatus.ACTIVE || l.status === LoanStatus.DEFAULT || (l.balance || 0) > 0)
      )
      .map(l => ({
        ...l,
        status: LoanStatus.PAID,
        balance: 0,
        totalPaid: l.totalAmount,
        updatedAt: timestamp,
        updated_at: timestamp
      }));

    // Anular (soft-delete) cualquier pago viejo anterior a la planilla en los créditos importados
    // para que un pago previo a la exportación nunca vuelva a descontarse dos veces en tickets ni reportes.
    const supersededLogsToDelete = (Array.isArray(state.collectionLogs) ? state.collectionLogs : [])
      .filter(l =>
        importedLoanIds.has(l.loanId || (l as any).loan_id) &&
        !newLogIds.has(l.id) &&
        l.type === CollectionLogType.PAYMENT &&
        !(l.deletedAt || (l as any).deleted_at)
      )
      .map(l => ({
        ...l,
        deletedAt: timestamp,
        deleted_at: timestamp,
        updated_at: timestamp
      }));

    // 1. Actualizar estado UI de un golpe de manera segura (Merge para no duplicar si los IDs ya existen)
    setState(prev => {
        const mergedClients = [...prev.clients];
        newClients.forEach(nc => {
            const idx = mergedClients.findIndex(c => c.id === nc.id);
            if (idx >= 0) mergedClients[idx] = { ...mergedClients[idx], ...nc, isHidden: false, deletedAt: undefined };
            else mergedClients.push(nc);
        });

        const mergedLoans = prev.loans.map(l => {
            if (matchingExistingClientIds.has(l.clientId || (l as any).client_id) && !importedLoanIds.has(l.id)) {
                return { ...l, status: LoanStatus.PAID, balance: 0, totalPaid: l.totalAmount, updatedAt: timestamp, updated_at: timestamp };
            }
            return l;
        });
        updatedLoansWithPayments.forEach(nl => {
            const idx = mergedLoans.findIndex(l => l.id === nl.id);
            if (idx >= 0) mergedLoans[idx] = nl;
            else mergedLoans.push(nl);
        });

        const mergedLogs = prev.collectionLogs.map(l => {
            if (importedLoanIds.has(l.loanId || (l as any).loan_id) && !newLogIds.has(l.id) && l.type === CollectionLogType.PAYMENT && !(l.deletedAt || (l as any).deleted_at)) {
                return { ...l, deletedAt: timestamp, deleted_at: timestamp, updated_at: timestamp };
            }
            return l;
        });
        newLogs.forEach(nl => {
            const idx = mergedLogs.findIndex(l => l.id === nl.id);
            if (idx >= 0) mergedLogs[idx] = nl;
            else mergedLogs.push(nl);
        });

        return {
            ...prev,
            clients: mergedClients,
            loans: mergedLoans,
            payments: [],
            collectionLogs: mergedLogs
        };
    });

    // 2. Persistir en cola de sincronización (BULK para evitar O(N^2))
    const validSupersededLoans = supersededLoansToClose.filter(l => validUuidRegex.test(l.id));
    const validSupersededLogs = supersededLogsToDelete.filter(l => validUuidRegex.test(l.id));
    pushBulk(newClients, [...updatedLoansWithPayments, ...validSupersededLoans], allNewPayments, [...newLogs, ...validSupersededLogs]);

    // 2.5. PARCHE ANTI-CONFLICTO EN NUBE: Anular directamente en Supabase cualquier cobro viejo
    // previo a la planilla de los créditos importados y cerrar préstamos viejos (incluso L- legacy).
    if (navigator.onLine) {
      const allImportedLoanIdsList = Array.from(importedLoanIds);
      const supersededIdsList = supersededLoansToClose.map(l => l.id).filter(Boolean);
      (async () => {
        try {
          for (let i = 0; i < supersededIdsList.length; i += 100) {
            const chunk = supersededIdsList.slice(i, i + 100);
            await supabase
              .from('loans')
              .update({ status: 'Pagado', balance: 0, updated_at: timestamp })
              .in('id', chunk);
          }
          for (let i = 0; i < allImportedLoanIdsList.length; i += 100) {
            const chunk = allImportedLoanIdsList.slice(i, i + 100);
            const { data: remoteOldLogs } = await supabase
              .from('collection_logs')
              .select('id')
              .in('loan_id', chunk)
              .eq('type', 'PAGO')
              .is('deleted_at', null);
            const idsToPurge = (remoteOldLogs || [])
              .map((r: any) => r.id)
              .filter((id: string) => !newLogIds.has(id));
            if (idsToPurge.length > 0) {
              await supabase
                .from('collection_logs')
                .update({ deleted_at: timestamp, updated_at: timestamp })
                .in('id', idsToPurge);
            }
          }
        } catch (err) {
          console.warn('[Import Patch] No se pudieron limpiar logs remotos antiguos:', err);
        }
      })();
    }

    // 3. Disparar sincronización forzada después de un breve delay
    setTimeout(() => {
        handleForceSync(false, "Importación masiva enviada a la nube");
    }, 500);

    return {
        clientsCount: newClients.length,
        loansCount: updatedLoansWithPayments.length,
        logsCount: newLogs.length,
        paymentsCount: allNewPayments.length
    };
  };

  const updateCollectionLogNotes = (logId: string, notes: string) => {
    setState(prev => ({
      ...prev,
      collectionLogs: prev.collectionLogs.map(l => l.id === logId ? { ...l, notes } : l)
    }));
  };

  const addExpense = (expense: Expense) => {
    const branchId = expense.branchId || internalGetBranchId(state.currentUser);
    const newExpense = { ...expense, branchId, addedBy: state.currentUser?.id };
    const newState = { ...state, expenses: [newExpense, ...state.expenses] };
    setState(newState);
    immediateSave(newState);
    addToQueue('ADD_EXPENSE', newExpense);
    handleForceSync(true);
  };

  const removeExpense = async (id: string) => {
    setState(prev => ({ ...prev, expenses: prev.expenses.filter(x => x.id !== id) }));
    const branchId = internalGetBranchId(state.currentUser);
    addToQueue('DELETE_EXPENSE', { id, branchId, deletedAt: new Date().toISOString() });
    
    if (navigator.onLine) {
      try {
        await supabase.from('expenses').delete().eq('id', id);
      } catch (e) { console.error('Error deleting expense remotely', e); }
    }
    await handleForceSync(false);
  };

  const updateExpense = async (updatedExpense: Expense) => {
    setState(prev => ({
      ...prev,
      expenses: prev.expenses.map(e => e.id === updatedExpense.id ? updatedExpense : e)
    }));
    if (navigator.onLine) {
      try {
        await supabase.from('expenses').update({ amount: updatedExpense.amount, description: updatedExpense.description, category: updatedExpense.category }).eq('id', updatedExpense.id);
      } catch (e) { console.error('Error updating expense remotely', e); }
    }
    await handleForceSync(false);
  };

  const addIsolatedExpenseAction = (expense: IsolatedExpense) => {
    const branchId = internalGetBranchId(state.currentUser);
    const newExpense = { ...expense, branchId, updated_at: new Date().toISOString() };
    
    setState(prev => {
      const newState = { ...prev, isolatedExpenses: [newExpense, ...(prev.isolatedExpenses || [])] };
      immediateSave(newState);
      return newState;
    });
    
    addToQueue('ADD_ISOLATED_EXPENSE', newExpense);
    handleForceSync(true);
  };

  const removeIsolatedExpenseAction = async (id: string) => {
    setState(prev => ({ ...prev, isolatedExpenses: (prev.isolatedExpenses || []).filter(x => x.id !== id) }));
    addToQueue('DELETE_ISOLATED_EXPENSE', { id });
    handleForceSync(true);
  };

  const updateInitialCapital = async (amount: number) => {
    setState(prev => ({ ...prev, initialCapital: amount }));
    await handleForceSync(false);
  };

  const updateCommissionBrackets = async (brackets: CommissionBracket[]) => {
    setState(prev => ({ ...prev, commissionBrackets: brackets }));
    await handleForceSync(false);
  };

  const handleSyncUser = (user: User) => {
    setState(prev => {
      if (prev.users.find(u => u.id === user.id)) return prev;
      return { ...prev, users: [user, ...prev.users] };
    });
  };

  const deleteRemoteClientAction = async (clientId: string) => {
    const client = state.clients.find(c => c.id === clientId);
    if (client) {
      const clientLoans = state.loans.filter(l => l.clientId === clientId);
      const totalCapital = clientLoans.reduce((sum, l) => sum + l.principal, 0);
      const deletedByUser = state.users.find(u => u.id === state.currentUser?.id);

      const userBranchId = (state.currentUser?.role as any) === Role.COLLECTOR 
        ? (state.currentUser?.managedBy || state.currentUser?.id) 
        : state.currentUser?.id;

      const newAuditLog: CollectionLog = {
        id: generateUUID(),
        loanId: (clientLoans.length > 0 ? clientLoans[0].id : clientId) as any,
        clientId: clientId as any,
        branchId: userBranchId,
        type: CollectionLogType.DELETED_PAYMENT,
        amount: totalCapital,
        date: new Date().toISOString(),
        location: { lat: 0, lng: 0 },
        recordedBy: state.currentUser?.id,
        collectorId: state.currentUser?.id,
        notes: JSON.stringify({
          tipo: 'CLIENTE_ELIMINADO',
          clienteNombre: client.name,
          clienteTelefono: client.phone || '',
          clienteDireccion: client.address || '',
          eliminadoPorNombre: deletedByUser?.name || 'Administrador',
          capitalTotal: totalCapital,
          creditosEliminados: clientLoans.length
        })
      };
      
      pushLog(newAuditLog);
      
      // Cleanup associated data
      const clientLogs = state.collectionLogs.filter(l => l.clientId === clientId);
      clientLogs.forEach(log => deleteRemoteLog(log.id));
      clientLoans.forEach(loan => deleteRemoteLoan(loan.id));

      if (navigator.onLine) {
        const nowDel = new Date().toISOString();
        supabase.from('collection_logs').update({ deleted_at: nowDel, updated_at: nowDel }).eq('client_id', clientId).then(() => {});
        supabase.from('loans').update({ status: 'Pagado', balance: 0, deleted_at: nowDel, updated_at: nowDel }).eq('client_id', clientId).then(() => {});
        supabase.from('clients').update({ deleted_at: nowDel, is_active: false, is_hidden: true, updated_at: nowDel }).eq('id', clientId).then(() => {});
      }

      setState(prev => ({
        ...prev,
        collectionLogs: [...prev.collectionLogs.filter(l => l.clientId !== clientId), newAuditLog]
      }));
    }

    setState(prev => ({
      ...prev,
      clients: prev.clients.filter(c => c.id !== clientId),
      loans: prev.loans.filter(l => l.clientId !== clientId),
    }));
    await deleteRemoteClient(clientId);
    await handleForceSync(false);
  };

  const undoLastBulkImport = async () => {
    // Buscar todas las importaciones hechas en los últimos 30 minutos
    const thirtyMinsAgo = new Date(Date.now() - 30 * 60000).toISOString();
    const importedLogs = state.collectionLogs.filter(l => 
      l.id.startsWith('LOG-MIG-') && 
      ((l as any).created_at || l.date) >= thirtyMinsAgo
    );
    
    if (importedLogs.length === 0) return 0;
    
    const clientIdsToUndo = new Set(importedLogs.map(l => l.clientId));
    
    // Solo borrar si el cliente fue CREADO recientemente (no solo actualizado)
    // Para simplificar y ser seguros, borramos los clientes y forzamos un resync
    // pero idealmente deberíamos usar deleteRemoteClientAction.
    
    let deletedCount = 0;
    for (const cid of clientIdsToUndo) {
      const client = state.clients.find(c => c.id === cid);
      // Solo deshacemos si el cliente en sí fue creado en los últimos 30 mins
      if (client && client.createdAt && client.createdAt >= thirtyMinsAgo) {
        await deleteRemoteClientAction(cid);
        deletedCount++;
      }
    }
    
    return deletedCount;
  };

  return {
    handleLogin, handleLogout, addUser, updateUser, deleteUser, updateSettings,
    addClient, addLoan, updateClient, deleteClient, updateLoan, recalculateAllLoansBalances,
    recalculateLoanStatus, deleteLoan, addCollectionAttempt, deleteCollectionLog,
    updateCollectionLog, addBulkData, updateCollectionLogNotes, addExpense, removeExpense,
    updateExpense, addIsolatedExpenseAction, removeIsolatedExpenseAction, updateInitialCapital, updateCommissionBrackets, handleSyncUser,
    deleteRemoteClientAction, renewLoan, checkAndPurgeExpiredCollectors, undoLastBulkImport
  };
};






