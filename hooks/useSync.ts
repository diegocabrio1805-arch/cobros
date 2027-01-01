import { useState, useEffect, useRef, useCallback } from 'react';
import { supabase } from '../utils/supabaseClient';
import { Client, PaymentRecord, Loan, CollectionLog, User, AppState, AppSettings, Expense, DeletedItem, IsolatedExpense } from '../types';
import { StorageService } from '../utils/localforageStorage';
import localforage from 'localforage';
import { Network } from '@capacitor/network';
import { App } from '@capacitor/app';
import { Preferences } from '@capacitor/preferences';
import { generateUUID } from '../utils/helpers';
import { BackgroundTask } from '@capawesome/capacitor-background-task';
import { Capacitor } from '@capacitor/core';



// FIX PERF: Función helper para procesar arreglos masivos sin bloquear el Hilo Principal

// FIX PERF: Wrapper asíncrono para leer colas desde IndexedDB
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

const asyncMapInChunks = async <T, R>(items: T[], chunkSize: number, mapper: (item: T) => R): Promise<R[]> => {
    const results: R[] = [];
    for (let i = 0; i < items.length; i += chunkSize) {
        const chunk = items.slice(i, i + chunkSize);
        results.push(...chunk.map(mapper));
        // Ceder el control al Event Loop (evita congelamiento de UI)
        await new Promise(r => setTimeout(r, 0));
    }
    return results;
};

const isValidUuid = (id: string | undefined | null) => {
    if (!id) return false;
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || (id.length > 20 && id.includes('-'));
};

const withTimeout = (promise: any, timeoutMs: number = 30000): Promise<any> => {
    return Promise.race([
        Promise.resolve(promise),
        new Promise<any>((_, reject) => setTimeout(() => reject(new Error('TIMEOUT_ERROR')), timeoutMs))
    ]);
};

const isTransientNetworkOrServerError = (err: any): boolean => {
    const msg = String(err?.message || err?.error || err || '').toLowerCase();
    const status = Number(err?.status || err?.statusCode || 0);
    if (status >= 500 || status === 429 || status === 408) return true;
    return /timeout|failed to fetch|networkerror|network request failed|load failed|abort|502|503|504|500|520|522|524|429|bad gateway|service unavailable|gateway timeout|econn|offline|socket/i.test(msg);
};

let queueLock = Promise.resolve();

// Fase B2 + B3: Mappers centralizados reutilizados por pullData e inyección directa Realtime
const PAID_LOAN_SELECT_FIELDS = 'id, client_id, collector_id, branch_id, principal, interest_rate, total_installments, installment_value, total_amount, status, created_at, frequency, is_renewal, custom_holidays, deleted_at, updated_at, total_paid, balance, raw_data';

const mapClientRow = (c: any): Client => ({
    ...c, documentId: c.document_id, secondaryPhone: c.secondary_phone,
    profilePic: c.profile_pic, housePic: c.house_pic, businessPic: c.business_pic,
    documentPic: c.document_pic, domicilioLocation: c.domicilio_location,
    creditLimit: c.credit_limit, allowCollectorLocationUpdate: c.allow_collector_location_update,
    customNoPayMessage: c.custom_no_pay_message, isActive: c.is_active, isHidden: c.is_hidden,
    addedBy: c.added_by, branchId: c.branch_id, createdAt: c.created_at, deletedAt: c.deleted_at,
    ...(c.raw_data || {})
});

const mapLoanRow = (l: any): Loan => {
    const isPaid = String(l.status || '').toLowerCase() === 'pagado';
    return {
        ...l, clientId: l.client_id, collectorId: l.collector_id, branchId: l.branch_id,
        interestRate: l.interest_rate, totalInstallments: l.total_installments,
        totalAmount: l.total_amount, installmentValue: l.installment_value,
        totalPaid: l.total_paid || 0, balance: l.balance || 0,
        createdAt: l.created_at, deletedAt: l.deleted_at,
        isRenewal: l.is_renewal || false, frequency: l.frequency,
        ...(l.raw_data || {}),
        // Fase B2: Omitir el arreglo pesado de installments en préstamos ya Pagados
        installments: isPaid ? [] : (Array.isArray(l.installments) ? l.installments : [])
    };
};

const mapLogRow = (cl: any): CollectionLog => ({
    ...cl, loanId: cl.loan_id, clientId: cl.client_id, branchId: cl.branch_id,
    isVirtual: cl.is_virtual, isRenewal: cl.is_renewal, isOpening: cl.is_opening,
    recordedBy: cl.recorded_by, collectorId: cl.collector_id, deletedAt: cl.deleted_at, isWatched: cl.is_watched
});

const mapExpenseRow = (e: any): Expense => ({ ...e, branchId: e.branch_id, addedBy: e.added_by });
const mapIsolatedExpenseRow = (e: any): IsolatedExpense => ({ ...e, branchId: e.branch_id });
const mapSimulatedOrderRow = (d: any): any => ({
    id: d.id, clientId: d.client_id, clientName: d.client_name, principal: d.principal,
    interestRate: d.interest_rate, installments: d.installments, totalAmount: d.total_amount,
    installmentValue: d.installment_value, frequency: d.frequency, simulationDate: d.simulation_date,
    table: d.table_data, collectorId: d.collector_id, branchId: d.branch_id,
    createdAt: d.created_at, updated_at: d.updated_at
});

