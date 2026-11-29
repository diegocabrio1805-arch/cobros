import localforage from 'localforage';

localforage.config({
    name: 'PrestamasterV2',
    storeName: 'prestamaster_data',
    description: 'Datos offline de la aplicación incluyendo base64 de imagenes'
});

// Aislamiento Multi-Usuario
let currentPrefix = '';

// Claves que JAMÁS llevarán prefijo (son compartidas por todos los usuarios del dispositivo)
const GLOBAL_KEYS = ['syncQueue', 'failedSyncItems', 'NATIVE_CURRENT_USER'];

// Fase B1: Separación de prestamaster_v3 por tabla en IndexedDB para evitar reescribir
// toda la cartera en disco cada vez que se registra 1 cobro o se edita 1 cliente.
const SPLIT_STATE_KEY = 'prestamaster_v3';
const SPLIT_PARTS = {
    meta: 'pm_v4_meta',
    clients: 'pm_v4_clients',
    loans: 'pm_v4_loans',
    collectionLogs: 'pm_v4_collectionLogs',
} as const;

interface SplitCacheSnapshot {
    clients?: any;
    loans?: any;
    collectionLogs?: any;
    metaSignature?: string;
}

const lastSavedByTenant = new Map<string, SplitCacheSnapshot>();

const buildMetaPayload = (stateObj: any) => {
    const { clients, loans, collectionLogs, payments, ...meta } = stateObj || {};
    return { ...meta, payments: [] };
};

const computeMetaSignature = (meta: any): string => {
    try {
        return JSON.stringify(meta);
    } catch {
        return String(Date.now());
    }
};

