// bluetoothPrinterService.ts
// Servicio Híbrido Optimizado: Soporta Plugin Nativo (Cordova/Capacitor) y Web Bluetooth API
// v2 - Conexión estable multi-sesión: funciona correctamente aunque un cobrador
//      inicie sesión en dos usuarios distintos desde el mismo celular.

let connectedDevice: any = null;
let printerCharacteristic: any = null;
let isNativeConnection = false;
let isCurrentlyPrinting = false;
let activeConnectPromise: Promise<boolean> | null = null;
let activeConnectAddress: string | null = null;
let activeConnectIsSilent = false;
let manualOperationActive = false;
let consecutiveKeeperFails = 0;
let nextKeeperRetryAt = 0;
let connectionKeeperInterval: any = null; // Interval ID for keep-alive
// Listener de estado de la app (Capacitor) — guardamos referencia para poder removerla al reiniciar
let appStateListenerHandle: any = null;

export const setManualBluetoothMode = (active: boolean) => {
    manualOperationActive = active;
    if (!active) {
        nextKeeperRetryAt = 0;
    }
};

const withTimeout = <T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> =>
    Promise.race([
        promise,
        new Promise<T>(resolve => setTimeout(() => resolve(fallback), ms))
    ]);

// Cola de tickets pendientes: Si la impresora estaba apagada, se imprimen al reconectar
const pendingPrintQueue: { text: string; timestamp: number }[] = [];
const MAX_PENDING_QUEUE = 10; // Máximo de tickets guardados en memoria

// Claves para persistencia
const PRINTER_STORAGE_KEY = 'saved_printer_address';
const PRINTER_MODE_STORAGE_KEY = 'saved_printer_connect_mode';

// Configuración OPTIMIZADA
const CHUNK_SIZE = 128; // Reducido de 200 para mayor compatibilidad con impresoras baratas
const CHUNK_DELAY = 30; // Aumentado (antes 25ms) para dar más tiempo de procesamiento al hardware
const CONNECTION_RETRIES = 2; // Rápido: evita esperas de 30-40s al conectar desde Opciones
const RETRY_DELAY = 250;
const CONNECT_ATTEMPT_TIMEOUT_MS = 4500;
const KEEPER_INTERVAL_MS = 5000; // Intervalo base de ping cuando está conectada

// Helper seguro para obtener la referencia al plugin
const getBluetoothSerial = (): any => {
    // @ts-ignore
    return window.BluetoothSerial || window.bluetoothSerial || (window.cordova ? (window.cordova.plugins && window.cordova.plugins.BluetoothSerial) : null);
};

// Helper para esperar al plugin con timeout
const waitForPlugin = async (): Promise<boolean> => {
    let attempts = 0;
    while (attempts < 20) { // 2 segundos
        if (getBluetoothSerial()) return true;
        await new Promise(r => setTimeout(r, 100));
        attempts++;
    }
    return !!getBluetoothSerial();
};

// Utility: Espera asíncrona
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// 1. Verificar estado y activar Bluetooth
export const checkBluetoothEnabled = async (): Promise<boolean> => {
    try {
        if (!getBluetoothSerial()) await waitForPlugin();
        const bs = getBluetoothSerial();
        if (!bs) return false;

        return await withTimeout(
            new Promise<boolean>((resolve) => {
                try {
                    bs.isEnabled(
                        () => resolve(true),
                        () => resolve(false)
                    );
                } catch {
                    resolve(false);
                }
            }),
            2000,
            false
        );
    } catch (e) {
        console.warn("Exception checkBluetoothEnabled:", e);
        return false;
    }
};

export const enableBluetooth = async (): Promise<boolean> => {
    try {
        if (!getBluetoothSerial()) await waitForPlugin();
        const bs = getBluetoothSerial();
        if (!bs) return false;

        return await withTimeout(
            new Promise<boolean>((resolve) => {
                try {
                    bs.enable(
                        () => resolve(true),
                        () => resolve(false)
                    );
                } catch {
                    resolve(false);
                }
            }),
            8000,
            false
        );
    } catch (e) {
        console.warn("Exception enableBluetooth:", e);
        return false;
    }
};