export const useSync = (onDataUpdated?: (newData: Partial<AppState>, isFullSync?: boolean) => void) => {
    const onDataUpdatedRef = useRef(onDataUpdated);
    onDataUpdatedRef.current = onDataUpdated;
    const [isSyncing, setIsSyncing] = useState(false);
    const [isFullSyncing, setIsFullSyncing] = useState(false);
    const [syncError, setSyncError] = useState<string | null>(null);
    const [showSuccess, setShowSuccess] = useState(false);
    const [successMessage, setSuccessMessage] = useState("-íSincronizado!");
    const [isOnline, setIsOnline] = useState(true);
    const [queueLength, setQueueLength] = useState(0);
    const [lastErrors, setLastErrors] = useState<{ table: string, error: any, timestamp: string }[]>([]);
    const isProcessingRef = useRef(false);
    const pendingRunRef = useRef(false);
    const pendingParamsRef = useRef({ force: false, fullSync: false, skipPull: true });
    const lastDeletedAuditFetchRef = useRef<number>(0);
    const lastCrossBranchSyncRef = useRef<number>(0);

    // Checks for internet connection
    const checkConnection = async (): Promise<boolean> => {
        try {
            const status = await Network.getStatus();
            if (status.connected === false) return false;

            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                return false;
            }

            return true;
        } catch (error) {
            return typeof navigator !== 'undefined' ? navigator.onLine : true;
        }
    };

    useEffect(() => {
        const initNetwork = async () => {
            const online = await checkConnection();
            setIsOnline(online);
            if (online) {
                processQueue();
            }
        };

                // FIX PERF: Migración transparente de localStorage a localforage para evitar pérdida de cobros pendientes
        const migrateQueues = async () => {
            try {
                const oldSyncStr = localStorage.getItem('syncQueue');
                if (oldSyncStr) {
                    const oldQ = JSON.parse(oldSyncStr);
                    if (oldQ && oldQ.length > 0) {
                        const currentQ = await getQueueFromForage('syncQueue');
                        const mapIds = new Set(currentQ.map((i: any) => i._id));
                        const uniqueOldQ = oldQ.filter((i: any) => !mapIds.has(i._id));
                        if (uniqueOldQ.length > 0) {
                            await localforage.setItem('syncQueue', [...currentQ, ...uniqueOldQ]);
                        }
                    }
                    localStorage.removeItem('syncQueue');
                }
                const oldFailedStr = localStorage.getItem('failedSyncItems');
                if (oldFailedStr) {
                    const oldF = JSON.parse(oldFailedStr);
                    if (oldF && oldF.length > 0) {
                        const currentF = await getQueueFromForage('failedSyncItems');
                        await localforage.setItem('failedSyncItems', [...currentF, ...oldF]);
                    }
                    localStorage.removeItem('failedSyncItems');
                }
            } catch (e) {
                console.error('Migration failed:', e);
            }
        };
        migrateQueues().then(() => initNetwork());

        // Fallback check periodically (every 60s instead of 5s) to save battery/data on mobile
        // Native window 'online' events already handle instant reconnections.
        const interval = setInterval(async () => {
            const online = await checkConnection();
            if (online !== isOnline) setIsOnline(online);
            if (online) {
                const queue = await getQueueFromForage("syncQueue");
                if (queue.length > 0) { // FIX PERF
                    processQueue();
                }
            }
        }, 60000);

        const handleNativeOnline = async () => {
            console.log('Network online (Window Event)');
            setIsOnline(true);
            setTimeout(() => processQueue(), 200);
        };
        const handleNativeOffline = () => {
            console.log('Network offline (Window Event)');
            setIsOnline(false);
        };
        
        const handleQueueAdded = () => {
            console.log('[Sync] New item in queue, triggering instant process');
            // FIX: utils/syncQueue.ts escribe en localStorage, pero processQueue lee de localforage.
            // Migramos antes de procesar para que pedidos/borrados se suban al instante (no al reiniciar).
            setTimeout(() => { migrateQueues().then(() => processQueue()); }, 50);
        };
        
        if (typeof window !== 'undefined') {
            window.addEventListener('online', handleNativeOnline);
            window.addEventListener('offline', handleNativeOffline);
            window.addEventListener('sync_queue_added', handleQueueAdded);
        }

        const setupListener = async () => {
            const handler = await Network.addListener('networkStatusChange', async (status) => {
                console.log('Network status changed (System)', status);
                setTimeout(async () => {
                    const online = await checkConnection();
                    setIsOnline(online);
                    if (online) {
                        processQueue();
                    }
                }, 200);
            });
            return handler;
        };

        const setupAppListener = async () => {
            return await App.addListener('appStateChange', async ({ isActive }) => {
                if (isActive) {
                    const online = await checkConnection();
                    setIsOnline(online);

                    if (online) {
                        const queue = await getQueueFromForage("syncQueue"); // FIX PERF
                        const hasPending = queue.length > 0;

                        const syncKeyMs = StorageService.getSyncKey('last_sync_timestamp_v10');
                        const lastSyncTime = localStorage.getItem(syncKeyMs);
                        const timeSinceLastSync = lastSyncTime ? Date.now() - parseInt(lastSyncTime) : 9999999;

                        // SAFETY CATCH REMOVED: Forcefully resetting the lock while a sync is 
                        // genuinely running in the background causes concurrent syncs 
                        // and Out-Of-Memory (OOM) crashes on resume.
                        // isProcessingRef.current = false;
                        // setIsSyncing(false);

                        const localData = await StorageService.getItem<AppState>('prestamaster_v3');
                        const hasClients = localData && Array.isArray(localData.clients) && localData.clients.length > 0;

                        if (hasPending) {
                            console.log('App resumed: Uploading pending items...');
                            processQueue(false);
                        } else if (timeSinceLastSync > 120000 || !hasClients) {
                            console.log('App resumed: Syncing (Stale data > 2min OR Empty Cache)');
                            processQueue(true);
                        } else {
                            processQueue(false);
                        }
                    }
                }
            });
        };

        // REALTIME SUBSCRIPTION FOR INSTANT UPDATES
        let channel: any = null;
        let reconnectTimeout: any = null;
        // FIX ALTA-1: Guard de ciclo de vida para evitar callbacks en componentes desmontados
        let isMounted = true;

        const subscribeToRealtime = () => {
            if (!isMounted) return; // 🛡️ Guard

            if (channel) {
                supabase.removeChannel(channel);
            }

            // FIX ALTA-1: Nombre de canal único por montaje para evitar colisiones "closed before connected"
            const channelName = `system_changes_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
            channel = supabase.channel(channelName)
                .on(
                    'postgres_changes',
                    { event: '*', schema: 'public' },
                    async (payload) => {
                        if (!isMounted) return; // 🛡️ Guard
                        const syncedTables = new Set(['collection_logs', 'loans', 'clients', 'deleted_items', 'expenses', 'isolated_expenses', 'simulated_orders', 'profiles', 'branch_settings']);
                        if (!syncedTables.has(payload.table)) return;

                        if (payload.eventType !== 'DELETE' && payload.table !== 'profiles' && payload.table !== 'branch_settings') {
                            const payloadBranch = (payload.new as any)?.branch_id;
                            const activeBranch = (window as any)._activeBranchId;
                            if (payloadBranch && activeBranch && activeBranch !== 'none' && String(payloadBranch).toLowerCase() !== String(activeBranch).toLowerCase()) {
                                return;
                            }
                        }

                        const isDeleteEvent = payload.eventType === 'DELETE';
                        const isCriticalTable = ['collection_logs', 'loans', 'clients', 'deleted_items', 'expenses'].includes(payload.table);

                        // Fase B3: Inyección directa de INSERT/UPDATE en tiempo real (<1s, sin re-consultar Supabase)
                        if (!isDeleteEvent && payload.new && onDataUpdatedRef.current) {
                            const row = payload.new as any;
                            let directPatch: Partial<AppState> | null = null;
                            if (payload.table === 'collection_logs') directPatch = { collectionLogs: [mapLogRow(row)] };
                            else if (payload.table === 'loans') directPatch = { loans: [mapLoanRow(row)] };
                            else if (payload.table === 'clients') directPatch = { clients: [mapClientRow(row)] };
                            else if (payload.table === 'expenses') directPatch = { expenses: [mapExpenseRow(row)] };
                            else if (payload.table === 'isolated_expenses') directPatch = { isolatedExpenses: [mapIsolatedExpenseRow(row)] };
                            else if (payload.table === 'simulated_orders') directPatch = { simulatedOrders: [mapSimulatedOrderRow(row)] };

                            if (directPatch) {
                                onDataUpdatedRef.current(directPatch, false);
                                return;
                            }
                        }

                        const triggerSync = async () => {
                            if (!isMounted) return; // 🛡️ Guard
                            try {
                                const newData = await pullData(false);
                                if (newData && onDataUpdatedRef.current) {
                                    onDataUpdatedRef.current(newData, false);
                                }
                            } catch (error) {
                                console.error("[Realtime] Sync trigger failed:", error);
                            }
                        };

                        if (isDeleteEvent && isCriticalTable) {
                            const delTimer = (window as any)._syncDeleteDebounceTimer;
                            if (delTimer) clearTimeout(delTimer);
                            (window as any)._syncDeleteDebounceTimer = setTimeout(triggerSync, 400);
                        } else {
                            const debounceTimer = (window as any)._syncDebounceTimer;
                            if (debounceTimer) clearTimeout(debounceTimer);
                            (window as any)._syncDebounceTimer = setTimeout(triggerSync, 1500);
                        }
                    }
                )
                .subscribe((status) => {
                    if (!isMounted) return; // 🛡️ Guard
                    (window as any)._lastRealtimeStatus = status;

                    if (status === 'SUBSCRIBED') {
                        if (reconnectTimeout) {
                            clearTimeout(reconnectTimeout);
                            reconnectTimeout = null;
                        }

                        if ((window as any)._rtHeartbeat) clearInterval((window as any)._rtHeartbeat);
                        (window as any)._rtHeartbeat = setInterval(() => {
                            if (isMounted && channel && channel.state === 'joined') {
                                channel.send({ type: 'broadcast', event: 'heartbeat', payload: { t: Date.now() } });
                            }
                        }, 45000);

                        // FIX CELULAR: Al reconectar Realtime (típico en Android donde el OS mata el WebSocket),
                        // hacer pull incremental para traer los pagos perdidos durante la desconexión.
                        // BALANCE FLUIDEZ: mínimo 30s entre pulls por reconexion para no spamear el hilo
                        // principal con muchos asyncMapInChunks seguidos (causaba "trabado" en la UI).
                        const lastRtPull = (window as any)._lastRealtimePullMs || 0;
                        const msSinceRtPull = Date.now() - lastRtPull;
                        if (!isSyncing && msSinceRtPull > 30000) {
                            (window as any)._lastRealtimePullMs = Date.now();
                            pullData(false).then(newData => {
                                if (isMounted && newData && onDataUpdated) onDataUpdated(newData);
                            });
                        }
                    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
                        if ((window as any)._rtHeartbeat) clearInterval((window as any)._rtHeartbeat);
                        if (!reconnectTimeout && isMounted) {
                            reconnectTimeout = setTimeout(() => {
                                reconnectTimeout = null;
                                subscribeToRealtime();
                            }, 5000);
                        }
                    }
                });
        };

        // BALANCE FLUIDEZ/VELOCIDAD: 60s detecta caídas de WebSocket rápido
        // sin generar polls tan frecuentes que traben la UI en gama baja.
        const healthCheckInterval = setInterval(() => {
            const status = (window as any)._lastRealtimeStatus;
            if (status !== 'SUBSCRIBED') {
                console.log('[Realtime] Reconectando WebSocket (status:', status, ')');
                subscribeToRealtime();
            }
        }, 60000);

        subscribeToRealtime();

        const handlerPromise = setupListener();
        const appHandlerPromise = setupAppListener();

        return () => {
            isMounted = false; // 🛡️ Marcar componente como desmontado
            clearInterval(interval);
            clearInterval(healthCheckInterval);
            if (reconnectTimeout) clearTimeout(reconnectTimeout);
            Promise.resolve(handlerPromise).then(h => h?.remove?.()).catch(() => {});
            Promise.resolve(appHandlerPromise).then(h => h?.remove?.()).catch(() => {});
            if (channel) supabase.removeChannel(channel);
            if (typeof window !== 'undefined') {
                window.removeEventListener('online', handleNativeOnline);
                window.removeEventListener('offline', handleNativeOffline);
                window.removeEventListener('sync_queue_added', handleQueueAdded);
            }
        };
    }, []);



    const pullData = useCallback(async (fullSync = false): Promise<Partial<AppState> | null> => {
        // LOCK: Prevenir múltiples descargas paralelas que saturan el equipo
        // Un fullSync SIEMPRE tiene prioridad y rompe el lock.
        if (isProcessingRef.current && !fullSync) {
            console.log('[Sync] Pull incremental ya en curso. Ignorando solicitud duplicada.');
            return null;
        }
        
        setIsSyncing(true);
        if (fullSync) setIsFullSyncing(true);
        isProcessingRef.current = true;
        setSyncError(null);
        let syncTimeoutId: any;
        try {
            const online = await checkConnection();
            if (!online) return null;

            // FIX A02: Los cobradores nativos no tienen sesión de Supabase Auth (usan profiles).
            // Omitir el check de getSession() aquí — los errores reales de auth llegan
            // como errores HTTP (401/403) desde las queries de Supabase y son capturados abajo.
            const syncKeyV8 = StorageService.getSyncKey('last_sync_timestamp_v8_2');
            const lastSyncTime = localStorage.getItem(syncKeyV8);
            const PAGE_SIZE = 500; // REDUCIDO a 500 para evitar timeout 57014 de PostgreSQL en tablas pesadas (payments)

            const fetchAll = async (query: any, tableName: string = 'unknown') => {
                let allData: any[] = [];
                const seenIds = new Set<string>(); // Evitar duplicados si hay inserciones concurrentes
                let page = 0;
                let hasMore = true;

                while (hasMore) {
                    let attempts = 0;
                    let success = false;

                    while (attempts < 3 && !success) {
                        try {
                            const { data, error } = await query.range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
                            if (error) throw error;

                            if (data && data.length > 0) {
                                let newItemsCount = 0;
                                for (const item of data) {
                                    if (item.id && !seenIds.has(item.id)) {
                                        seenIds.add(item.id);
                                        allData.push(item);
                                        newItemsCount++;
                                    } else if (!item.id) {
                                        allData.push(item); // Fallback para tablas sin ID
                                    }
                                }
                                
                                if (data.length < PAGE_SIZE) {
                                    hasMore = false; // Última página
                                } else {
                                    page++;
                                }
                            } else {
                                hasMore = false; // Página vacía
                            }
                            success = true;
                        } catch (err: any) {
                            if (err.name === 'AbortError' || err.message?.includes('aborted')) {
                                console.warn(`[Sync] fetchAll (${tableName}) abortado pacíficamente.`);
                                throw err; // Propagar aborto para cancelar el sync general
                            }

                            attempts++;
                            console.warn(`[Sync] fetchAll (${tableName}) error en página ${page}, intento ${attempts}/3:`, err);
                            if (attempts >= 3) {
                                console.error(`[Sync] fetchAll (${tableName}) falló definitivamente tras 3 intentos.`);
                                throw err; // Propagar error para invalidar el timestamp
                            }
                            await new Promise(r => setTimeout(r, 1000 * attempts));
                        }
                     }
                    await new Promise(r => setTimeout(r, 10)); 
                    if (page > 300) {
                        console.warn(`[Sync] Límite de seguridad de 300 páginas alcanzado para ${tableName}.`);
                        break; 
                    }
                }
                return { data: allData, error: null };
            };

            const currentUserStr = await Preferences.get({ key: 'NATIVE_CURRENT_USER' });
            let currentUser: any = null;
            if (currentUserStr.value) {
                currentUser = JSON.parse(currentUserStr.value);
            }

            let clientsQuery: any = supabase.from('clients').select('id, document_id, name, phone, secondary_phone, address, added_by, branch_id, location, domicilio_location, credit_limit, allow_collector_location_update, custom_no_pay_message, is_active, is_hidden, created_at, updated_at, deleted_at, capital, current_balance').order('updated_at', { ascending: true });
            // Fase B2: Separar préstamos activos (con installments) de préstamos Pagados (sin installments en red ni RAM)
            let activeLoansQuery: any = supabase.from('loans').select('*').neq('status', 'Pagado').order('updated_at', { ascending: true });
            let paidLoansQuery: any = supabase.from('loans').select(PAID_LOAN_SELECT_FIELDS).eq('status', 'Pagado').order('updated_at', { ascending: true });
            let paymentsQuery: any = supabase.from('payments').select('*').order('updated_at', { ascending: true });
            let logsQuery: any = supabase.from('collection_logs').select('*').order('updated_at', { ascending: true });
            let profilesQuery = supabase.from('profiles').select('id, name, username, role, blocked, expiry_date, managed_by, profile_pic, home_pic, home_location, requires_location, pay_config, watch_expires_at, deleted_at, updated_at, credentials_version').order('updated_at', { ascending: true });
            let settingsQuery = supabase.from('branch_settings').select('*').order('updated_at', { ascending: true });

            if (currentUser && currentUser.role === 'Cobrador') {
                clientsQuery = supabase.rpc('get_collector_clients', { p_collector_id: currentUser.id }).select('id, document_id, name, phone, secondary_phone, address, added_by, branch_id, location, domicilio_location, credit_limit, allow_collector_location_update, custom_no_pay_message, is_active, is_hidden, created_at, updated_at, deleted_at, capital, current_balance').order('updated_at', { ascending: true });
                activeLoansQuery = supabase.rpc('get_collector_loans', { p_collector_id: currentUser.id }).select('*').neq('status', 'Pagado').order('updated_at', { ascending: true });
                paidLoansQuery = supabase.rpc('get_collector_loans', { p_collector_id: currentUser.id }).select(PAID_LOAN_SELECT_FIELDS).eq('status', 'Pagado').order('updated_at', { ascending: true });
                paymentsQuery = supabase.rpc('get_collector_payments', { p_collector_id: currentUser.id }).select('*').order('updated_at', { ascending: true });
                logsQuery = supabase.rpc('get_collector_logs', { p_collector_id: currentUser.id }).select('*').order('updated_at', { ascending: true });
            }
            const isManagerRole = !!currentUser && currentUser.role === 'Gerente';
            const isAdminRole = !!currentUser && currentUser.role === 'Administrador';
            if (isAdminRole || isManagerRole) {
                clientsQuery = clientsQuery.eq('branch_id', currentUser.id);
                activeLoansQuery = activeLoansQuery.eq('branch_id', currentUser.id);
                paidLoansQuery = paidLoansQuery.eq('branch_id', currentUser.id);
                profilesQuery = profilesQuery.or(`id.eq.${currentUser.id},managed_by.eq.${currentUser.id}`);
            }

            let expensesQuery = supabase.from('expenses').select('*').order('updated_at', { ascending: true });
            let isolatedExpensesQuery = supabase.from('isolated_expenses').select('*').order('updated_at', { ascending: true });
            let deletedItemsQuery = supabase.from('deleted_items').select('*').order('deleted_at', { ascending: true });
            let simulatedOrdersQuery = supabase.from('simulated_orders').select('*').order('updated_at', { ascending: true });
            if (isAdminRole || isManagerRole) {
                expensesQuery = expensesQuery.eq('branch_id', currentUser.id);
                isolatedExpensesQuery = isolatedExpensesQuery.eq('branch_id', currentUser.id);
                deletedItemsQuery = deletedItemsQuery.or(`branch_id.eq.${currentUser.id},branch_id.is.null`);
                simulatedOrdersQuery = simulatedOrdersQuery.eq('branch_id', currentUser.id);
            }


            // AUDIT FIX: Query separada para logs PAGO_ELIMINADO - siempre descarga los últimos 90 días
            // sin importar el timestamp de la última sincronización incremental.
            const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
            let deletedPaymentLogsQuery: any = supabase
                .from('collection_logs')
                .select('*')
                .eq('type', 'PAGO_ELIMINADO')
                .gt('date', ninetyDaysAgo)
                .order('date', { ascending: false })
                .limit(300);
            if (isAdminRole || isManagerRole) deletedPaymentLogsQuery = deletedPaymentLogsQuery.eq('branch_id', currentUser.id);

            let adjustedSyncTime: string | null = null;
            if (lastSyncTime && !fullSync) {
                // MARGEN AMPLIADO: 10 minutos en móvil, 2 horas en web para cubrir desfases de reloj en Android (commit 97f7569).
                const safetyMargin = Capacitor.isNativePlatform() ? 600000 : 7200000;
                const parsedDate = new Date(lastSyncTime);
                if (!isNaN(parsedDate.getTime())) {
                    adjustedSyncTime = new Date(parsedDate.getTime() - safetyMargin).toISOString();
                } else {
                    fullSync = true;
                }
            }

            if (adjustedSyncTime && !fullSync) {
                clientsQuery = clientsQuery.gt('updated_at', adjustedSyncTime);
                activeLoansQuery = activeLoansQuery.gt('updated_at', adjustedSyncTime);
                paidLoansQuery = paidLoansQuery.gt('updated_at', adjustedSyncTime);
                paymentsQuery = paymentsQuery.gt('updated_at', adjustedSyncTime);
                logsQuery = logsQuery.gt('updated_at', adjustedSyncTime);
                // NOTA: profiles (cobradores/gerentes) siempre se traen completos
                // porque son pocos registros y es crítico no perder ningún usuario
                // branch_settings son pocas filas: siempre completas para que los cobradores reciban los campos ocultos del ticket de su gerente
                expensesQuery = expensesQuery.gt('updated_at', adjustedSyncTime);
                isolatedExpensesQuery = isolatedExpensesQuery.gt('updated_at', adjustedSyncTime);
                deletedItemsQuery = deletedItemsQuery.gt('deleted_at', adjustedSyncTime);
                simulatedOrdersQuery = simulatedOrdersQuery.gt('updated_at', adjustedSyncTime);
            } else {
                // PROTECCIÓN: Durante un fullSync o recarga total, no descargar el historial completo de borrados
                // Solo cargar lo de los últimos 7 días para evitar colapsos por exceso de datos
                const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
                deletedItemsQuery = deletedItemsQuery.gt('deleted_at', sevenDaysAgo);

                // FIX TIMEOUT 57014: En fullSync, limitar payments y logs a los últimos 365 días.
                // Estas tablas crecen indefinidamente y sin filtro generan timeouts en PostgreSQL.
                const oneYearAgo = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString();
                paymentsQuery = paymentsQuery.gt('updated_at', oneYearAgo);
                logsQuery = logsQuery.gt('updated_at', oneYearAgo);
            }

            // PARALLEL FETCH HYBRID: Agrupado por lotes para no ahogar el procesador en gama baja ni la red 3G
            const controller = new AbortController();
            syncTimeoutId = setTimeout(() => {
                // Notificar aborto de forma compatible con navegadores antiguos y nuevos
                try { controller.abort(); } catch (e) { } 
                console.warn('[Sync] Timeout de 300s alcanzado. Abortando descarga.');
            }, 300000); 

            console.log(`[Sync] Starting ${fullSync ? 'Full' : 'Incremental'} data fetch (Hybrid Batched Mode)...`);
            
            let syncHasCriticalErrors = false;

            // LOTE 1: Datos Base y Configuración (Rápido)
            let settingsResult: any = { data: [] };
            let profilesResult: any = { data: [] };
            try {
                const [sRes, pRes] = await Promise.all([
                    fetchAll(settingsQuery.abortSignal(controller.signal), 'settings'),
                    fetchAll(profilesQuery.abortSignal(controller.signal), 'profiles')
                ]);
                settingsResult = sRes;
                profilesResult = pRes;
            } catch (err) {
                console.error('[Sync] Lote 1 falló:', err);
                throw err;
            }
            
            if (fullSync) await new Promise(r => setTimeout(r, 50));
            
            // LOTE 2: Tablas Pesadas (Clientes y Préstamos — activos con cuotas + pagados sin JSON de cuotas)
            let clientsResult: any = { data: [] };
            let loansResult: any = { data: [] };
            try {
                const [cRes, activeLRes, paidLRes] = await Promise.all([
                    fetchAll(clientsQuery.abortSignal(controller.signal), 'clients'),
                    fetchAll(activeLoansQuery.abortSignal(controller.signal), 'loans_active'),
                    fetchAll(paidLoansQuery.abortSignal(controller.signal), 'loans_paid')
                ]);
                clientsResult = cRes;
                loansResult = { data: [...(activeLRes.data || []), ...(paidLRes.data || [])], error: null };
            } catch (err) {
                console.error('[Sync] Lote 2 falló:', err);
                throw err;
            }
            
            if (fullSync) await new Promise(r => setTimeout(r, 50));
            
            // LOTE 3: Registros Transaccionales (Pagos y Logs) - Parallel but slightly chunked
            let paymentsResult: any = { data: [], error: null };
            let logsResult: any = { data: [], error: null };
            try {
                // FIX TIMEOUT 57014 (keyset): OFFSET + ORDER BY updated_at se degrada con cada página
                // y revienta con ~9000+ filas. Paginamos por clave primaria (id), costo constante por página.
                const isCollectorRole = currentUser && currentUser.role === 'Cobrador';
                const oneYearAgoKs = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString();
                const buildKeysetQuery = (table: 'payments' | 'collection_logs', rpcName: string) => () => {
                    let q: any = isCollectorRole
                        ? supabase.rpc(rpcName, { p_collector_id: currentUser.id }).select('*')
                        : supabase.from(table).select('*');
                    if (isManagerRole || isAdminRole) q = q.eq('branch_id', currentUser.id);
                    if (adjustedSyncTime && !fullSync) q = q.gt('updated_at', adjustedSyncTime);
                    else q = q.gt('updated_at', oneYearAgoKs);
                    return q;
                };
                const fetchKeyset = async (factory: () => any, tableName: string) => {
                    const allData: any[] = [];
                    let lastId: string | null = null;
                    let size = 1000;
                    let attempts = 0;
                    while (true) {
                        try {
                            let q = factory().order('id', { ascending: true }).limit(size);
                            if (lastId) q = q.gt('id', lastId);
                            const { data, error } = await q.abortSignal(controller.signal);
                            if (error) throw error;
                            attempts = 0;
                            if (!data || data.length === 0) break;
                            for (const item of data) allData.push(item);
                            lastId = data[data.length - 1].id;
                            if (data.length < size) break;
                        } catch (err: any) {
                            if (err.name === 'AbortError' || err.message?.includes('aborted')) throw err;
                            attempts++;
                            if (attempts >= 5) {
                                console.error(`[Sync] keyset (${tableName}) falló definitivamente:`, err);
                                throw err;
                            }
                            size = Math.max(100, Math.floor(size / 2));
                            console.warn(`[Sync] keyset (${tableName}) error, reintento ${attempts}/5 con página=${size}:`, err);
                            await new Promise(r => setTimeout(r, 500 * attempts));
                        }
                    }
                    return { data: allData, error: null };
                };
                const payRes: { data: any[]; error: null } = { data: [], error: null };
                const logRes = await fetchKeyset(buildKeysetQuery('collection_logs', 'get_collector_logs'), 'logs');

                // CROSS-BRANCH (Admin/Gerente, throttled cada 5 min en incrementales): logs de SUS clientes o préstamos guardados con otro branch_id
                if ((isAdminRole || isManagerRole) && (fullSync || Date.now() - lastCrossBranchSyncRef.current > 300000)) {
                    const [{ data: myClientRows, error: myClientsErr }, { data: myLoanRows, error: myLoansErr }] = await Promise.all([
                        supabase.from('clients').select('id').eq('branch_id', currentUser.id).limit(10000).abortSignal(controller.signal),
                        supabase.from('loans').select('id').eq('branch_id', currentUser.id).limit(10000).abortSignal(controller.signal)
                    ]);
                    if (myClientsErr) throw myClientsErr;
                    if (myLoansErr) throw myLoansErr;
                    const idSets: Array<['client_id' | 'loan_id', string[]]> = [
                        ['client_id', (myClientRows || []).map((c: any) => c.id)],
                        ['loan_id', (myLoanRows || []).map((l: any) => l.id)]
                    ];
                    const seenLog = new Set(logRes.data.map((l: any) => l.id));
                    const chunkTasks: Array<() => Promise<void>> = [];
                    for (const [col, ids] of idSets) {
                        for (let i = 0; i < ids.length; i += 100) {
                            const chunk = ids.slice(i, i + 100);
                            chunkTasks.push(async () => {
                                const timeCutoff = adjustedSyncTime && !fullSync ? adjustedSyncTime : oneYearAgoKs;
                                const logCrossRes = await supabase
                                    .from('collection_logs')
                                    .select('*')
                                    .neq('branch_id', currentUser.id)
                                    .in(col, chunk)
                                    .gt('updated_at', timeCutoff)
                                    .limit(5000)
                                    .abortSignal(controller.signal);
                                if (logCrossRes.error) throw logCrossRes.error;
                                (logCrossRes.data || []).forEach((item: any) => {
                                    if (!seenLog.has(item.id)) {
                                        seenLog.add(item.id);
                                        logRes.data.push(item);
                                    }
                                });
                            });
                        }
                    }
                    for (let i = 0; i < chunkTasks.length; i += 4) {
                        await Promise.all(chunkTasks.slice(i, i + 4).map(fn => fn()));
                    }
                    lastCrossBranchSyncRef.current = Date.now();
                }
                paymentsResult = payRes;
                logsResult = logRes;
            } catch (err) {
                console.error('[Sync] Lote 3 falló:', err);
                syncHasCriticalErrors = true; 
                if (fullSync) throw err;
            }

            if (fullSync) await new Promise(r => setTimeout(r, 50));

            // LOTE 4: Gastos y Eliminados
            let expensesResult: any = { data: [], error: null };
            let isolatedExpensesResult: any = { data: [], error: null };
            let deletedResult: any = { data: [], error: null };
            let simulatedOrdersResult: any = { data: [], error: null };
            try {
                const [eRes, ieRes, dRes, soRes] = await Promise.all([
                    fetchAll(expensesQuery.abortSignal(controller.signal), 'expenses'),
                    fetchAll(isolatedExpensesQuery.abortSignal(controller.signal), 'isolated_expenses'),
                    fetchAll(deletedItemsQuery.abortSignal(controller.signal), 'deleted_items'),
                    fetchAll(simulatedOrdersQuery.abortSignal(controller.signal), 'simulated_orders')
                ]);
                expensesResult = eRes;
                isolatedExpensesResult = ieRes;
                deletedResult = dRes;
                simulatedOrdersResult = soRes;
            } catch (err) {
                console.error('[Sync] Lote 4 falló:', err);
                syncHasCriticalErrors = true; // Marcar como fallido para NO actualizar timestamp
                if (fullSync) throw err;
            }

            // AUDIT FIX: Query de PAGO_ELIMINADO aislada con try-catch propio y throttle de 10 min en incrementales.
            let deletedPaymentLogsData: any[] = [];
            if (fullSync || Date.now() - lastDeletedAuditFetchRef.current > 600000) {
                try {
                    const dpRes = await withTimeout(fetchAll(deletedPaymentLogsQuery, 'deleted_payments'), 8000);
                    deletedPaymentLogsData = dpRes?.data || [];
                    lastDeletedAuditFetchRef.current = Date.now();
                } catch (e) {
                    console.warn('[Sync] deletedPaymentLogs query failed (non-critical, skipping):', e);
                }
            }

            console.log('[Sync] Data fetch complete. Errors:', syncHasCriticalErrors);

            if (syncTimeoutId) clearTimeout(syncTimeoutId);

            // SOLO GUARDAR TIMESTAMP SI LA DESCARGA FUE 100% PERFECTA
            if (!syncHasCriticalErrors) {
                localStorage.setItem(StorageService.getSyncKey('last_sync_timestamp_v10'), new Date().getTime().toString());
                localStorage.setItem(StorageService.getSyncKey('last_sync_timestamp_v8_2'), new Date().toISOString());
                console.log('[Sync] Timestamps de sincronización actualizados con éxito.');
            } else {
                console.warn('[Sync] Omitiendo actualización de timestamps debido a errores parciales. Se reintentarán en el próximo incremental.');
            }

            // Yield thread before heavy object mapping to avoid hanging the UI
            await new Promise(r => setTimeout(r, 50));
            
            const clients = await asyncMapInChunks(clientsResult.data || [], 500, mapClientRow);
            
            await new Promise(r => setTimeout(r, 20));
            
            const loans = await asyncMapInChunks(loansResult.data || [], 500, mapLoanRow);

            await new Promise(r => setTimeout(r, 20));

            const payments: PaymentRecord[] = [];

            await new Promise(r => setTimeout(r, 20));

            // Merge collection logs + PAGO_ELIMINADO audit logs (deduplicados por ID)
            const rawLogs = logsResult.data || [];
            const logsById = new Map<string, any>();
            rawLogs.forEach((cl: any) => logsById.set(cl.id, cl));
            deletedPaymentLogsData.forEach((cl: any) => { if (cl?.id && !logsById.has(cl.id)) logsById.set(cl.id, cl); });
            const collectionLogs = await asyncMapInChunks(Array.from(logsById.values()), 500, mapLogRow);

            await new Promise(r => setTimeout(r, 20));

            const expenses = await asyncMapInChunks(expensesResult.data || [], 500, mapExpenseRow);
            const isolatedExpenses = await asyncMapInChunks(isolatedExpensesResult.data || [], 500, mapIsolatedExpenseRow);
              console.log('[DEBUG] Profiles raw from Supabase:', profilesResult.data?.map(p => ({id: p.id, watch: p.watch_expires_at})));
            const users = await asyncMapInChunks(profilesResult.data || [], 50, (u: any) => ({ ...u, expiryDate: u.expiry_date, managedBy: u.managed_by, requiresLocation: u.requires_location, payConfig: u.pay_config, hideReports: !!(u.pay_config?.hideReports ?? u.hide_reports), hideQuickAddClient: !!(u.pay_config?.hideQuickAddClient ?? u.hide_quick_add_client), watchExpiresAt: u.watch_expires_at, credentialsVersion: u.credentials_version })) as unknown as User[];
            
            const branchSettings = (settingsResult.data || []).reduce((acc: any, s: any) => {
                acc[s.id] = s.settings;
                return acc;
            }, {} as Record<string, AppSettings>);
            
            const deletedItems = await asyncMapInChunks(deletedResult.data || [], 500, (d: any) => ({ id: d.id, tableName: d.table_name, recordId: d.record_id, branchId: d.branch_id, deletedAt: d.deleted_at })) as DeletedItem[];
            const simulatedOrders = await asyncMapInChunks(simulatedOrdersResult.data || [], 500, mapSimulatedOrderRow);

            const result = {
                clients,
                loans,
                payments,
                collectionLogs,
                expenses,
                isolatedExpenses,
                users,
                branchSettings,
                deletedItems,
                simulatedOrders
            };

            // Yield thread before heavy React re-render
            await new Promise(r => setTimeout(r, 50));
            if (onDataUpdated) onDataUpdated(result, fullSync);
            
            return result;
        } catch (err: any) {
            const errString = String(err?.message || err?.error || err).toLowerCase();
            const isAbort = err.name === 'AbortError' || errString.includes('abort');
            if (!isAbort) {
                console.error('[Sync] Error en pullData:', err);
                setSyncError(`Error Descarga: ${err.message || 'Error'}`);
            } else {
                console.warn('[Sync] Descarga cancelada pacíficamente (Timeout de 120s o Aborto Manual)');
            }
            return null;
        } finally {
            if (syncTimeoutId) clearTimeout(syncTimeoutId);
            isProcessingRef.current = false;
            setIsSyncing(false);
            if (fullSync) setIsFullSyncing(false);
            // FIX BOTÓN MANUAL: Si processQueue intentó correr mientras este pull tenía el lock,
            // pendingRunRef quedó en true pero nadie lo ejecutó. Lo ejecutamos ahora.
            if (pendingRunRef.current) {
                pendingRunRef.current = false;
                const { force, fullSync: pFullSync, skipPull } = pendingParamsRef.current;
                pendingParamsRef.current = { force: false, fullSync: false, skipPull: true };
                setTimeout(() => processQueue(force, pFullSync, skipPull), 200);
            }
        }
    }, [onDataUpdated]);

    const fetchClientPhotos = useCallback(async (clientId: string): Promise<Partial<Client> | null> => {
        try {
            const { data, error } = await supabase.from('clients').select('profile_pic, house_pic, business_pic, document_pic').eq('id', clientId).single();
            if (error) throw error;
            return { profilePic: data.profile_pic, housePic: data.house_pic, businessPic: data.business_pic, documentPic: data.document_pic };
        } catch (err) { return null; }
    }, []);

    // Fase B2: Descarga bajo demanda de installments para préstamos históricos Pagados
    const fetchLoanInstallments = useCallback(async (loanId: string): Promise<any[] | null> => {
        try {
            const { data, error } = await supabase.from('loans').select('installments').eq('id', loanId).single();
            if (error) throw error;
            return Array.isArray(data?.installments) ? data.installments : [];
        } catch (err) { return null; }
    }, []);

    const processQueue = useCallback(async (force = false, fullSync = false, skipPull = false) => {
        let bgTaskId: string | null = null;
        try {
            if (typeof window !== 'undefined') {
                bgTaskId = await BackgroundTask.beforeExit(async () => {
                    console.warn('[Sync] OS ended background task.');
                    if (bgTaskId) BackgroundTask.finish({ taskId: bgTaskId });
                }).catch(() => null);
            }
        } catch (e) { }

        if (isProcessingRef.current) {
            pendingRunRef.current = true;
            pendingParamsRef.current = {
                force: force || pendingParamsRef.current.force,
                fullSync: fullSync || pendingParamsRef.current.fullSync,
                skipPull: skipPull && pendingParamsRef.current.skipPull
            };
            return;
        }
        isProcessingRef.current = true;

        const finalForce = force || pendingParamsRef.current.force;
        const finalFullSync = fullSync || pendingParamsRef.current.fullSync;
        const finalSkipPull = skipPull && pendingParamsRef.current.skipPull;

        // Reset pending params
        pendingParamsRef.current = { force: false, fullSync: false, skipPull: true };
        try {
            const online = await checkConnection();
            setIsOnline(online);
            if (!online) {
                setSyncError('Sin conexión. Reintentando pronto...');
                return;
            }

            // FIX A02: igual que pullData — cobradores nativos no tienen Supabase session.
            // El sync de la cola no debe bloquearse por esto.
            const queue = await getQueueFromForage("syncQueue"); // FIX PERF
            setQueueLength(queue.length);

            if (queue.length === 0) {
                if (finalForce || finalFullSync) {
                    // Liberar el lock ANTES de llamar pullData para que no se cancele
                    isProcessingRef.current = false;
                    setIsSyncing(false);
                    await pullData(finalFullSync);
                } else {
                    setIsSyncing(false);
                    isProcessingRef.current = false;
                }
                return;
            }

            setIsSyncing(true);
            const processedIds = new Set<string>();

            // AGRUPAR OPERACIONES POR TABLA Y TIPO PARA ENVÍO EN LOTE
            const batches: Record<string, { items: any[], table: string, isDelete: boolean, mapper: (d: any) => any }> = {
                'ADD_PROFILE': { items: [], table: 'profiles', isDelete: false, mapper: (d) => ({
                    id: d.id, name: d.name, username: d.username,
                    ...(typeof d.password === 'string' && d.password.length > 0 ? { password: d.password } : {}),
                    role: d.role, blocked: d.blocked, expiry_date: d.expiryDate || null,
                    managed_by: d.managedBy || null, profile_pic: d.profilePic, watch_expires_at: d.watchExpiresAt || null,
                    home_pic: d.homePic, home_location: d.homeLocation,
                    requires_location: d.requiresLocation, deleted_at: d.deletedAt || null,
                    pay_config: d.payConfig || null,
                    updated_at: new Date().toISOString()
                })},
                'ADD_CLIENT': { items: [], table: 'clients', isDelete: false, mapper: (d) => {
                    const { id, documentId, name, phone, secondaryPhone, address, addedBy, branchId, location, domicilioLocation, creditLimit, allowCollectorLocationUpdate, customNoPayMessage, isActive, isHidden, createdAt, updatedAt, deletedAt, capital, currentBalance, profilePic, housePic, businessPic, documentPic, raw_data, ...other } = d;
                    return {
                        id, name, document_id: documentId, phone, secondary_phone: secondaryPhone, address,
                        profile_pic: profilePic, house_pic: housePic, business_pic: businessPic, document_pic: documentPic,
                        domicilio_location: domicilioLocation, location, credit_limit: creditLimit,
                        allow_collector_location_update: allowCollectorLocationUpdate, added_by: addedBy, branch_id: branchId,
                        is_active: isActive !== undefined ? isActive : true, is_hidden: isHidden || false,
                        deleted_at: deletedAt || null, created_at: createdAt, updated_at: new Date().toISOString(),
                        capital, current_balance: currentBalance, raw_data: { ...raw_data, ...other }
                    };
                }},
                'ADD_LOAN': { items: [], table: 'loans', isDelete: false, mapper: (d) => {
                    const { id, clientId, collectorId, branchId, principal, interestRate, totalInstallments, installmentValue, totalAmount, status, createdAt, installments, frequency, isRenewal, customHolidays, deletedAt, updatedAt, totalPaid, balance, raw_data, ...other } = d;
                    return {
                        id, client_id: clientId, collector_id: collectorId, branch_id: branchId,
                        principal, interest_rate: interestRate, total_installments: totalInstallments,
                        installment_value: installmentValue, total_amount: totalAmount, status,
                        created_at: createdAt, installments, frequency, is_renewal: isRenewal || false,
                        custom_holidays: customHolidays || [], deleted_at: deletedAt || null,
                        updated_at: new Date().toISOString(), total_paid: totalPaid, balance: balance,
                        raw_data: { ...raw_data, ...other }
                    };
                }},
                'ADD_PAYMENT': { items: [], table: 'payments', isDelete: false, mapper: (d) => ({
                    id: d.id, loan_id: d.loanId, client_id: d.clientId, collector_id: d.collectorId,
                    branch_id: d.branchId, amount: d.amount, date: d.date,
                    installment_number: d.installmentNumber, location: d.location,
                    is_virtual: d.isVirtual || false, is_renewal: d.isRenewal || false,
                    deleted_at: d.deletedAt || null, updated_at: new Date().toISOString()
                })},
                'ADD_LOG': { items: [], table: 'collection_logs', isDelete: false, mapper: (d) => ({
                    id: d.id, loan_id: d.loanId, client_id: d.clientId,
                    // FIX: usar branchId (camelCase) que es como se guarda en memoria. d.branch_id era null siempre.
                    branch_id: d.branchId || d.branch_id || null,
                    recorded_by: d.recordedBy, amount: d.amount !== undefined && d.amount !== null ? d.amount : 0, type: d.type, date: d.date,
                      location: d.location, notes: d.notes, is_virtual: d.isVirtual || false, is_watched: d.isWatched || false,
                    is_renewal: d.isRenewal || false, is_opening: d.isOpening || false,
                    deleted_at: d.deletedAt || null, updated_at: new Date().toISOString()
                })},
                'ADD_EXPENSE': { items: [], table: 'expenses', isDelete: false, mapper: (d) => ({
                    id: d.id, description: d.description, amount: d.amount, category: d.category,
                    date: d.date, branch_id: d.branchId, added_by: d.addedBy,
                    updated_at: new Date().toISOString()
                })},
                'ADD_ISOLATED_EXPENSE': { items: [], table: 'isolated_expenses', isDelete: false, mapper: (d) => {
                    // Auto-heal: Si el ID es de 9 caracteres (inválido para UUID), generamos uno nuevo y válido.
                    const isValUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(d.id);
                    const safeId = isValUUID ? d.id : generateUUID();
                    return {
                        id: safeId, description: d.description, amount: d.amount, category: d.category,
                        date: d.date, branch_id: d.branchId,
                        created_at: d.created_at || new Date().toISOString(),
                        updated_at: new Date().toISOString()
                    };
                }},
                'UPDATE_SETTINGS': { items: [], table: 'branch_settings', isDelete: false, mapper: (d) => ({ id: d.branchId, settings: d.settings, updated_at: new Date().toISOString() }) },
                'DELETE_LOG': { items: [], table: 'collection_logs', isDelete: true, mapper: (d) => d },
                'DELETE_PAYMENT': { items: [], table: 'payments', isDelete: true, mapper: (d) => d },
                'DELETE_LOAN': { items: [], table: 'loans', isDelete: true, mapper: (d) => d },
                'DELETE_CLIENT': { items: [], table: 'clients', isDelete: true, mapper: (d) => d },
                'DELETE_EXPENSE': { items: [], table: 'expenses', isDelete: true, mapper: (d) => d },
                'DELETE_ISOLATED_EXPENSE': { items: [], table: 'isolated_expenses', isDelete: true, mapper: (d) => d },
                'ADD_SIMULATED_ORDER': { items: [], table: 'simulated_orders', isDelete: false, mapper: (d) => ({ id: d.id, client_id: d.clientId, client_name: d.clientName, principal: d.principal, interest_rate: d.interestRate, installments: d.installments, total_amount: d.totalAmount, installment_value: d.installmentValue, frequency: d.frequency, simulation_date: d.simulationDate, table_data: d.table, collector_id: d.collectorId || null, branch_id: d.branchId || null, created_at: d.createdAt || new Date().toISOString(), updated_at: new Date().toISOString() }) },
                'DELETE_SIMULATED_ORDER': { items: [], table: 'simulated_orders', isDelete: true, mapper: (d) => d },
                'RENEW_LOAN': { items: [], table: 'loans', isDelete: false, mapper: (d) => d },
            };

            // Clasificar la cola
            for (const item of queue) {
                if (batches[item.operation]) {
                    batches[item.operation].items.push(item);
                } else {
                    console.warn(`[Sync] Operación desconocida eliminada de la cola: ${item.operation}`);
                    processedIds.add(item._id);
                }
            }

            // FUNCIÓN HELPER PARA PROCESAR EN PARALELO (MAX N CONCURRENTES)
            const processInChunks = async (items: any[], chunkSize: number, processFn: (chunk: any[]) => Promise<void>) => {
                for (let i = 0; i < items.length; i += chunkSize) {
                    const chunk = items.slice(i, i + chunkSize);
                    await processFn(chunk);
                }
            };

            // PROCESAR POR LOTES
            for (const opKey of Object.keys(batches)) {
                const batch = batches[opKey];
                if (batch.items.length === 0) continue;

                const { table, isDelete, mapper } = batch;

                if (isDelete) {
                    // Procesar Deletes
                    for (const item of batch.items) {
                        try {
                            const { data: { session: currentSession } } = await supabase.auth.getSession();
                            if (currentSession) {
                                // AUDIT FIX: Se eliminó la inserción manual a 'deleted_items' aquí.
                                // Ahora se delega 100% al Trigger SQL en Postgres (Zero-Trust).
                            }
                            
                            // Permitir DELETE tanto para UUIDs estándar como para IDs legacy con prefijo L- o LOG-MIG-
                            const idStr = String(item.data.id || '');
                            const isValUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idStr) || idStr.startsWith('L-') || idStr.startsWith('LOG-') || idStr.startsWith('pay-');
                            if (isValUUID) {
                                const nowDel = new Date().toISOString();
                                // Primero asegurar soft-delete en la nube por si existe restricción de clave foránea (23503)
                                if (table === 'clients') {
                                    await supabase.from('loans').update({ status: 'Pagado', balance: 0, deleted_at: nowDel, updated_at: nowDel }).eq('client_id', idStr);
                                    await supabase.from('collection_logs').update({ deleted_at: nowDel, updated_at: nowDel }).eq('client_id', idStr);
                                    await supabase.from('clients').update({ deleted_at: nowDel, is_active: false, is_hidden: true, updated_at: nowDel }).eq('id', idStr);
                                } else if (table === 'loans') {
                                    await supabase.from('collection_logs').update({ deleted_at: nowDel, updated_at: nowDel }).eq('loan_id', idStr);
                                    await supabase.from('loans').update({ status: 'Pagado', balance: 0, deleted_at: nowDel, updated_at: nowDel }).eq('id', idStr);
                                } else if (table === 'collection_logs' || table === 'payments') {
                                    await supabase.from(table).update({ deleted_at: nowDel, updated_at: nowDel }).eq('id', idStr);
                                }
                                const { error } = await withTimeout(supabase.from(table).delete().eq('id', idStr), 15000);
                                if (error && error.code !== '23503') throw error;
                            } else {
                                console.log(`[Auto-Heal] Ignorando DELETE para ID inválido ${item.data.id} en ${table}. Nunca existió en BD.`);
                            }
                            
                            processedIds.add(item._id);
                            setQueueLength(prev => Math.max(0, prev - 1));
                        } catch (err) {
                            console.error(`Error de sincronización (DELETE ${table}):`, err);
                            const isTransient = isTransientNetworkOrServerError(err);
                            if (isTransient) {
                                item.transientAttempts = (item.transientAttempts || 0) + 1;
                            } else {
                                item.retryCount = (item.retryCount || 0) + 1;
                            }

                            // Persistir contadores en cola local
                            const currentQueue = await getQueueFromForage("syncQueue"); // FIX PERF
                            const indexToUpdate = currentQueue.findIndex((q: any) => q._id === item._id);
                            if (indexToUpdate !== -1) {
                                currentQueue[indexToUpdate].retryCount = item.retryCount || 0;
                                currentQueue[indexToUpdate].transientAttempts = item.transientAttempts || 0;
                                currentQueue[indexToUpdate].lastError = String(err);
                                await localforage.setItem("syncQueue", currentQueue); // FIX PERF
                            }

                            if (!isTransient && item.retryCount > 20) {
                                processedIds.add(item._id);
                                const failedItems = await getQueueFromForage("failedSyncItems"); // FIX PERF
                                failedItems.push({ ...item, lastError: String(err), fatal: true });
                                await localforage.setItem("failedSyncItems", failedItems.slice(-20)); // FIX PERF
                            }
                        }
                    }
                } else if (opKey === 'RENEW_LOAN') {
                    // Procesar Renovaciones Manualmente (Workaround para el error text = uuid de RPC)
                    for (const item of batch.items) {
                        try {
                            const d = item.data;
                            
                            // 1. Actualizar prestamos anteriores a 'Pagado'
                            if (d.previousLoanIds && d.previousLoanIds.length > 0) {
                                const { error: updateErr } = await withTimeout(supabase.from('loans')
                                    .update({ status: 'Pagado', updated_at: new Date().toISOString() })
                                    .in('id', d.previousLoanIds), 15000);
                                if (updateErr) throw updateErr;
                            }

                            // 2. Insertar nuevo préstamo
                            const { error: insertErr } = await withTimeout(supabase.from('loans').upsert({
                                id: d.newLoan.id, client_id: d.newLoan.clientId, collector_id: d.newLoan.collectorId, branch_id: d.newLoan.branchId,
                                principal: d.newLoan.principal, interest_rate: d.newLoan.interestRate, total_installments: d.newLoan.totalInstallments,
                                installment_value: d.newLoan.installmentValue, total_amount: d.newLoan.totalAmount, status: d.newLoan.status,
                                created_at: d.newLoan.createdAt, installments: d.newLoan.installments, frequency: d.newLoan.frequency, is_renewal: true,
                                custom_holidays: d.newLoan.customHolidays || [], deleted_at: d.newLoan.deletedAt || null,
                                updated_at: new Date().toISOString(), total_paid: d.newLoan.totalPaid, balance: d.newLoan.balance,
                                raw_data: d.newLoan.raw_data || {}
                            }), 15000);
                            
                            if (insertErr) throw insertErr;

                            processedIds.add(item._id);
                            setQueueLength(prev => Math.max(0, prev - 1));
                        } catch (err) {
                            console.error(`Error de sincronización (RENEW_LOAN):`, err);
                            const isTransient = isTransientNetworkOrServerError(err);
                            if (isTransient) {
                                item.transientAttempts = (item.transientAttempts || 0) + 1;
                            } else {
                                item.retryCount = (item.retryCount || 0) + 1;
                            }

                            // Aumentamos persistencia del retry sin descartar por caídas temporales de Supabase
                            const currentQueue = await getQueueFromForage("syncQueue"); // FIX PERF
                            const indexToUpdate = currentQueue.findIndex((q: any) => q._id === item._id);
                            if (indexToUpdate !== -1) {
                                currentQueue[indexToUpdate].retryCount = item.retryCount || 0;
                                currentQueue[indexToUpdate].transientAttempts = item.transientAttempts || 0;
                                currentQueue[indexToUpdate].lastError = String(err);
                                await localforage.setItem("syncQueue", currentQueue); // FIX PERF
                            }

                            if (!isTransient && item.retryCount > 20) {
                                processedIds.add(item._id);
                                const failedItems = await getQueueFromForage("failedSyncItems"); // FIX PERF
                                failedItems.push({ ...item, lastError: String(err), fatal: true });
                                await localforage.setItem("failedSyncItems", failedItems.slice(-20)); // FIX PERF
                            }
                        }
                    }
                } else {
                    // Procesar Upserts Masivos en bloques para evitar error 21000 de Supabase (Trigger limitation on single row insertions or large payload size)
                    // Configurable chunk size. Using smaller chunk (e.g. 10) prevents heavy DB locks and solves 21000 error typically caused by row-level triggers.
                    await processInChunks(batch.items, 10, async (chunkItems) => {
                        try {
                            const payload = chunkItems.map(i => mapper(i.data));
                            const { error } = await withTimeout(supabase.from(table).upsert(payload), 15000);
                            
                            if (error) {
                                // Fallback a 1 por 1 si el chunk de 10 falla
                                throw error;
                            } else {
                                chunkItems.forEach(i => {
                                    processedIds.add(i._id);
                                    setQueueLength(prev => Math.max(0, prev - 1));
                                });
                            }
                        } catch (chunkErr) {
                            // FAST-FALLBACK: Si falla el bulk, metemos 1 a 1 para salvar lo posible.
                            console.warn(`Error en Bulk Upsert (${table}). Reintentando 1 a 1... Detalle:`, chunkErr);
                            for (const item of chunkItems) {
                                try {
                                    const { error } = await withTimeout(supabase.from(table).upsert(mapper(item.data)), 15000);
                                    if (error) throw error;
                                    processedIds.add(item._id);
                                    setQueueLength(prev => Math.max(0, prev - 1));
                                } catch (singleErr) {
                                    if (table === 'simulated_orders') {
                                        console.error('Error Sync Pedidos:', singleErr);
                                    } else {
                                        console.error(`Error de sincronización individual en ${table}:`, singleErr);
                                    }
                                    const isTransient = isTransientNetworkOrServerError(singleErr);
                                    if (isTransient) {
                                        item.transientAttempts = (item.transientAttempts || 0) + 1;
                                    } else {
                                        item.retryCount = (item.retryCount || 0) + 1;
                                    }

                                    // update local storage so retry count persists
                                    const currentQueue = await getQueueFromForage("syncQueue"); // FIX PERF
                                    const indexToUpdate = currentQueue.findIndex((q: any) => q._id === item._id);
                                    if (indexToUpdate !== -1) {
                                        currentQueue[indexToUpdate].retryCount = item.retryCount || 0;
                                        currentQueue[indexToUpdate].transientAttempts = item.transientAttempts || 0;
                                        currentQueue[indexToUpdate].lastError = String(singleErr);
                                        await localforage.setItem("syncQueue", currentQueue); // FIX PERF
                                    }

                                    const isFatalError = singleErr?.code === '23503' || String(singleErr).includes('23503') || String(singleErr).includes('409');
                                    if (!isTransient && (item.retryCount > 20 || isFatalError)) {
                                        // Nunca expulsar de syncQueue por caída de red/Supabase (5xx/timeout).
                                        processedIds.add(item._id);
                                        const failedItems = await getQueueFromForage("failedSyncItems"); // FIX PERF
                                        failedItems.push({ ...item, lastError: String(singleErr), fatal: true });
                                        await localforage.setItem("failedSyncItems", failedItems.slice(-50)); // FIX PERF
                                    }
                                }
                            }
                        }
                    });
                }
            }

            const freshQueue = await getQueueFromForage("syncQueue"); // FIX PERF
            const remainingQueue = freshQueue.filter((q: any) => !processedIds.has(q._id));
            await localforage.setItem("syncQueue", remainingQueue); // FIX PERF
            setQueueLength(remainingQueue.length);

            if (remainingQueue.length > 0) {
                // EXPONENTIAL BACKOFF: calcular el delay basado en retryCount o transientAttempts
                const maxRetry = remainingQueue.reduce((max: number, item: any) => Math.max(max, item.retryCount || 0, item.transientAttempts || 0), 0);
                const backoffMs = Math.min(Math.pow(2, maxRetry) * 1000, 60000);
                console.log(`[Sync] Backoff: ${remainingQueue.length} pendientes. Reintentando en ${backoffMs / 1000}s (retry #${maxRetry})`);
                setSyncError(`Pendientes: ${remainingQueue.length}. Reintentando en ${Math.round(backoffMs / 1000)}s...`);
                setTimeout(() => processQueue(true, finalFullSync, finalSkipPull), backoffMs);
            } else {
                setSyncError(null);
                if (!finalSkipPull) pullData(finalFullSync);
            }
        } catch (err) { 
            setSyncError("Error sincronización."); 
        } finally {
            isProcessingRef.current = false;
            
            if (pendingRunRef.current) {
                pendingRunRef.current = false;
                setTimeout(() => processQueue(false, false, false), 100);
            } else {
                setIsSyncing(false);
            }

            if (bgTaskId) {
                try { BackgroundTask.finish({ taskId: bgTaskId }); } catch(e) {}
            }
        }
    }, [pullData]);

    const addToQueue = useCallback((operation: string, data: any): Promise<void> => { // FIX PERF + RACE COND
        const p = queueLock.then(async () => {
            let queue = await getQueueFromForage("syncQueue"); // FIX PERF

            if (operation === 'UPDATE_SETTINGS') {
                queue = queue.filter((item: any) => item.operation !== 'UPDATE_SETTINGS' || item.data.branchId !== data.branchId);
            }

            if (data && data.id) {
                const isDuplicate = queue.some((item: any) => item.operation === operation && item.data.id === data.id);
                if (isDuplicate) return;
            }

            if (operation === 'ADD_LOG') {
                const isDuplicate = queue.some((item: any) =>
                    item.operation === 'ADD_LOG' && item.data.loanId === data.loanId &&
                    item.data.amount === data.amount && item.data.type === data.type &&
                    (Date.now() - item.timestamp < 3000)
                );
                if (isDuplicate) return;
            }

            const _id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 10) + Date.now().toString(36);
            queue.push({ _id, operation, data, timestamp: Date.now(), retryCount: 0 });
            await localforage.setItem("syncQueue", queue); // FIX PERF
            setQueueLength(queue.length);

            processQueue();
        });
        queueLock = p.catch(e => console.error('[Sync] Queue Lock Error:', e)) as Promise<void>;
        return p;
    }, [processQueue]);

    const addToQueueBulk = useCallback((items: { operation: string, data: any }[]): Promise<void> => { // FIX PERF + RACE COND
        if (items.length === 0) return Promise.resolve();
        const p = queueLock.then(async () => {
            let queue = await getQueueFromForage("syncQueue"); // FIX PERF
            
            const now = Date.now();
            const newItems = items.map(item => ({
                _id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 10) + Date.now().toString(36) + Math.random().toString(36).substring(2, 6),
                operation: item.operation,
                data: item.data,
                timestamp: now,
                retryCount: 0
            }));

            queue = [...queue, ...newItems];
            await localforage.setItem("syncQueue", queue); // FIX PERF
            setQueueLength(queue.length);
        });
        queueLock = p.catch(e => console.error('[Sync] Queue Lock Bulk Error:', e)) as Promise<void>;
        return p;
    }, []);

    const forceSync = useCallback(() => processQueue(true), [processQueue]);
    const forceFullSync = useCallback(() => processQueue(true, true), [processQueue]);

    const pushClient = useCallback(async (client: Client): Promise<boolean> => { addToQueue('ADD_CLIENT', client); return true; }, [addToQueue]);
    const pushLoan = useCallback(async (loan: Loan): Promise<boolean> => { addToQueue('ADD_LOAN', loan); return true; }, [addToQueue]);
    const pushPayment = useCallback(async (payment: PaymentRecord): Promise<boolean> => { addToQueue('ADD_PAYMENT', payment); return true; }, [addToQueue]);
    const pushLog = useCallback(async (log: CollectionLog): Promise<boolean> => { addToQueue('ADD_LOG', log); return true; }, [addToQueue]);
    const pushUser = useCallback(async (user: User): Promise<boolean> => { addToQueue('ADD_PROFILE', user); return true; }, [addToQueue]);
    const pushRenewal = useCallback(async (newLoan: Loan, previousLoanIds: string[]): Promise<boolean> => {
        addToQueue('RENEW_LOAN', { newLoan, previousLoanIds });
        return true;
    }, [addToQueue]);

    const pushSettings = useCallback(async (branchId: string, settings: AppSettings): Promise<boolean> => {
        addToQueue('UPDATE_SETTINGS', { branchId, settings });
        return true;
    }, [addToQueue]);

    const pushBulk = useCallback(async (clients: Client[], loans: Loan[], payments: PaymentRecord[], logs: CollectionLog[]): Promise<boolean> => {
        const items = [
            ...clients.map(c => ({ operation: 'ADD_CLIENT', data: c })),
            ...loans.map(l => ({ operation: 'ADD_LOAN', data: l })),
            ...payments.map(p => ({ operation: 'ADD_PAYMENT', data: p })),
            ...logs.map(l => ({ operation: 'ADD_LOG', data: l }))
        ];
        addToQueueBulk(items);
        return true;
    }, [addToQueueBulk]);

    const deleteRemoteLog = useCallback(async (logId: string) => addToQueue('DELETE_LOG', { id: logId }), [addToQueue]);
    const deleteRemotePayment = useCallback(async (paymentId: string) => addToQueue('DELETE_PAYMENT', { id: paymentId }), [addToQueue]);
    const deleteRemoteLoan = useCallback(async (loanId: string) => addToQueue('DELETE_LOAN', { id: loanId }), [addToQueue]);
    const deleteRemoteClient = useCallback(async (clientId: string) => addToQueue('DELETE_CLIENT', { id: clientId }), [addToQueue]);
    const clearQueue = useCallback(async () => { await localforage.removeItem("syncQueue"); /* FIX PERF */ setSyncError(null); setIsSyncing(false); }, []);

    return {
        isSyncing, isFullSyncing, syncError, showSuccess, successMessage, setSuccessMessage, isOnline,
        processQueue, forceSync, forceFullSync, pullData, pushClient, pushLoan, pushPayment, pushLog,
        pushUser, pushSettings, pushBulk, pushRenewal, clearQueue, deleteRemoteLoan, deleteRemoteLog, deleteRemotePayment,
        deleteRemoteClient, fetchClientPhotos, fetchLoanInstallments, supabase, queueLength, addToQueue, addToQueueBulk, lastErrors, setLastErrors
    };
};
















