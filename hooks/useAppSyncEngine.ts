import React, { useEffect, useMemo, useRef, useCallback } from 'react';
import { AppState, User, Role, CollectionLog, CollectionLogType, Loan, PaymentRecord, LoanStatus, PaymentStatus, SimulatedOrder } from '../types';
import { useSync } from './useSync';
import { supabase } from '../utils/supabaseClient';
import { StorageService } from '../utils/localforageStorage';
import localforage from 'localforage';

const getQueueFromForage = async (key: string) => {
    try {
        const data = await localforage.getItem(key);
        if (typeof data === 'string') return JSON.parse(data || '[]');
        if (Array.isArray(data)) return data;
        return [];
    } catch (e) {
        return [];
    }
};

import { Preferences } from '@capacitor/preferences';
import { isPrintingNow, connectToPrinter } from '../services/bluetoothPrinterService';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';

// FIX SYNC NAVEGADOR NORMAL: En la versión web (PC) el caché de IndexedDB sobrevive a Ctrl+Shift+R,
// y el sync incremental podía dejar pagos fuera. En web, el arranque y el deep-sync usan Full Sync
// autoritativo (igual que el modo incógnito, que arranca sin caché).
const IS_WEB = !Capacitor.isNativePlatform();

export const useAppSyncEngine = (
  state: AppState,
  setState: React.Dispatch<React.SetStateAction<AppState>>,
  resolvedSettings: any,
  isInitializing: boolean
) => {
  const saveTimeoutRef = useRef<any>(null);
  const skipNextDebouncedSaveRef = useRef(false);
  const lastImmediateSaveAtRef = useRef(0);

  // Función para guardar el estado inmediatamente en IndexedDB (Crítico para robustez offline)
  const immediateSave = useCallback(async (stateToSave: AppState) => {
    try {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      skipNextDebouncedSaveRef.current = true;
      lastImmediateSaveAtRef.current = Date.now();
      await StorageService.setItem('prestamaster_v3', stateToSave);
      if (stateToSave.currentUser) {
        await Preferences.set({ key: 'NATIVE_CURRENT_USER', value: JSON.stringify(stateToSave.currentUser) });
      }
    } catch (e) {
      console.error("🚨 [Critical] Error en guardado inmediato:", e);
    }
  }, []);

  const mergeData = <T extends { id: string, updated_at?: string }>(
    local: T[],
    remote: T[],
    pendingAddIds: Set<string> = new Set(),
    pendingDeleteIds: Set<string> = new Set(),
    isFullSync: boolean = false,
    isAppendOnly: boolean = false
  ): T[] => {
    if (!Array.isArray(local)) local = [];
    if (!Array.isArray(remote)) remote = [];
    if (isFullSync) {
      const localMap = new Map((Array.isArray(local) ? local : []).map(l => [l.id, l]));
      const allRemoteIds = new Set((Array.isArray(remote) ? remote : []).filter(r => r && r.id).map(r => r.id));
      const result = (Array.isArray(remote) ? remote : []).filter(r => !pendingDeleteIds.has(r.id) && !(r as any).deletedAt && !(r as any).deleted_at)
        .map(r => {
          const l = localMap.get(r.id);
          if (l) {
            const cleanR = Object.fromEntries(Object.entries(r as any).filter(([_, v]) => v !== undefined)) as Partial<T>;
            return { ...l, ...cleanR } as T;
          }
          return r;
        });

      const remoteIds = new Set(result.map(r => r.id));
      local.forEach(l => {
        if (!l || !l.id) return;
        if ((l as any).deletedAt || (l as any).deleted_at || allRemoteIds.has(l.id)) return;
        const isRecent = l.updated_at && (Date.now() - new Date(l.updated_at).getTime() < 86400000);
        // En web el servidor es la fuente de verdad: solo se conservan locales pendientes de subir.
        if ((pendingAddIds.has(l.id) || (isRecent && !IS_WEB)) && !remoteIds.has(l.id)) {
          result.push(l);
          remoteIds.add(l.id);
        }
      });
      return result;
    }

    const remoteMap = new Map((Array.isArray(remote) ? remote : []).map(i => [i.id, i]));
    const remoteDeletedIds = new Set(
      (Array.isArray(remote) ? remote : [])
        .filter(r => r && r.id && ((r as any).deletedAt || (r as any).deleted_at))
        .map(r => r.id)
    );
    const resultArr = (Array.isArray(remote) ? remote : []).filter(r => !pendingDeleteIds.has(r.id) && !(r as any).deletedAt && !(r as any).deleted_at);
    const resultMap = new Map(resultArr.map(i => [i.id, i]));

    local.forEach(l => {
      if (!l || !l.id || pendingDeleteIds.has(l.id) || remoteDeletedIds.has(l.id) || (l as any).deletedAt || (l as any).deleted_at) return;
      const r = remoteMap.get(l.id);
      const isRecent = l.updated_at && (Date.now() - new Date(l.updated_at).getTime() < 86400000);

      if (!r) {
        if ((pendingAddIds.has(l.id) || isRecent) && !resultMap.has(l.id)) {
          resultMap.set(l.id, l);
        }
      } else if (!(r as any).deletedAt && !(r as any).deleted_at) {
        const remoteInstallments = Array.isArray((r as any).installments) ? (r as any).installments : [];
        const localInstallments = Array.isArray((l as any).installments) ? (l as any).installments : [];
        const remotePaidCount = remoteInstallments.filter((i: any) => i.status === 'Pagado').length;
        const localPaidCount = localInstallments.filter((i: any) => i.status === 'Pagado').length;
        const remoteIsMoreComplete = remoteInstallments.length > localInstallments.length || remotePaidCount > localPaidCount;

        if (!isAppendOnly && !remoteIsMoreComplete && (l.updated_at && r.updated_at && new Date(l.updated_at).getTime() > new Date(r.updated_at).getTime())) {
          resultMap.set(l.id, l);
        } else if (r) {
          const cleanR = Object.fromEntries(Object.entries(r as any).filter(([_, v]) => v !== undefined)) as Partial<T>;
          resultMap.set(r.id, { ...l, ...cleanR } as T);
        }
      }
    });

    if (!isFullSync) {
      local.forEach(l => {
        if (l && l.id && !pendingDeleteIds.has(l.id) && !remoteDeletedIds.has(l.id) && !(l as any).deletedAt && !(l as any).deleted_at && !remoteMap.has(l.id) && !resultMap.has(l.id)) {
          resultMap.set(l.id, l);
        }
      });
    }
    return Array.from(resultMap.values());
  };

  const handleRealtimeData = useCallback(async (newData: Partial<AppState>, isFullSync?: boolean) => {
    const yieldThread = () => new Promise(r => setTimeout(r, 0));
    
    const baseState = await new Promise<AppState>(resolve => {
        setState(prev => { resolve(prev); return prev; });
    });
    
    (async (prev) => {
      
      const queue = await getQueueFromForage('syncQueue');
      const pendingDeleteIds = new Set<string>();
      const pendingAddIds = new Set<string>();

      if (Array.isArray(queue)) {
        queue.forEach((item: any) => {
          if (item?.data?.id) {
            if (item.operation.startsWith('DELETE_')) pendingDeleteIds.add(item.data.id);
            else if (item.operation.startsWith('ADD_')) pendingAddIds.add(item.data.id);
          }
        });
      }

      const updatedState = { ...prev };

      if (newData.deletedItems && newData.deletedItems.length > 0) {
        const delIds = new Set(newData.deletedItems.map(d => d.recordId));
        if (updatedState.payments) updatedState.payments = updatedState.payments.filter(i => !delIds.has(i.id));
        if (updatedState.collectionLogs) updatedState.collectionLogs = updatedState.collectionLogs.filter(i => !delIds.has(i.id));
        if (updatedState.loans) updatedState.loans = updatedState.loans.filter(i => !delIds.has(i.id));
        if (updatedState.clients) updatedState.clients = updatedState.clients.filter(i => !delIds.has(i.id));
        if (updatedState.expenses) updatedState.expenses = updatedState.expenses.filter(i => !delIds.has(i.id));
        if (updatedState.isolatedExpenses) updatedState.isolatedExpenses = updatedState.isolatedExpenses.filter(i => !delIds.has(i.id));
        if (updatedState.simulatedOrders) updatedState.simulatedOrders = updatedState.simulatedOrders.filter(i => !delIds.has(i.id));
      }

      const mappedData = { ...newData };
      const rawUsersList = Array.isArray(newData.users) ? newData.users : [];
      if (mappedData.users) {
        mappedData.users = mappedData.users.filter((u: any) => !u.deletedAt);
      }

      await yieldThread();
      updatedState.payments = [];
      await yieldThread();
      if (mappedData.collectionLogs) updatedState.collectionLogs = mergeData(updatedState.collectionLogs, mappedData.collectionLogs, pendingAddIds, pendingDeleteIds, !!isFullSync, true);
      await yieldThread();
      if (mappedData.loans) updatedState.loans = mergeData(updatedState.loans, mappedData.loans, pendingAddIds, pendingDeleteIds, !!isFullSync);
      await yieldThread();
      if (mappedData.clients) updatedState.clients = mergeData(updatedState.clients, mappedData.clients, pendingAddIds, pendingDeleteIds, !!isFullSync);
      if (mappedData.expenses) updatedState.expenses = mergeData(updatedState.expenses, mappedData.expenses, pendingAddIds, pendingDeleteIds, !!isFullSync);
      if (mappedData.isolatedExpenses) updatedState.isolatedExpenses = mergeData(updatedState.isolatedExpenses || [], mappedData.isolatedExpenses, pendingAddIds, pendingDeleteIds, !!isFullSync);
      if (mappedData.simulatedOrders) updatedState.simulatedOrders = mergeData(updatedState.simulatedOrders || [], mappedData.simulatedOrders, pendingAddIds, pendingDeleteIds, !!isFullSync);
      let forceLogoutReason: string | null = null;
      if (mappedData.users) {
        updatedState.users = mergeData(updatedState.users, mappedData.users, pendingAddIds, pendingDeleteIds, !!isFullSync);
        if (prev.currentUser && rawUsersList.length > 0) {
          const hasPendingSelfUpdate = Array.isArray(queue) && queue.some(
            (item: any) => item.operation === 'UPDATE_USER' && item.data?.id === prev.currentUser!.id
          );
          const rawCurrentUser = rawUsersList.find((u: any) => u.id === prev.currentUser!.id) as any;
          const isDeleted = !!(rawCurrentUser && (rawCurrentUser.deletedAt || rawCurrentUser.deleted_at));
          const refreshedCurrentUser = mappedData.users.find((u: any) => u.id === prev.currentUser!.id);

          // Solo cerrar sesión si no hay cobros/cambios pendientes por subir ni una edición propia en cola
          if (queue.length === 0 && !hasPendingSelfUpdate) {
            if (isDeleted) {
              forceLogoutReason = 'Tu cuenta ha sido eliminada. Vuelve a contactar al administrador.';
            } else if (refreshedCurrentUser) {
              const prevUsername = (prev.currentUser.username || '').trim().toLowerCase();
              const nextUsername = (refreshedCurrentUser.username || '').trim().toLowerCase();
              const usernameChanged = !!(prevUsername && nextUsername && prevUsername !== nextUsername);

              const prevPassword = prev.currentUser.password;
              const nextPassword = refreshedCurrentUser.password;
              const passwordChanged = !!(
                typeof prevPassword === 'string' && prevPassword.length > 0 &&
                typeof nextPassword === 'string' && nextPassword.length > 0 &&
                prevPassword !== nextPassword
              );

              const prevCredVer = prev.currentUser.credentialsVersion ?? (prev.currentUser as any).credentials_version;
              const nextCredVer = refreshedCurrentUser.credentialsVersion ?? (refreshedCurrentUser as any).credentials_version;
              const credentialsVersionChanged = !!(
                typeof prevCredVer === 'number' &&
                typeof nextCredVer === 'number' &&
                nextCredVer !== prevCredVer
              );

              if (refreshedCurrentUser.blocked === true) {
                forceLogoutReason = 'Tu cuenta ha sido bloqueada por el administrador.';
              } else if (usernameChanged || passwordChanged || credentialsVersionChanged) {
                forceLogoutReason = 'Tu usuario o contraseña fueron modificados. Vuelve a iniciar sesión.';
              }
            }
          }

          if (forceLogoutReason) {
            updatedState.currentUser = null;
          } else if (refreshedCurrentUser) {
            const mappedUser = {
              ...prev.currentUser,
              ...refreshedCurrentUser,
              requiresLocation: refreshedCurrentUser.requiresLocation ?? (refreshedCurrentUser as any).requires_location ?? prev.currentUser.requiresLocation,
              payConfig: refreshedCurrentUser.payConfig ?? (refreshedCurrentUser as any).pay_config ?? prev.currentUser.payConfig,
              hideReports: !!(refreshedCurrentUser.hideReports ?? refreshedCurrentUser.payConfig?.hideReports ?? (refreshedCurrentUser as any).pay_config?.hideReports),
              hideQuickAddClient: !!(refreshedCurrentUser.hideQuickAddClient ?? refreshedCurrentUser.payConfig?.hideQuickAddClient ?? (refreshedCurrentUser as any).pay_config?.hideQuickAddClient),
              blocked: refreshedCurrentUser.blocked ?? prev.currentUser.blocked,
              expiryDate: refreshedCurrentUser.expiryDate ?? (refreshedCurrentUser as any).expiry_date ?? prev.currentUser.expiryDate,
              name: refreshedCurrentUser.name ?? prev.currentUser.name,
              username: refreshedCurrentUser.username ?? prev.currentUser.username,
              credentialsVersion: refreshedCurrentUser.credentialsVersion ?? (refreshedCurrentUser as any).credentials_version ?? prev.currentUser.credentialsVersion,
            };
            updatedState.currentUser = mappedUser;
          }
        }
      }

      if (newData.branchSettings) {
        const pendingSettingsBranches = new Set<string>();
        if (Array.isArray(queue)) {
          queue.forEach((item: any) => {
            if (item.operation === 'UPDATE_SETTINGS' && item.data && item.data.branchId) {
              pendingSettingsBranches.add(item.data.branchId);
            }
          });
        }
        
        const mergedSettings = { ...prev.branchSettings };
        for (const [bId, bSet] of Object.entries(newData.branchSettings)) {
          if (!pendingSettingsBranches.has(bId)) {
            mergedSettings[bId] = bSet as any;
          }
        }
        updatedState.branchSettings = mergedSettings;
      }

      // Persistencia inmediata del nuevo estado sincronizado
            setState(currentPrev => {
         return { ...currentPrev, ...updatedState };
      });
      immediateSave(updatedState);

      if (forceLogoutReason) {
        try {
          await supabase.auth.signOut({ scope: 'local' });
        } catch (e) {}
        setTimeout(() => {
          alert(forceLogoutReason);
        }, 100);
      }
    })(baseState);
  }, [setState, immediateSave]);

  const sync = useSync(handleRealtimeData);

  const handleDeepReset = () => {
    if (confirm("¿Estás seguro? Esto borrará todos los datos locales y forzará una descarga total.")) {
      StorageService.removeItem('prestamaster_v3').then(() => {
        localStorage.clear();
        window.location.reload();
      });
    }
  };

  const { setSuccessMessage, forceFullSync, processQueue, pullData } = sync;


  
  const handleForceSync = useCallback(async (silent: boolean = false, message: string = "¡Sincronizado!", fullSync: boolean = false, skipPull: boolean = false) => {
    if (!silent) setSuccessMessage(message);
    if (fullSync) {
      await forceFullSync();
    } else {
      await processQueue(true, false, skipPull);
      // Forzar un Pull incremental si es un disparo manual (no silent) para que el usuario "vea" que descargó datos
      if (!silent && !skipPull) {
        await pullData(false);
      }
    }
  }, [setSuccessMessage, forceFullSync, processQueue, pullData]);

  const cancelPendingSave = useCallback(() => {
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (isInitializing) return;
    
    // DEBOUNCE: Agrupar múltiples actualizaciones rápidas en un solo guardado
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    
    // CRITICAL MULTI-TENANT GUARD: Nunca guardar estado local si el usuario es null (ej. logout en proceso)
    if (!state.currentUser) return;

    // Evitar doble escritura inmediata tras un immediateSave reciente
    if (skipNextDebouncedSaveRef.current && Date.now() - lastImmediateSaveAtRef.current < 500) {
      skipNextDebouncedSaveRef.current = false;
      return;
    }

    saveTimeoutRef.current = setTimeout(() => {
      try {
        if (state.currentUser) {
          StorageService.setItem('prestamaster_v3', state);
          Preferences.set({ key: 'NATIVE_CURRENT_USER', value: JSON.stringify(state.currentUser) });
        }
      } catch (e) {
        console.error("IDB Save Error:", e);
      }
    }, 2500); // 2.5 segundos de gracia

    return () => {
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    };
  }, [state, isInitializing]);

  useEffect(() => {
    if (isInitializing) return;
    const recover = async () => {
      if (state.currentUser) return;
      const { value } = await Preferences.get({ key: 'NATIVE_CURRENT_USER' });
      if (value) {
        try {
          const user = JSON.parse(value);
          // FIX A02: Los cobradores usan auth NATIVA (profiles), no Supabase Auth.
          // getSession() SIEMPRE devuelve null para ellos → antes los expulsaba borrando su sesión.
          // Solución: si es cobrador, restaurar directamente sin verificar Supabase Auth.
          if (user && user.role === 'COLLECTOR') {
            setState((prev: AppState) => ({ ...prev, currentUser: user }));
            setTimeout(() => handleForceSync(true), 1000);
            return;
          }
          // Admin/Manager: sí verificar sesión de Supabase Auth antes de restaurar
          if (navigator.onLine) {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session) {
              console.log("No valid Supabase session on recover (Admin/Manager). Forcing logout.");
              await Preferences.remove({ key: 'NATIVE_CURRENT_USER' });
              setState((prev: AppState) => ({ ...prev, currentUser: null }));
              return;
            }
          }
          setState((prev: AppState) => ({ ...prev, currentUser: user }));
          setTimeout(() => handleForceSync(true), 1000);
        } catch (e) { }
      }
    };
    recover();

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event: any, session: any) => {
      // FIX: Los cobradores usan login propio (username/password en profiles), NO Supabase Auth.
      // Cuando abren la app, Supabase dispara INITIAL_SESSION con session=null,
      // lo cual causaba un logout forzado incorrecto que cerraba la app.
      // Solución: verificar si hay un usuario nativo guardado antes de forzar el cierre de sesión.
      if (event === 'SIGNED_OUT') {
        Preferences.remove({ key: 'NATIVE_CURRENT_USER' }).catch(console.error);
        setState((prev: AppState) => ({ ...prev, currentUser: null }));
      } else if (event === 'INITIAL_SESSION' && !session && !state.currentUser && navigator.onLine) {
        // Antes de forzar logout, verificar si hay un cobrador logueado nativamente
        try {
          const { value: nativeUser } = await Preferences.get({ key: 'NATIVE_CURRENT_USER' });
          if (!nativeUser) {
            // Solo forzar logout si realmente no hay sesión nativa guardada
            Preferences.remove({ key: 'NATIVE_CURRENT_USER' }).catch(console.error);
            setState((prev: AppState) => ({ ...prev, currentUser: null }));
          }
          // Si hay nativeUser, es un cobrador válido → no hacer nada, dejar que recover() lo restaure
        } catch (e) {
          // Error leyendo Preferences: no forzar logout para evitar cierres inesperados
        }
      }
    });

    const triggerEmergencySync = async () => {
      const lastSyncKey = localStorage.getItem('last_emergency_sync_key');
      const syncKey = 'emergency_sync_v6913_CARTERA_UNIFICADA_V3';
      
      if (lastSyncKey !== syncKey && state.currentUser) {
        console.log("🚨 [EMERGENCY] Triggering specialized sync:", syncKey);
        sync.setSuccessMessage("¡Actualizando Cartera Completa!");
        
        const keysToRemove = [
          'last_sync_timestamp', 'last_full_sync', 'sync_metadata', 'local_changes_queue',
          'emergency_sync_v638_UPDATE_FINAL', 'emergency_sync_v639_UPDATE_FINAL',
          'emergency_sync_v639_FINAL_COMPLETE', 'last_sync_timestamp_v10',
          'last_sync_timestamp_v6', 'last_sync_timestamp_v7',
          'last_sync_timestamp_v8_2', 'last_sync_timestamp_v630',
          StorageService.getSyncKey('last_sync_timestamp_v10'),
          StorageService.getSyncKey('last_sync_timestamp_v8_2')
        ];
        
        keysToRemove.forEach(k => localStorage.removeItem(k));
        Object.keys(localStorage).forEach(k => {
          if (k.includes('last_sync_timestamp')) localStorage.removeItem(k);
        });
        localStorage.setItem('last_emergency_sync_key', syncKey);

        setTimeout(() => {
          sync.forceFullSync();
        }, 500);
      }
    };
    triggerEmergencySync();

    return () => {
      subscription?.unsubscribe?.();
    };
  }, [state.currentUser?.id, isInitializing, handleForceSync]);

  useEffect(() => {
    if (isInitializing) return;
    // NOTA: El delay es de 5s para evitar colisión con el fullSync que App.tsx
    // dispara a los 3s cuando no hay clientes en caché local.
    // PERF FIX (12/10): Se quitó el Full Sync forzado en cada arranque web (v2.3). Descargaba 1 año
    // completo cada vez que se abría la app y la volvía lentísima. Volvemos al incremental (instantáneo);
    // el vigilante de abajo repara solo si detecta datos faltantes.
    const timer = setTimeout(() => {
      sync.pullData();
    }, 5000);

    return () => {
      clearTimeout(timer);
    };
  }, [isInitializing]);

  // 🧹 LIMPIEZA ÚNICA DE ALCANCE (Admin, 12/10): la caché local del Admin todavía tiene los datos de
  // TODAS las sucursales descargados antes del filtro. Un Full Sync (ya filtrado por branch_id) reemplaza
  // la caché y los descarta. Se hace una sola vez y solo si no hay cola pendiente (no se pierde nada offline).
  // Se usa esto en lugar de subir APP_VERSION porque el cache buster borra IndexedDB completo,
  // incluida la cola offline de los cobradores.
  useEffect(() => {
    if (isInitializing) return;
    const user = state.currentUser;
    if (!user || user.role !== Role.ADMIN) return;
    const flagKey = `admin_scope_cleanup_v1_${user.id}`;
    if (localStorage.getItem(flagKey)) return;
    const t = setTimeout(() => {
      if (sync.queueLength > 0 || !sync.isOnline || sync.isSyncing || sync.isFullSyncing) return;
      localStorage.setItem(flagKey, Date.now().toString());
      console.log('[Sync] Admin: limpieza única de datos de otras sucursales (Full Sync filtrado)');
      sync.processQueue(true, true);
    }, 8000);
    return () => clearTimeout(t);
  }, [isInitializing, state.currentUser?.id, sync.queueLength, sync.isOnline, sync.isSyncing, sync.isFullSyncing]);

  // 🛡️ MOTOR VIGILANTE DE SINCRONIZACIÓN (solo web/PC)
  // Cada 5 minutos compara cuántos pagos y registros de cobro de las últimas 6 horas hay en
  // Supabase contra los que tiene este navegador. Si al navegador le faltan datos,
  // dispara automáticamente un Full Sync de reparación (máx. 1 cada 15 min).
  const watchdogStateRef = useRef(state);
  watchdogStateRef.current = state;
  const watchdogSyncRef = useRef(sync);
  watchdogSyncRef.current = sync;

  useEffect(() => {
    if (isInitializing || !IS_WEB) return;
    const WINDOW_MS = 6 * 3600000;
    const CHECK_EVERY_MS = 5 * 60000;
    const MIN_REPAIR_GAP_MS = 15 * 60000;

    const runWatchdog = async () => {
      const s = watchdogStateRef.current;
      const sy = watchdogSyncRef.current;
      const user = s.currentUser;
      if (!user || user.role === Role.COLLECTOR) return;
      if (sy.isSyncing || sy.isFullSyncing || !sy.isOnline || sy.queueLength > 0) return;

      const lastRepair = (window as any)._watchdogLastRepairMs || 0;
      if (Date.now() - lastRepair < MIN_REPAIR_GAP_MS) return;

      try {
        const since = new Date(Date.now() - WINDOW_MS).toISOString();
        const sinceMs = new Date(since).getTime();
        const buildCount = (table: 'collection_logs') => {
          let q: any = supabase.from(table).select('id', { count: 'exact', head: true })
            .gt('updated_at', since).is('deleted_at', null);
          // Admin y Gerente: contar solo su propia sucursal (igual que la descarga filtrada de useSync)
          if (user.role === Role.MANAGER || user.role === Role.ADMIN) q = q.eq('branch_id', user.id);
          return q;
        };
        const buildTotalCount = (table: 'clients' | 'loans') => {
          let q: any = supabase.from(table).select('id', { count: 'exact', head: true })
            .is('deleted_at', null);
          if (user.role === Role.MANAGER || user.role === Role.ADMIN) q = q.eq('branch_id', user.id);
          return q;
        };
        const [logRes, cliRes, loanRes] = await Promise.all([
          buildCount('collection_logs'),
          buildTotalCount('clients'),
          buildTotalCount('loans')
        ]);
        if (logRes.error || cliRes.error || loanRes.error) return;

        const countLocal = (arr: any[] | undefined) => (Array.isArray(arr) ? arr : []).filter((i: any) =>
          !i.deletedAt && i.updated_at && new Date(i.updated_at).getTime() > sinceMs
        ).length;
        const localLogs = countLocal(s.collectionLogs as any[]);
        const serverLogs = logRes.count ?? 0;

        const localClients = (Array.isArray(s.clients) ? s.clients : []).filter((c: any) => !c.deletedAt && !c.deleted_at).length;
        const localLoans = (Array.isArray(s.loans) ? s.loans : []).filter((l: any) => !l.deletedAt && !l.deleted_at).length;
        const serverClients = cliRes.count ?? 0;
        const serverLoans = loanRes.count ?? 0;

        if (serverClients > localClients || serverLoans > localLoans || serverLogs > localLogs) {
          console.warn(`[Vigilante] Desincronización detectada (clientes ${localClients}/${serverClients}, préstamos ${localLoans}/${serverLoans}, registros ${localLogs}/${serverLogs}). Reparando con Full Sync...`);
          (window as any)._watchdogLastRepairMs = Date.now();
          Object.keys(localStorage).forEach(k => {
            if (k.includes('last_sync_timestamp')) localStorage.removeItem(k);
          });
          sy.processQueue(true, true);
        }
      } catch (e) {
        console.warn('[Vigilante] Verificación omitida:', e);
      }
    };

    const firstCheck = setTimeout(runWatchdog, 10000); // verifica a los 10s del arranque
    const interval = setInterval(runWatchdog, CHECK_EVERY_MS);
    return () => { clearTimeout(firstCheck); clearInterval(interval); };
  }, [isInitializing]);


  useEffect(() => {
    if (isInitializing) return;
    let lastFocusSync = 0;
    const handleFocus = () => {
      const now = Date.now();
      if (now - lastFocusSync > 30000) { // Reduced to 30s for snappier cross-browser sync
        lastFocusSync = now;
        sync.pullData();
      }
    };
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [isInitializing]);

  useEffect(() => {
    if (isInitializing) return;
    // Contador de ciclos para deep-sync periódico
    let syncCycleCount = 0;

    const intervalTime = sync.queueLength > 0 ? 30000 : 300000;
    const healthCheckInterval = setInterval(() => {
        // Si no hubo sync reciente, descargar datos frescos para compensar posibles
        // caídas de la conexión Realtime
        const syncKeyMs = StorageService.getSyncKey('last_sync_timestamp_v10');
        const syncKeyV8 = StorageService.getSyncKey('last_sync_timestamp_v8_2');
        const lastSyncMs = parseInt(localStorage.getItem(syncKeyMs) || '0', 10);
        const msSinceLastSync = Date.now() - lastSyncMs;

        // DEEP-SYNC AUTOMÁTICO: Cada hora, hacer un pull incremental con margen ampliado de 1 hora.
        // FIX SYNC LENTO: NO borrar los timestamps — si los borramos, el próximo login descarga
        // TODO el historial desde cero aunque ya esté en IndexedDB local.
        // En su lugar, retrasamos el timestamp 1 hora para cubrir pagos que quedaron fuera del delta normal.
        const deepSyncKey = StorageService.getSyncKey('last_deep_sync_ms');
        const lastDeepSyncMs = parseInt(localStorage.getItem(deepSyncKey) || '0', 10);
        const msSinceDeepSync = Date.now() - lastDeepSyncMs;
        const shouldDeepSync = msSinceDeepSync > 3600000; // cada 1 hora

        syncCycleCount++;
        const isTenthCycle = syncCycleCount % 10 === 0;

        if ((shouldDeepSync || isTenthCycle) && !sync.isSyncing && sync.isOnline) {
            console.log('[AutoRepair] Ejecutando deep-sync silencioso (incremental ampliado). Ciclo:', syncCycleCount);
            // Retroceder el timestamp 1 hora para ampliar el margen de búsqueda
            // sin tirar todo el historial al piso
            const currentSyncMs = parseInt(localStorage.getItem(syncKeyMs) || '0', 10);
            if (currentSyncMs > 0) {
                const oneHourBack = currentSyncMs - 3600000;
                localStorage.setItem(syncKeyMs, oneHourBack.toString());
                const oneHourBackISO = new Date(oneHourBack).toISOString();
                localStorage.setItem(syncKeyV8, oneHourBackISO);
                console.log('[AutoRepair] Timestamp retrocedido 1h para deep-sync incremental:', oneHourBackISO);
            }
            // Si no hay timestamp previo, hacer pull normal sin borrar nada
            localStorage.setItem(deepSyncKey, Date.now().toString());
            sync.pullData(false);
            return;
        }

        if (msSinceLastSync > 60000 && !sync.isSyncing && sync.isOnline) {
            sync.pullData();
        }
    }, 60000); // Health check cada 60s (FIX A02: reduce picos de CPU en dispositivos lentos; Realtime cubre el resto)
    const syncInterval = setInterval(() => {
      if (!sync.isSyncing && sync.isOnline && !isPrintingNow()) {
        handleForceSync(true);
      }
    }, intervalTime);

    const handleOnline = () => handleForceSync(true);
    window.addEventListener('online', handleOnline);

    return () => {
      clearInterval(syncInterval);
      clearInterval(healthCheckInterval);
      window.removeEventListener('online', handleOnline);
    };
  }, [sync.isSyncing, sync.isOnline, sync.queueLength, handleForceSync, isInitializing]);

  const getBranchId = (user: User | null): string => {
    if (!user) return 'none';
    if (user.role === Role.ADMIN || user.role === Role.MANAGER) return user.id;
    return user.managedBy || 'none';
  };

  useEffect(() => {
    (window as any)._activeBranchId = state.currentUser ? getBranchId(state.currentUser) : '';
  }, [state.currentUser?.id, state.currentUser?.role, state.currentUser?.managedBy]);

  const filteredState = useMemo(() => {
    if (!state.currentUser) return state;
    const user = state.currentUser;
    const branchId = getBranchId(user);
    const myIdLower = user.id.toLowerCase();
    const branchIdLower = branchId.toLowerCase();

    const myBranchIds = new Set<string>();
    myBranchIds.add(branchIdLower);
    const myTeamIds = new Set<string>();
    myTeamIds.add(myIdLower);
    (Array.isArray(state.users) ? state.users : []).forEach(u => {
      if (u.deletedAt || (u as any).deleted_at) return;
      const uManagedBy = (u.managedBy || (u as any).managed_by)?.toLowerCase();
      if (uManagedBy && myBranchIds.has(uManagedBy)) {
        myTeamIds.add(u.id.toLowerCase());
      }
    });

    const isOurBranch = (itemBranchId: string | undefined, itemAddedBy: string | undefined, itemCollectorId: string | undefined) => {
      const itemBranchLower = itemBranchId?.toLowerCase();
      
      // Aislamiento absoluto por branch_id
      if (itemBranchLower) {
        return itemBranchLower === branchIdLower;
      }
      
      // Fallback estricto para registros legacy sin branchId
      const addedByLower = itemAddedBy?.toLowerCase() || '';
      const collectorIdLower = itemCollectorId?.toLowerCase() || '';
      
      if (collectorIdLower && myTeamIds.has(collectorIdLower)) return true;
      return myTeamIds.has(addedByLower);
    };
    const deletedCollectorIds = new Set<string>();
    (Array.isArray(state.users) ? state.users : []).forEach(u => {
      if (u.deletedAt || (u as any).deleted_at) {
        deletedCollectorIds.add(u.id);
      }
    });

    // Pre-calcular mapas para evitar O(n^2) en el filtro de clientes
    const loansArray = Array.isArray(state.loans) ? state.loans : [];
    const activeLoansMap = new Map();
    const firstLoanMap = new Map();
    
    loansArray.forEach(l => {
      const cId = l.clientId || (l as any).client_id;
      if (!firstLoanMap.has(cId)) firstLoanMap.set(cId, l);
      if (l.status === LoanStatus.ACTIVE || l.status === LoanStatus.DEFAULT) {
        activeLoansMap.set(cId, l);
      }
    });

    let clients = (Array.isArray(state.clients) ? state.clients : []).filter(c => {
          const activeLoan = activeLoansMap.get(c.id);
          let collectorId = activeLoan ? (activeLoan.collectorId || (activeLoan as any).collector_id) : undefined;
          
          if (!collectorId) {
             const anyLoan = firstLoanMap.get(c.id);
             if (anyLoan) {
                 collectorId = anyLoan.collectorId || (anyLoan as any).collector_id;
             }
          }
          
          if (collectorId && deletedCollectorIds.has(collectorId)) {
            return false;
          }
          
          return isOurBranch(c.branchId || (c as any).branch_id, c.addedBy || (c as any).added_by, collectorId);
      }).map(c => c.isActive === false ? { ...c, isHidden: true } : c);
    const activeClientIds = new Set(clients.filter(c => !c.deletedAt).map(c => c.id));

    let loans = (Array.isArray(state.loans) ? state.loans : []).filter(l =>
      activeClientIds.has(l.clientId || (l as any).client_id) && !l.deletedAt
    );
    let payments = (Array.isArray(state.payments) ? state.payments : []).filter(p =>
      activeClientIds.has(p.clientId || (p as any).client_id) && !p.deletedAt
    );
    let expenses = (Array.isArray(state.expenses) ? state.expenses : []).filter(e =>
      isOurBranch(e.branchId || (e as any).branch_id, e.addedBy || (e as any).added_by, undefined)
    );
    // Construir set de todos los loan IDs activos de esta rama para el pre-filtro
    const allActiveLoanIds = new Set((Array.isArray(state.loans) ? state.loans : [])
      .filter(l => activeClientIds.has(l.clientId || (l as any).client_id) && !l.deletedAt)
      .map(l => l.id)
    );

    let collectionLogs = (Array.isArray(state.collectionLogs) ? state.collectionLogs : []).filter(log => {
      if (log.deletedAt) return false;

      // Logs (incluyendo auditoría de eliminados): aceptar si el cliente o préstamo pertenecen a esta rama

      // Logs normales: aceptar si el cliente o el préstamo pertenecen a esta rama
      // Esto es crítico para pagos históricos registrados por el admin en clientes del cobrador
      const logClientId = log.clientId || (log as any).client_id;
      const logLoanId = log.loanId || (log as any).loan_id;

      if (logClientId && activeClientIds.has(logClientId)) return true;
      if (logLoanId && allActiveLoanIds.has(logLoanId)) return true;

      // Fallback: verificar por branch/recordedBy (para logs sin clientId ni loanId)
      return isOurBranch(log.branchId || (log as any).branch_id, log.recordedBy || (log as any).recorded_by, undefined);
    });

    let users = (Array.isArray(state.users) ? state.users : []).filter(u => {
      if (u.deletedAt || (u as any).deleted_at) return false;
      
      const uId = u.id.toLowerCase();
      const uManagedBy = (u.managedBy || (u as any).managed_by)?.toLowerCase();
      
      // Aislamiento horizontal para usuarios
      return uId === myIdLower || (uManagedBy && myBranchIds.has(uManagedBy));
    });

    const getOrderBranchId = (o: SimulatedOrder) => {
      const bId = o.branchId || (o as any).branch_id;
      if (bId) return bId;
      const collId = o.collectorId || (o as any).collector_id;
      if (collId) {
        const coll = (Array.isArray(state.users) ? state.users : []).find(u => u.id === collId);
        if (coll) {
          return coll.role === Role.COLLECTOR ? (coll.managedBy || coll.id) : coll.id;
        }
      }
      const client = (Array.isArray(state.clients) ? state.clients : []).find(c => c.id === o.clientId);
      if (client) return client.branchId || (client as any).branch_id;
      return null;
    };

    let simulatedOrders = (Array.isArray(state.simulatedOrders) ? state.simulatedOrders : []).filter(o => {
      const orderBranchId = getOrderBranchId(o);
      return orderBranchId && orderBranchId.toLowerCase() === branchIdLower;
    });

    if (user.role === Role.COLLECTOR) {
      // 1. Identificar IDs de clientes donde el cobrador tiene préstamos asignados (activos o pasados)
      const involvedClientIds = new Set<string>();
      const allLoansInState = Array.isArray(state.loans) ? state.loans : [];
      
      allLoansInState.forEach(l => {
        const collId = (l.collectorId || (l as any).collector_id || '').toLowerCase();
        if (collId === user.id.toLowerCase()) {
          involvedClientIds.add(l.clientId || (l as any).client_id);
        }
      });

      // 2. Filtrar clientes: Creador OR Dueño Directo OR Involucrado en Préstamos
      clients = clients.filter(c => {
        const myId = user.id.toLowerCase();
        const isCreator = (c.addedBy || (c as any).added_by || '').toLowerCase() === myId;
        const isDirectOwner = ((c as any).collectorId || (c as any).collector_id || '').toLowerCase() === myId;
        const isInvolved = involvedClientIds.has(c.id);
        
        return isCreator || isDirectOwner || isInvolved;
      });

      const visibleClientIds = new Set(clients.map(c => c.id));

      // 3. Filtrar préstamos: Todos los préstamos de mis clientes visibles (Unifica saldos con Admin)
      loans = loans.filter(l => visibleClientIds.has(l.clientId || (l as any).client_id));
      const visibleLoanIds = new Set(loans.map(l => l.id));

      // 4. Filtrar pagos y logs: Todos los registros vinculados a mis clientes/préstamos visibles
      payments = payments.filter(p => 
        visibleClientIds.has(p.clientId || (p as any).client_id) ||
        visibleLoanIds.has(p.loanId || (p as any).loan_id)
      );

      collectionLogs = collectionLogs.filter(log => 
        (log.clientId && visibleClientIds.has(log.clientId)) ||
        (log.loanId && visibleLoanIds.has(log.loanId || (log as any).loan_id)) ||
        (log.type === CollectionLogType.DELETED_PAYMENT && (log.recordedBy || (log as any).recorded_by) === user.id)
      );

      users = users.filter(u => u.id === user.id);

      const activeClientsMap = new Map();
      (Array.isArray(state.loans) ? state.loans : []).forEach(l => {
        if (l.status !== LoanStatus.PAID) {
          activeClientsMap.set(l.clientId || (l as any).client_id, l.collectorId || (l as any).collector_id);
        }
      });

      simulatedOrders = simulatedOrders.filter(o => {
        // Strict isolation: Si el cliente no me pertenece ni está en mis loans, NO veo el pedido.
        if (!visibleClientIds.has(o.clientId)) {
          return false;
        }

        const orderCollectorId = o.collectorId || (o as any).collector_id;
        if (orderCollectorId) {
          return orderCollectorId.toLowerCase() === user.id.toLowerCase();
        }
        const loanCollector = activeClientsMap.get(o.clientId);
        const client = (Array.isArray(state.clients) ? state.clients : []).find(c => c.id === o.clientId);
        const collectorId = loanCollector || (client ? (client.addedBy || (client as any).added_by) : null);
        return collectorId && collectorId.toLowerCase() === user.id.toLowerCase();
      });
    }

    return { ...state, clients, loans, payments, expenses, collectionLogs, users, simulatedOrders, settings: resolvedSettings };
  }, [state, resolvedSettings]);

  return {
    ...sync,
    handleRealtimeData,
    handleForceSync,
    handleDeepReset,
    pushRenewal: sync.pushRenewal,
    filteredState,
    getBranchId,
    immediateSave,
    cancelPendingSave
  };
};