// 2. Listar dispositivos pareados (Solo Nativo)
export const listBondedDevices = async (): Promise<any[]> => {
    try {
        if (!getBluetoothSerial()) await waitForPlugin();
        const bs = getBluetoothSerial();
        if (!bs) return [];

        return await withTimeout(
            new Promise<any[]>((resolve, reject) => {
                try {
                    bs.list(
                        (devices: any[]) => resolve(Array.isArray(devices) ? devices : []),
                        (err: any) => reject(err)
                    );
                } catch (err) {
                    reject(err);
                }
            }),
            4000,
            []
        );
    } catch (e) {
        console.warn("Exception listBondedDevices:", e);
        return [];
    }
};

// 3. Conexión Genérica Robusta (Prioriza Insecure en impresoras térmicas ESC/POS para conectar en <1s)
const attemptNativeConnection = async (address: string, attemptNumber = 1, silent = false): Promise<boolean> => {
    try {
        const bs = getBluetoothSerial();
        if (!bs) return false;

        const hasInsecure = typeof bs.connectInsecure === 'function';
        const savedMode = localStorage.getItem(`${PRINTER_MODE_STORAGE_KEY}_${address}`);
        // Por defecto intentar Insecure primero (las térmicas SPP suelen colgar 4-6s en Secure antes de fallar)
        const tryInsecureFirst = hasInsecure && savedMode !== 'secure';

        const tryConnect = (mode: 'insecure' | 'secure'): Promise<boolean> => {
            return new Promise<boolean>((resolve) => {
                let settled = false;
                const finish = (ok: boolean) => {
                    if (settled) return;
                    settled = true;
                    resolve(ok);
                };

                const fn = mode === 'insecure' ? bs.connectInsecure : bs.connect;
                if (typeof fn !== 'function') {
                    finish(false);
                    return;
                }

                if (!silent) console.log(`[Bluetooth] Attempt ${attemptNumber} (${mode}) to ${address}...`);
                try {
                    fn.call(
                        bs,
                        address,
                        () => {
                            if (!silent) console.log(`[Bluetooth] ✓ ${mode} connection successful`);
                            isNativeConnection = true;
                            connectedDevice = { address };
                            consecutiveKeeperFails = 0;
                            nextKeeperRetryAt = 0;
                            localStorage.setItem(PRINTER_STORAGE_KEY, address);
                            localStorage.setItem(`${PRINTER_MODE_STORAGE_KEY}_${address}`, mode);
                            finish(true);
                        },
                        (err: any) => {
                            if (!silent) console.warn(`[Bluetooth] ${mode} failed:`, err?.message || err);
                            finish(false);
                        }
                    );
                } catch (e) {
                    console.warn(`[Bluetooth] Exception in ${mode} connect:`, e);
                    finish(false);
                }
            });
        };

        const primaryMode: 'insecure' | 'secure' = tryInsecureFirst ? 'insecure' : 'secure';
        const fallbackMode: 'insecure' | 'secure' | null = hasInsecure
            ? (primaryMode === 'insecure' ? 'secure' : 'insecure')
            : null;

        return await withTimeout(
            (async () => {
                if (await tryConnect(primaryMode)) return true;
                if (fallbackMode && await tryConnect(fallbackMode)) return true;
                return false;
            })(),
            CONNECT_ATTEMPT_TIMEOUT_MS,
            false
        );
    } catch (e) {
        console.warn(`[Bluetooth] Exception in attemptNativeConnection ${attemptNumber}:`, e);
        return false;
    }
};