export const StorageService = {
    setTenantId(userId: string) {
        currentPrefix = userId ? `${userId}_` : '';
    },

    getTenantId() {
        return currentPrefix;
    },

    _getPrefixedKey(key: string): string {
        if (GLOBAL_KEYS.includes(key)) {
            return key; 
        }
        return `${currentPrefix}${key}`;
    },

    getSyncKey(key: string): string {
        if (currentPrefix === '') {
            console.warn(`[StorageService] Alerta: getSyncKey llamado para ${key} con tenant vacío.`);
        }
        return `${currentPrefix}${key}`;
    },

    async getItem<T>(key: string): Promise<T | null> {
        try {
            if (key === SPLIT_STATE_KEY) {
                const metaKey = this._getPrefixedKey(SPLIT_PARTS.meta);
                const clientsKey = this._getPrefixedKey(SPLIT_PARTS.clients);
                const loansKey = this._getPrefixedKey(SPLIT_PARTS.loans);
                const logsKey = this._getPrefixedKey(SPLIT_PARTS.collectionLogs);

                const [meta, clients, loans, collectionLogs] = await Promise.all([
                    localforage.getItem<any>(metaKey),
                    localforage.getItem<any>(clientsKey),
                    localforage.getItem<any>(loansKey),
                    localforage.getItem<any>(logsKey),
                ]);

                if (meta && typeof meta === 'object') {
                    const assembled = {
                        ...meta,
                        clients: Array.isArray(clients) ? clients : [],
                        loans: Array.isArray(loans) ? loans : [],
                        collectionLogs: Array.isArray(collectionLogs) ? collectionLogs : [],
                        payments: [],
                    };
                    lastSavedByTenant.set(currentPrefix, {
                        clients: assembled.clients,
                        loans: assembled.loans,
                        collectionLogs: assembled.collectionLogs,
                        metaSignature: computeMetaSignature(meta),
                    });
                    return assembled as T;
                }

                // Migración transparente desde formato monolítico legacy prestamaster_v3
                const legacyKey = this._getPrefixedKey(SPLIT_STATE_KEY);
                const legacyRaw = await localforage.getItem<any>(legacyKey);
                if (!legacyRaw) return null;
                const parsed = typeof legacyRaw === 'string' ? JSON.parse(legacyRaw) : legacyRaw;
                if (parsed && typeof parsed === 'object' && currentPrefix !== '') {
                    // Migrar en segundo plano sin bloquear el arranque
                    this.setItem(SPLIT_STATE_KEY, parsed)
                        .then(() => localforage.removeItem(legacyKey))
                        .catch(() => {});
                }
                return parsed as T;
            }

            const finalKey = this._getPrefixedKey(key);
            const data = await localforage.getItem<any>(finalKey);
            if (typeof data === 'string') {
                return JSON.parse(data) as T;
            }
            return data as T;
        } catch (e) {
            console.error(`Error loading ${key} from localforage:`, e);
            return null;
        }
    },

    async setItem(key: string, value: any): Promise<void> {
        try {
            // BLOQUEO ESTRÍCTO DE ESCRITURAS SIN TENANT
            if (currentPrefix === '' && !GLOBAL_KEYS.includes(key)) {
                console.error(`[StorageService] 🛑 BLOQUEO DE SEGURIDAD: Intento de guardar '${key}' sin un tenantId activo. Operación abortada para evitar contaminación global.`);
                return; // Cortocircuito absoluto
            }

            if (key === SPLIT_STATE_KEY && value && typeof value === 'object') {
                const prev = lastSavedByTenant.get(currentPrefix) || {};
                const writes: Promise<any>[] = [];

                const nextClients = Array.isArray(value.clients) ? value.clients : [];
                const nextLoans = Array.isArray(value.loans) ? value.loans : [];
                const nextLogs = Array.isArray(value.collectionLogs) ? value.collectionLogs : [];
                const nextMeta = buildMetaPayload(value);
                const nextMetaSig = computeMetaSignature(nextMeta);

                if (prev.clients !== nextClients) {
                    writes.push(localforage.setItem(this._getPrefixedKey(SPLIT_PARTS.clients), nextClients));
                }
                if (prev.loans !== nextLoans) {
                    writes.push(localforage.setItem(this._getPrefixedKey(SPLIT_PARTS.loans), nextLoans));
                }
                if (prev.collectionLogs !== nextLogs) {
                    writes.push(localforage.setItem(this._getPrefixedKey(SPLIT_PARTS.collectionLogs), nextLogs));
                }
                if (prev.metaSignature !== nextMetaSig) {
                    writes.push(localforage.setItem(this._getPrefixedKey(SPLIT_PARTS.meta), nextMeta));
                }

                if (writes.length > 0) {
                    await Promise.all(writes);
                    lastSavedByTenant.set(currentPrefix, {
                        clients: nextClients,
                        loans: nextLoans,
                        collectionLogs: nextLogs,
                        metaSignature: nextMetaSig,
                    });
                }
                return;
            }

            const finalKey = this._getPrefixedKey(key);
            await localforage.setItem(finalKey, value);
        } catch (e) {
            console.error(`Error saving ${key} to localforage:`, e);
            if (e instanceof Error && e.name === 'QuotaExceededError') {
                console.warn("CRITICAL: DISPOSITIVO SIN ESPACIO INCLUSO EN INDEXEDDB!");
            }
        }
    },

    async removeItem(key: string): Promise<void> {
        try {
            if (key === SPLIT_STATE_KEY) {
                lastSavedByTenant.delete(currentPrefix);
                await Promise.all([
                    localforage.removeItem(this._getPrefixedKey(SPLIT_STATE_KEY)),
                    localforage.removeItem(this._getPrefixedKey(SPLIT_PARTS.meta)),
                    localforage.removeItem(this._getPrefixedKey(SPLIT_PARTS.clients)),
                    localforage.removeItem(this._getPrefixedKey(SPLIT_PARTS.loans)),
                    localforage.removeItem(this._getPrefixedKey(SPLIT_PARTS.collectionLogs)),
                ]);
                return;
            }
            const finalKey = this._getPrefixedKey(key);
            await localforage.removeItem(finalKey);
        } catch (e) {
            console.error(`Error removing ${key} from localforage:`, e);
        }
    },

    // Garbage Collector Blindado
    async cleanupOldTenants(activeTenantIds: string[]): Promise<void> {
        try {
            const keys = await localforage.keys();
            const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

            for (const k of keys) {
                // 1. Ignorar explícitamente las claves globales
                if (GLOBAL_KEYS.includes(k)) continue;

                // 2. Extraer prefijo
                const parts = k.split('_');
                const possiblePrefix = parts[0];

                // 3. Evaluar si es una clave huérfana de un usuario (debe coincidir con formato UUID exacto)
                if (possiblePrefix && uuidRegex.test(possiblePrefix)) {
                    // Si el UUID no está en la lista de activos, eliminar la caché de ESE usuario
                    if (!activeTenantIds.includes(possiblePrefix)) {
                        // SEGURIDAD: Solo borrar claves de inquilino conocidas, ignorar futuras
                        const suffix = parts.slice(1).join('_');
                        const knownSuffixes = [
                            'prestamaster_v3',
                            'pm_v4_meta',
                            'pm_v4_clients',
                            'pm_v4_loans',
                            'pm_v4_collectionLogs',
                            'last_sync_timestamp_v8',
                            'last_sync_timestamp_v9',
                        ];
                        
                        if (knownSuffixes.includes(suffix)) {
                            console.log(`[StorageService GC] Eliminando caché antigua del tenant inactivo: ${k}`);
                            await localforage.removeItem(k);
                        }
                    }
                }
                // Si la clave no tiene prefijo UUID válido (ej. viejos 'prestamaster_v3'), se IGNORA INTACTA.
            }
        } catch (e) {
            console.warn("Error durante garbage collection de localforage:", e);
        }
    }
};