export const connectToPrinter = async (
    addressOrId?: string,
    forceReconnect = false,
    silent = false,
    maxRetries = CONNECTION_RETRIES
): Promise<boolean> => {
    const savedAddress = localStorage.getItem(PRINTER_STORAGE_KEY);
    const targetAddress = addressOrId || savedAddress;

    // Evitar llamadas concurrentes a bs.connect() que pueden crashear el hilo nativo en Android
    if (activeConnectPromise) {
        // Si es una reconexión silenciosa en segundo plano, no acumular ni bloquear
        if (silent) {
            return activeConnectAddress === targetAddress ? activeConnectPromise : false;
        }
        // Si ya hay una conexión activa exactamente al mismo destino y sin forzar, esperar esa misma
        if (!forceReconnect && activeConnectAddress === targetAddress) {
            return activeConnectPromise;
        }
        // Si el usuario tocó manualmente otra impresora mientras el keeper silencioso intentaba conectar,
        // esperar brevemente a que libere el socket nativo y luego conectar a la impresora elegida.
        if (activeConnectIsSilent) {
            await withTimeout(activeConnectPromise, 1500, false);
        } else {
            return activeConnectPromise;
        }
    }

    const run = async (): Promise<boolean> => {
        // A. Intento Nativo con Retries
        const bsImmediate = getBluetoothSerial();

        if (bsImmediate || (addressOrId && await waitForPlugin())) {
            const bs = getBluetoothSerial();
            if (!bs) return false;

            if (!targetAddress) {
                if (!silent) console.log("No address provided and none saved.");
                return false;
            }

            try {
                // Verificar que Bluetooth esté encendido antes de tocar sockets nativos
                const btEnabled = await withTimeout(
                    new Promise<boolean>(r => {
                        try {
                            bs.isEnabled(() => r(true), () => r(false));
                        } catch {
                            r(false);
                        }
                    }),
                    1200,
                    false
                );
                if (!btEnabled) {
                    if (!silent) console.log('[Bluetooth] Adaptador Bluetooth apagado o sin permiso.');
                    return false;
                }

                const isSwitchingDevice = !!(connectedDevice?.address && connectedDevice.address !== targetAddress);

                // FAST PATH: Verificar si ya está conectado al MISMO dispositivo
                if (!forceReconnect && !isSwitchingDevice) {
                    const isConnectedNow = await withTimeout(
                        new Promise<boolean>(r => {
                            try {
                                bs.isConnected(() => r(true), () => r(false));
                            } catch {
                                r(false);
                            }
                        }),
                        1000,
                        false
                    );
                    if (isConnectedNow) {
                        if (!silent) console.log('[Bluetooth] Fast Path: Already connected');
                        isNativeConnection = true;
                        connectedDevice = { address: targetAddress };
                        consecutiveKeeperFails = 0;
                        nextKeeperRetryAt = 0;
                        return true;
                    }
                }

                // Solo desconectar si forzamos reconexión o estamos cambiando a otra impresora
                if (forceReconnect || isSwitchingDevice) {
                    const wasConnected = await withTimeout(
                        new Promise<boolean>(r => {
                            try {
                                bs.isConnected(() => r(true), () => r(false));
                            } catch {
                                r(false);
                            }
                        }),
                        800,
                        false
                    );
                    if (wasConnected) {
                        try {
                            await withTimeout(
                                new Promise<void>(r => {
                                    try {
                                        bs.disconnect(() => r(), () => r());
                                    } catch {
                                        r();
                                    }
                                }),
                                1000,
                                undefined
                            );
                            await sleep(150);
                        } catch (e) {
                            if (!silent) console.log('[Bluetooth] No previous connection to clear');
                        }
                    }
                }

                // Intentar conectar con retries optimizados
                if (!silent) console.log(`[Bluetooth] Starting connection to ${targetAddress}...`);
                const attempts = Math.max(1, maxRetries);
                for (let i = 0; i < attempts; i++) {
                    const success = await attemptNativeConnection(targetAddress, i + 1, silent);
                    if (success) {
                        await sleep(100);
                        return true;
                    }
                    if (i < attempts - 1) {
                        const delay = RETRY_DELAY * (i + 1);
                        if (!silent) console.log(`[Bluetooth] Waiting ${delay}ms before retry...`);
                        await sleep(delay);
                    }
                }
                return false;
            } catch (err) {
                if (!silent) console.warn("[Bluetooth] Exception in connectToPrinter:", err);
                return false;
            }
        }

        // B. Fallback Web Bluetooth (si no hay plugin y el usuario invocó conexión manual)
        if (!('bluetooth' in navigator) || silent) return false;

        try {
            const optionalServices = [
                '000018f0-0000-1000-8000-00805f9b34fb',
                'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
                '49535343-fe7d-4ae5-8fa9-9fafd205e455'
            ];
            // @ts-ignore
            const device = await navigator.bluetooth.requestDevice({
                acceptAllDevices: true,
                optionalServices: optionalServices
            });
            const server = await device.gatt.connect();

            let service;
            let characteristics = [];
            for (const uuid of optionalServices) {
                try {
                    service = await server.getPrimaryService(uuid);
                    characteristics = await service.getCharacteristics();
                    if (characteristics.length > 0) break;
                } catch (e) {
                    // Ignore and try next service
                }
            }

            if (characteristics.length === 0) {
                return false;
            }

            printerCharacteristic = characteristics[0];
            connectedDevice = device;
            isNativeConnection = false;
            return true;
        } catch (e) {
            return false;
        }
    };

    activeConnectAddress = targetAddress || null;
    activeConnectIsSilent = silent;
    activeConnectPromise = run().finally(() => {
        activeConnectPromise = null;
        activeConnectAddress = null;
        activeConnectIsSilent = false;
    });
    return activeConnectPromise;
};


// 4. COLA DE IMPRESIÓN PENDIENTE
// Permite que los tickets de cobros se impriman automáticamente al encender la impresora.
export const queuePrintJob = (rawText: string): void => {
    if (pendingPrintQueue.length >= MAX_PENDING_QUEUE) {
        pendingPrintQueue.shift(); // Eliminar el más antiguo si la cola está llena
    }
    pendingPrintQueue.push({ text: rawText, timestamp: Date.now() });
    console.log(`[BT Queue] Ticket encolado. Cola actual: ${pendingPrintQueue.length}`);
};

const drainPrintQueue = async (): Promise<void> => {
    if (pendingPrintQueue.length === 0) return;
    console.log(`[BT Queue] Procesando ${pendingPrintQueue.length} ticket(s) pendiente(s)...`);
    while (pendingPrintQueue.length > 0) {
        const job = pendingPrintQueue.shift()!;
        // Ignorar tickets de más de 4 horas
        if (Date.now() - job.timestamp > 4 * 60 * 60 * 1000) {
            console.log('[BT Queue] Ticket expirado, descartando.');
            continue;
        }
        const success = await printText(job.text);
        if (!success) {
            // Re-encolar al frente si falló
            pendingPrintQueue.unshift(job);
            console.warn('[BT Queue] Fallo al imprimir, reintentando en el próximo ciclo del keeper.');
            break;
        }
        console.log('[BT Queue] Ticket impreso exitosamente.');
        await sleep(500); // Pequeña pausa entre tickets
    }
};

// 5. Función de Impresión Robusta con Chunking Rápido
export const printText = async (rawText: string, retryCount = 0): Promise<boolean> => {
    const savedAddress = localStorage.getItem(PRINTER_STORAGE_KEY);
    // Guardia rápida: si no hay impresora guardada ni Web Bluetooth conectado, no tocar sockets nativos
    if (!savedAddress && !(connectedDevice && connectedDevice.gatt?.connected)) {
        return false;
    }

    if (isCurrentlyPrinting && retryCount === 0) {
        console.warn("[Bluetooth] Impresora ocupada. Encolando ticket para imprimir secuencialmente.");
        queuePrintJob(rawText);
        return true; // Retornamos true porque el trabajo está asegurado en la cola
    }

    isCurrentlyPrinting = true;
    const bs = getBluetoothSerial();

    // Asegurar conexión antes de imprimir (1 intento rápido al cobrar; si falla se encola para el keeper)
    const connected = await isPrinterConnected();
    if (!connected) {
        console.log("Printer not connected. Attempting fast connection...");
        const reconnected = await connectToPrinter(undefined, false, true, 1);
        if (!reconnected) {
            // Encolar el trabajo para cuando la impresora se encienda
            if (retryCount === 0) {
                console.log('[BT Queue] Impresora no disponible. Encolando ticket para imprimir al encender.');
                queuePrintJob(rawText);
            }
            isCurrentlyPrinting = false;
            return false;
        }
    }

    // --- WAKE UP COMMAND ---
    // Enviamos un byte Nulo para "despertar" el bus de datos antes del contenido real
    try {
        if (isNativeConnection && bs) {
            await new Promise<void>((r) => bs.write('\0', () => r(), () => r()));
            await sleep(100); 
        }
    } catch (e) {
        console.warn("Wake up failed, proceeding anyway...");
    }

    // Definición de Comandos ESC/POS
    const ESC = '\x1B';
    const GS = '\x1D';
    const CMD_BOLD_ON = ESC + 'E' + '\x01';
    const CMD_BOLD_OFF = ESC + 'E' + '\x00';
    const CMD_SIZE_LARGE = GS + '!' + '\x11'; // Doble ancho y alto
    const CMD_SIZE_MEDIUM = GS + '!' + '\x01'; // Doble alto, ancho normal
    const CMD_SIZE_NORMAL = GS + '!' + '\x00';

    // --- MARGIN LOGIC ---
    const getPrintMargin = (): number => {
        const saved = localStorage.getItem('printer_margin_bottom');
        const val = saved ? parseInt(saved, 10) : 2; // Default to 2 lines if not set (matches Settings default)
        return isNaN(val) ? 2 : val;
    };
    const marginLines = getPrintMargin();
    const marginText = '\n'.repeat(marginLines);

    // Append margin to the raw text (Feed paper)
    const finalText = rawText + marginText;

    // Normalizar texto y parsear etiquetas
    const parts = finalText.split(/(<B[01]>|<GS[012]>)/);

    const sendChunk = async (chunk: string): Promise<void> => {
        if (chunk === '<B1>') return bs ? bs.write(CMD_BOLD_ON) : printerCharacteristic.writeValue(new Uint8Array([0x1B, 0x45, 0x01]));
        if (chunk === '<B0>') return bs ? bs.write(CMD_BOLD_OFF) : printerCharacteristic.writeValue(new Uint8Array([0x1B, 0x45, 0x00]));
        if (chunk === '<GS1>') return bs ? bs.write(CMD_SIZE_LARGE) : printerCharacteristic.writeValue(new Uint8Array([0x1D, 0x21, 0x11]));
        if (chunk === '<GS2>') return bs ? bs.write(CMD_SIZE_MEDIUM) : printerCharacteristic.writeValue(new Uint8Array([0x1D, 0x21, 0x01]));
        if (chunk === '<GS0>') return bs ? bs.write(CMD_SIZE_NORMAL) : printerCharacteristic.writeValue(new Uint8Array([0x1D, 0x21, 0x00]));

        // Filtro para impresoras térmicas:
        // Las impresoras térmicas ESC/POS económicas no soportan Unicode y usan páginas de código limitadas.
        // Reemplazamos los símbolos de moneda Unicode por texto plano que la impresora pueda imprimir,
        // evitando que imprima caracteres basura como un '²' al recibir bytes UTF-8 no soportados.
        const safeText = chunk
            .replace(/₲/g, 'Gs.') // Guaraní
            .replace(/₡/g, 'C.')  // Colón
            .replace(/€/g, 'EUR') // Euro
            .replace(/£/g, 'GBP'); // Libra

        const cleanText = safeText.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        if (isNativeConnection && bs) {
            // Optimización: Enviar chunks más grandes con menos delay
            for (let i = 0; i < cleanText.length; i += CHUNK_SIZE) {
                await new Promise<void>((res, rej) => bs.write(cleanText.substring(i, i + CHUNK_SIZE), res, rej));
                await sleep(CHUNK_DELAY); // 15ms
            }
        } else if (printerCharacteristic) {
            const encoder = new TextEncoder();
            for (let i = 0; i < cleanText.length; i += CHUNK_SIZE) {
                await printerCharacteristic.writeValue(encoder.encode(cleanText.substring(i, i + CHUNK_SIZE)));
                await sleep(CHUNK_DELAY);
            }
        }
    };

    try {
        for (const part of parts) {
            if (part) await sendChunk(part);
        }
        return true;
    } catch (e) {
        console.warn("[Bluetooth] Print failed. Attempting recovery...", e);
        if (retryCount < 1) { // Solo 1 reintento de reconexión rápida
            const reconnected = await connectToPrinter(undefined, true, true, 1);
            if (reconnected) {
                isCurrentlyPrinting = false;
                return printText(rawText, retryCount + 1);
            }
        }
        
        // Si llegamos aquí es que falló el primer intento y el reintento de recuperación
        if (retryCount === 0) {
            console.error("[Bluetooth] Fallo crítico de impresión tras recuperación. Encolando ticket.");
            queuePrintJob(rawText);
        }
        return false;
    } finally {
        isCurrentlyPrinting = false;
    }
};

export const isPrintingNow = () => isCurrentlyPrinting;

export const isPrinterConnected = async (): Promise<boolean> => {
    try {
        const bs = getBluetoothSerial();
        if (bs) {
            return await withTimeout(
                new Promise<boolean>((resolve) => {
                    try {
                        bs.isConnected(() => resolve(true), () => resolve(false));
                    } catch {
                        resolve(false);
                    }
                }),
                1500,
                false
            );
        }
        return !!(connectedDevice && connectedDevice.gatt?.connected);
    } catch (e) {
        console.warn("Error in isPrinterConnected:", e);
        return false;
    }
};

// 5. CONNECTION KEEPER (Mantiene la conexi?n viva y reconecta autom?ticamente)
export const forceReconnect = async (): Promise<boolean> => {
    const savedAddress = localStorage.getItem(PRINTER_STORAGE_KEY);
    if (!savedAddress) return false;
    console.log("[Bluetooth] Forcing fresh reconnection...");
    return await connectToPrinter(savedAddress, true, false);
};

export const startConnectionKeeper = () => {
    // FIX MULTI-SESIÓN: Si hay un keeper previo corriendo (de otra sesión en
    // el mismo celular), detenerlo primero para evitar intervalos duplicados
    // y limpiar el estado de la sesión anterior.
    if (connectionKeeperInterval) {
        console.log("[Bluetooth Keeper] Restarting keeper (new session detected).");
        stopConnectionKeeper();
    }

    const savedAddress = localStorage.getItem(PRINTER_STORAGE_KEY);
    if (!savedAddress) {
        console.log("[Bluetooth Keeper] No printer saved. Keeper will not start.");
        return;
    }

    console.log("[Bluetooth Keeper] Starting background connection keeper...");

    // Configurar listener de Capacitor para reconectar INMEDIATAMENTE al volver a la app.
    // FIX: guardamos el handle para poder removerlo al detener el keeper.
    try {
        const { App: CapApp } = require('@capacitor/app');
        CapApp.addListener('appStateChange', async (state: any) => {
            if (state.isActive) {
                const currentSavedAddress = localStorage.getItem(PRINTER_STORAGE_KEY);
                if (currentSavedAddress) {
                    console.log("[Bluetooth Keeper] App resumed. Reconnecting eagerly...");
                    try {
                        const connected = await isPrinterConnected();
                        if (!connected) {
                            const reconnected = await connectToPrinter(currentSavedAddress, false, true);
                            if (reconnected && pendingPrintQueue.length > 0) {
                                console.log('[Bluetooth Keeper] App reactiva + impresora reconectada. Imprimiendo tickets pendientes...');
                                setTimeout(drainPrintQueue, 1500);
                            }
                        } else if (pendingPrintQueue.length > 0) {
                            console.log('[Bluetooth Keeper] App reactiva. Impresora disponible. Procesando cola...');
                            setTimeout(drainPrintQueue, 500);
                        }
                    } catch (err) {
                        console.warn("[Bluetooth Keeper] Eager reconnect error:", err);
                    }
                }
            }
        }).then((handle: any) => {
            appStateListenerHandle = handle;
        }).catch(() => { /* silencioso si la promesa no existe */ });
    } catch (e) {
        console.log("[Bluetooth Keeper] Capacitor App module not available.");
    }

    connectionKeeperInterval = setInterval(async () => {
        if (isCurrentlyPrinting || manualOperationActive || activeConnectPromise) return;

        const currentSavedAddress = localStorage.getItem(PRINTER_STORAGE_KEY);
        if (!currentSavedAddress) return;

        try {
            const connected = await isPrinterConnected();
            if (!connected) {
                // Backoff cuando la impresora está apagada/desconectada para no saturar el radio Bluetooth
                if (Date.now() < nextKeeperRetryAt) return;

                console.log("[Bluetooth Keeper] Lost connection. Attempting silent reconnect...");
                const wasReconnected = await connectToPrinter(currentSavedAddress, false, true, 1);
                if (wasReconnected) {
                    consecutiveKeeperFails = 0;
                    nextKeeperRetryAt = 0;
                    if (pendingPrintQueue.length > 0) {
                        console.log('[Bluetooth Keeper] Reconectado. Procesando cola de tickets pendientes...');
                        setTimeout(drainPrintQueue, 1000);
                    }
                } else {
                    consecutiveKeeperFails = Math.min(consecutiveKeeperFails + 1, 4);
                    const backoffMs = consecutiveKeeperFails === 1 ? 10000 : consecutiveKeeperFails === 2 ? 20000 : 30000;
                    nextKeeperRetryAt = Date.now() + backoffMs;
                }
            } else {
                consecutiveKeeperFails = 0;
                nextKeeperRetryAt = 0;
                if (pendingPrintQueue.length > 0 && !isCurrentlyPrinting) {
                    console.log('[Bluetooth Keeper] Impresora activa. Procesando tickets pendientes...');
                    drainPrintQueue();
                } else {
                    // Ping activo (DLE EOT 1 - Real-time status) para evitar auto-sleep.
                    // Comando invisible que NO avanza el papel.
                    const bs = getBluetoothSerial();
                    if (isNativeConnection && bs) {
                        const pingCmd = '\x10\x04\x01';
                        bs.write(pingCmd,
                            () => { /* Ping OK */ },
                            () => {
                                console.log("[Bluetooth Keeper] Ping failed, socket dead. Reconnecting...");
                                connectToPrinter(currentSavedAddress, true, true, 1);
                            }
                        );
                    }
                }
            }
        } catch (e) {
            console.warn("[Bluetooth Keeper] Error checking status:", e);
        }
    }, KEEPER_INTERVAL_MS);
};

export const stopConnectionKeeper = () => {
    if (connectionKeeperInterval) {
        clearInterval(connectionKeeperInterval);
        connectionKeeperInterval = null;
        console.log("[Bluetooth Keeper] Stopped.");
    }
    // Remover el listener de estado de la app si existe (FIX: evita listeners huérfanos)
    if (appStateListenerHandle) {
        try { appStateListenerHandle.remove(); } catch (_e) { /* silencioso */ }
        appStateListenerHandle = null;
    }
    // FIX MULTI-SESIÓN: Resetear estado de conexión en memoria para que la
    // próxima sesión arranque desde cero, sin heredar el estado del cobrador anterior.
    connectedDevice = null;
    printerCharacteristic = null;
    isNativeConnection = false;
    isCurrentlyPrinting = false;
};
