import { v4 as uuidv4 } from 'uuid';
import { Client, Loan, CollectionLog, AppSettings, CountryCode, Frequency, LoanStatus, CollectionLogType, PaymentStatus } from '../types';

export const generateUUID = (): string => {
  try {
    // Intenta usar la API nativa si está disponible (entornos seguros/modernos)
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return crypto.randomUUID();
    }
  } catch (e) {
    // Silently fallback
  }
  
  // Fallback robusto para HTTP, dispositivos viejos o entornos no seguros
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

const COUNTRY_TIMEZONES: Record<string, string> = {
  'AR': 'America/Argentina/Buenos_Aires',
  'BO': 'America/La_Paz',
  'BR': 'America/Sao_Paulo',
  'CL': 'America/Santiago',
  'CO': 'America/Bogota',
  'EC': 'America/Guayaquil',
  'GY': 'America/Guyana',
  'PY': 'America/Asuncion',
  'PE': 'America/Lima',
  'SR': 'America/Paramaribo',
  'UY': 'America/Montevideo',
  'VE': 'America/Caracas',
  'ES': 'Europe/Madrid',
  'BZ': 'America/Belize',
  'CR': 'America/Costa_Rica',
  'SV': 'America/El_Salvador',
  'GT': 'America/Guatemala',
  'HN': 'America/Tegucigalpa',
  'NI': 'America/Managua',
  'PA': 'America/Panama',
  'CA': 'America/Toronto',
  'US': 'America/New_York',
  'MX': 'America/Mexico_City',
  'DO': 'America/Santo_Domingo',
  'CU': 'America/Havana',
  'HT': 'America/Port-au-Prince',
  'JM': 'America/Jamaica',
  'TT': 'America/Port_of_Spain',
  'BS': 'America/Nassau',
  'BB': 'America/Barbados',
  'LC': 'America/St_Lucia',
  'VC': 'America/St_Vincent',
  'GD': 'America/Grenada',
  'AG': 'America/Antigua',
  'DM': 'America/Dominica',
  'KN': 'America/St_Kitts'
};

export const getTimeZoneForCountry = (country: string): string => {
  return COUNTRY_TIMEZONES[country] || 'America/Bogota';
};

const COUNTRY_PHONE_PREFIXES: Record<string, string> = {
  'AG': '1268',  // Antigua y Barbuda
  'AR': '54',    // Argentina
  'BS': '1242',  // Bahamas
  'BB': '1246',  // Barbados
  'BZ': '501',   // Belice
  'BO': '591',   // Bolivia
  'BR': '55',    // Brasil
  'CA': '1',     // Canadá
  'CL': '56',    // Chile
  'CO': '57',    // Colombia
  'CR': '506',   // Costa Rica
  'CU': '53',    // Cuba
  'DM': '1767',  // Dominica
  'EC': '593',   // Ecuador
  'SV': '503',   // El Salvador
  'US': '1',     // Estados Unidos
  'GD': '1473',  // Granada
  'GT': '502',   // Guatemala
  'GY': '592',   // Guyana
  'HT': '509',   // Haití
  'HN': '504',   // Honduras
  'JM': '1876',  // Jamaica
  'MX': '52',    // México
  'NI': '505',   // Nicaragua
  'PA': '507',   // Panamá
  'PY': '595',   // Paraguay
  'PE': '51',    // Perú
  'DO': '1809',  // Rep. Dominicana
  'KN': '1869',  // San Cristóbal y Nieves
  'VC': '1784',  // San Vicente y Granadinas
  'LC': '1758',  // Santa Lucía
  'SR': '597',   // Surinam
  'TT': '1868',  // Trinidad y Tobago
  'UY': '598',   // Uruguay
  'VE': '58',    // Venezuela
};

/**
 * Retorna el prefijo telefónico internacional del país (sin '+').
 * Ej: 'PY' → '595', 'CO' → '57', 'MX' → '52'
 */
export const getCountryPhonePrefix = (countryCode: string): string => {
  return COUNTRY_PHONE_PREFIXES[countryCode] || '595';
};

// Moneda por país: símbolo oficial que se muestra en toda la app.
// Cubre los 36 países configurados en el sistema (types.ts CountryCode + ES).
const COUNTRY_CURRENCY: Record<string, string> = {
  // ── SUDAMÉRICA ──────────────────────────────────────────────────────────
  'AR': '$',      // Argentina      - Peso Argentino
  'BO': 'Bs.',    // Bolivia        - Boliviano
  'BR': 'R$',     // Brasil         - Real Brasileño
  'CL': '$',      // Chile          - Peso Chileno
  'CO': '$',      // Colombia       - Peso Colombiano
  'EC': '$',      // Ecuador        - Dólar (dolarizado)
  'GY': 'G$',     // Guyana         - Dólar de Guyana
  'PY': '₲',      // Paraguay       - Guaraní ★ (Unicode U+20B2)
  'PE': 'S/',     // Perú           - Sol Peruano
  'SR': '$',      // Surinam        - Dólar de Surinam
  'UY': '$',      // Uruguay        - Peso Uruguayo
  'VE': 'Bs.',    // Venezuela      - Bolívar Venezolano

  // ── CENTROAMÉRICA ────────────────────────────────────────────────────────
  'BZ': '$',      // Belice         - Dólar de Belice
  'CR': '₡',      // Costa Rica     - Colón Costarricense (Unicode U+20A1)
  'SV': '$',      // El Salvador    - Dólar (dolarizado)
  'GT': 'Q',      // Guatemala      - Quetzal
  'HN': 'L',      // Honduras       - Lempira
  'NI': 'C$',     // Nicaragua      - Córdoba Nicaragüense
  'PA': '$',      // Panamá         - Balboa / Dólar (dolarizado)
  'MX': '$',      // México         - Peso Mexicano

  // ── CARIBE ───────────────────────────────────────────────────────────────
  'AG': '$',      // Antigua y Barbuda    - Dólar del Caribe Oriental
  'BS': '$',      // Bahamas              - Dólar Bahameño
  'BB': '$',      // Barbados             - Dólar de Barbados
  'CU': '$',      // Cuba                 - Peso Cubano
  'DM': '$',      // Dominica             - Dólar del Caribe Oriental
  'GD': '$',      // Granada              - Dólar del Caribe Oriental
  'HT': 'G',      // Haití                - Gourde Haitiano
  'JM': 'J$',     // Jamaica              - Dólar Jamaicano
  'KN': '$',      // San Cristóbal y N.   - Dólar del Caribe Oriental
  'LC': '$',      // Santa Lucía          - Dólar del Caribe Oriental
  'DO': 'RD$',    // Rep. Dominicana      - Peso Dominicano
  'TT': 'TT$',    // Trinidad y Tobago    - Dólar de Trinidad
  'VC': '$',      // San Vicente y Gran.  - Dólar del Caribe Oriental

  // ── NORTEAMÉRICA ─────────────────────────────────────────────────────────
  'CA': '$',      // Canadá         - Dólar Canadiense
  'US': '$',      // Estados Unidos - Dólar Estadounidense

  // ── EUROPA ───────────────────────────────────────────────────────────────
  'ES': '€',      // España         - Euro (Unicode U+20AC)
};

/**
 * Retorna el símbolo de moneda oficial del país.
 * Ejemplos: 'PY' → '₲', 'CO' → '$', 'BR' → 'R$', 'CR' → '₡', 'ES' → '€'
 * Si el país no está en el mapa, retorna '$' como fallback.
 */
export const getCurrencyForCountry = (countryCode: string): string => {
  return COUNTRY_CURRENCY[countryCode] || '$';
};


/**
 * Normaliza un número de teléfono al formato internacional completo (sin '+').
 * - Elimina caracteres no numéricos
 * - Elimina el 0 inicial si existe y ya no arranca con el prefijo
 * - Agrega el prefijo si el número no lo incluye aún
 */
export const normalizePhone = (phone: string, countryCode: string): string => {
  const prefix = getCountryPhonePrefix(countryCode);
  const digits = phone.replace(/\D/g, '');
  if (!digits) return prefix;
  if (digits.startsWith(prefix)) return digits;
  // Eliminar el 0 inicial (formato local) antes de agregar prefijo
  const withoutLeadingZero = digits.startsWith('0') ? digits.slice(1) : digits;
  return prefix + withoutLeadingZero;
};

const safeParseDate = (dateStr: any): Date | null => {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  if (!isNaN(d.getTime())) return d;

  // Try YYYY-MM-DD format manually if needed
  if (typeof dateStr === 'string' && dateStr.includes('-')) {
    const [y, m, d_part] = dateStr.split('T')[0].split('-').map(Number);
    const local = new Date(y, m - 1, d_part);
    if (!isNaN(local.getTime())) return local;
  }
  return null;
};

const getProp = (obj: any, camel: string, snake: string) => {
  if (!obj) return undefined;
  return obj[camel] !== undefined ? obj[camel] : obj[snake];
};

const isPaidStatus = (status: any) => {
  if (!status) return false;
  const s = String(status).toLowerCase();
  return s === 'pagado' || s === 'paid' || s === PaymentStatus.PAID.toLowerCase();
};

export const getLocalDateStringForCountry = (country: string = 'CO', date: Date | null = null): string => {
  const targetDate = date || new Date();
  const options: Intl.DateTimeFormatOptions = {
    timeZone: getTimeZoneForCountry(country),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  };
  // Forzamos formato YYYY-MM-DD usando Intl de forma segura
  const parts = new Intl.DateTimeFormat('en-GB', options).formatToParts(targetDate);
  const day = parts.find(p => p.type === 'day')?.value;
  const month = parts.find(p => p.type === 'month')?.value;
  const year = parts.find(p => p.type === 'year')?.value;
  return `${year}-${month}-${day}`;
};

export const calculateTotalPaidFromLogs = (loanOrId: any, collectionLogs: any[], prefilteredLogs?: any[]): number => {
  if (!loanOrId || (!collectionLogs && !prefilteredLogs)) return 0;

  const loanId = typeof loanOrId === 'string' ? loanOrId : (loanOrId.id || loanOrId.loan_id);
  const clientId = typeof loanOrId !== 'string' ? (loanOrId.clientId || loanOrId.client_id || null) : null;

  // Si se provee una lista pre-filtrada específicamente para este préstamo, aseguramos excluir eliminados, aperturas y no-pagos
  if (Array.isArray(prefilteredLogs)) {
    var validLogs = prefilteredLogs.filter(log => {
      if (!log) return false;
      const isDeleted = log.deletedAt || log.deleted_at;
      if (isDeleted) return false;
      const logType = String(log.type || '').toUpperCase();
      if (!(logType === 'PAGO' || logType === CollectionLogType.PAYMENT)) return false;
      const isOpening = log.isOpening || log.is_opening || false;
      if (isOpening) return false;
      return true;
    });
  } else {
    const allLogs = Array.isArray(collectionLogs) ? collectionLogs : [];
    
    // Obtener todos los loan_ids que aparecen en los logs para identificar IDs fantasma
    const allLogLoanIds = new Set(allLogs.map(l => String(l.loanId || l.loan_id || '').trim().toLowerCase()).filter(id => id.length > 0));

    var validLogs = allLogs.filter(log => {
      const logLoanId = String(log.loanId || log.loan_id || '').trim().toLowerCase();
      const lId = String(loanId || '').trim().toLowerCase();
      const logType = String(log.type || '').toUpperCase();
      const isOpening = log.isOpening || log.is_opening || false;
      const isDeleted = log.deletedAt || log.deleted_at;

      if (isDeleted) return false;
      if (!(logType === 'PAGO' || logType === CollectionLogType.PAYMENT)) return false;

      // EXCLUIR SIEMPRE los logs de apertura de crédito del cálculo de abonos
      // Son registros contables internos (isOpening: true), NO pagos reales del cliente
      if (isOpening) return false;

      // Coincidencia directa por loan_id (caso normal)
      if (logLoanId === lId) return true;

      // FALLBACK: log apunta a un préstamo que NO existe (Ghost) pero mismo cliente
      if (clientId) {
        const logClientId = String(log.clientId || log.client_id || '').trim().toLowerCase();
        const cId = String(clientId || '').trim().toLowerCase();
        if (logClientId === cId && logLoanId !== lId && logLoanId.length > 0) {
          return false; 
        }
      }
      return false;
    });
  }

  const isMigLog = (l: any) => {
    const id = String(l.id || '');
    const notes = String(l.notes || '');
    return id.startsWith('LOG-MIG-') || notes.includes('MIGRACIÓN EXCEL') || l.is_migration || l.isMigration;
  };

  const seenMigs = new Set<string>();
  
  // Find the latest migration log for this loan (if any)
  const migLogs = validLogs.filter(isMigLog);
  // FIX CRÍTICO-2: Ordenar por el campo 'date' (fecha real del saldo importado),
  // y si tienen la misma fecha, por updated_at descendente para tomar el más reciente.
  migLogs.sort((a, b) => {
      const aTime = new Date(a.date).getTime();
      const bTime = new Date(b.date).getTime();
      if (bTime !== aTime) return bTime - aTime;
      const aUp = new Date(a.updated_at || a.updatedAt || 0).getTime();
      const bUp = new Date(b.updated_at || b.updatedAt || 0).getTime();
      return bUp - aUp;
  });
  const latestMigLog = migLogs.length > 0 ? migLogs[0] : null;
  // FIX CRÍTICO-2: Usar 'date' (no 'updated_at') para construir la fecha de corte de migración.
  // Si se usara 'updated_at' y el script de corrección tocó el log hoy, migDateStr sería "hoy"
  // y se excluirían TODOS los pagos reales del historial del cliente.
  const migDateStr = latestMigLog ? new Date(latestMigLog.date).toISOString() : null;

  const totalFromLogs = validLogs.reduce((acc: number, log: any) => {
    const id = String(log.id || '');
    
    // Si es un log de migración, solo tomamos el más reciente y descartamos duplicados
    if (isMigLog(log)) {
        const lId = String(log.loanId || log.loan_id || '').trim();
        if (seenMigs.has(lId)) return acc; 
        seenMigs.add(lId);
        
        // Solo sumamos el migration log más reciente, los antiguos se ignoran
        if (latestMigLog && id !== latestMigLog.id) {
            return acc;
        }
    } else {
        // Si no es un log de migración, comprobamos si es ANTERIOR a la migración
        if (migDateStr) {
            const logDateStr = new Date(log.date).toISOString();
            // FIX CRÍTICO-2: Comparación estricta < (antes <=) para NO excluir pagos
            // realizados en el mismo día que la fecha del LOG-MIG (fecha de inicio del crédito).
            // El LOG-MIG consolida pagos ANTERIORES a su fecha, no los del mismo día.
            if (logDateStr < migDateStr) {
                return acc;
            }
        }
    }
    
    // Robust parsing for amount
    const amt = typeof log.amount === 'number' ? log.amount : (parseFloat(String(log.amount).replace(/[^\d.-]/g, '')) || 0);
    return acc + amt;
  }, 0);

  if (totalFromLogs === 0 && typeof loanOrId === 'object' && loanOrId !== null) {
    const directPaid = Number(loanOrId.totalPaid || loanOrId.total_paid || 0);
    if (directPaid > 0) return directPaid;
  }

  return totalFromLogs;
};

/**
 * Total pagado (MISMA lógica que la cartera/pantalla, con soporte de migración)
 * considerando solo los logs con fecha <= upToDate (para reimpresiones históricas).
 * Si upToDate no se envía, equivale a calculateTotalPaidFromLogs.
 */
export const calculateTotalPaidUpTo = (loan: any, collectionLogs: any[], upToDate?: string | Date | null): number => {
  const allLogs = Array.isArray(collectionLogs) ? collectionLogs : [];
  if (!upToDate) return calculateTotalPaidFromLogs(loan, allLogs);
  const limit = new Date(upToDate).getTime();
  const logsUpTo = allLogs.filter(l => new Date(l.date).getTime() <= limit);
  return calculateTotalPaidFromLogs(loan, logsUpTo);
};

/** Último pago REAL (no apertura, no borrado, preferentemente no-migración) de un crédito. */
export const getLastRealPaymentLog = (loanId: string, collectionLogs: any[]): any | null => {
  const isMig = (l: any) => String(l.id || '').startsWith('LOG-MIG-') || String(l.notes || '').includes('MIGRACIÓN EXCEL') || l.is_migration || l.isMigration;
  const payments = (Array.isArray(collectionLogs) ? collectionLogs : []).filter(l =>
    (l.loanId || l.loan_id) === loanId &&
    String(l.type || '').toUpperCase() === 'PAGO' &&
    !(l.isOpening || l.is_opening) &&
    !(l.deletedAt || l.deleted_at)
  );
  const sorted = [...payments].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  return sorted.find(l => !isMig(l)) || sorted[0] || null;
};

export const calculateMonthlyStats = (
  loans: Loan[],
  collectionLogs: CollectionLog[],
  month: number,
  year: number,
  collectorId?: string
) => {
  const loansMap = new Map((Array.isArray(loans) ? loans : []).map(l => [l.id, l]));

  const activeLoans = (Array.isArray(loans) ? loans : []).filter(l => {
    const status = getProp(l, 'status', 'status');
    return status === LoanStatus.ACTIVE || status === 'Activo';
  });

  const filteredLoans = collectorId
    ? activeLoans.filter(l => {
      const cId = getProp(l, 'collectorId', 'collector_id');
      return cId === collectorId;
    })
    : activeLoans;

  let totalResponsibility = 0; // Lo que falta cobrar de cuotas vencidas y del mes actual
  const lastDayOfMonth = new Date(year, month + 1, 0, 23, 59, 59);

  filteredLoans.forEach(loan => {
    (Array.isArray(loan.installments) ? loan.installments : []).forEach(inst => {
      const dueDate = safeParseDate(inst.dueDate);
      if (!dueDate) return;

      if (dueDate <= lastDayOfMonth) {
        const instAmount = Number(inst.amount) || 0;
        const instPaid = Number(inst.paidAmount) || 0;
        const balance = Math.max(0, instAmount - instPaid);
        totalResponsibility += balance;
      }
    });
  });

  // Logs del mes para estadísticas de actividad
  const filteredLogs = (Array.isArray(collectionLogs) ? collectionLogs : []).filter(log => {
    const logDate = safeParseDate(log.date);
    if (!logDate) return false;

    const loan = loansMap.get(log.loanId);
    const cId = getProp(loan, 'collectorId', 'collector_id');
    const isCollector = collectorId ? cId === collectorId : true;
    const logType = getProp(log, 'type', 'type');

    return isCollector &&
      logDate.getMonth() === month &&
      logDate.getFullYear() === year &&
      (logType === CollectionLogType.PAYMENT || String(logType).toUpperCase() === 'PAGO') &&
      !log.deletedAt;
  });

  const collectedThisMonth = filteredLogs.reduce((acc, log) => acc + (log.amount || 0), 0);

  return {
    monthlyGoal: totalResponsibility + collectedThisMonth, // Meta teórica al inicio del mes
    currentMonthGoals: totalResponsibility, // Lo que falta hoy
    pastArrears: 0,
    collectedThisMonth,
    remainingBalance: totalResponsibility, // "No Recaudado" real hoy
    logsCount: filteredLogs.length
  };
};

export const formatFullDateTime = (country: string = 'CO'): string => {
  const now = new Date();
  const options: Intl.DateTimeFormatOptions = {
    timeZone: getTimeZoneForCountry(country),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  };
  return new Intl.DateTimeFormat('es-ES', options).format(now);
};

export const formatLocalDate = (date: Date | string | null | undefined, country: string = 'CO', options: Intl.DateTimeFormatOptions = {}, language: string = 'es'): string => {
  if (!date) return '---';
  let d: Date;
  if (typeof date === 'string') {
    let formatted = date.trim();
    if (formatted.includes(' ') && !formatted.includes('T')) {
      formatted = formatted.replace(' ', 'T');
    }
    if (!formatted.endsWith('Z') && !formatted.includes('+')) {
      formatted = formatted + 'Z';
    }
    d = new Date(formatted);
  } else {
    d = date;
  }
  if (isNaN(d.getTime())) return '---';
  
  const defaultOptions: Intl.DateTimeFormatOptions = {
    timeZone: getTimeZoneForCountry(country),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...options
  };
  
  const locale = language === 'en' ? 'en-US' : language === 'fr' ? 'fr-FR' : language === 'pt' ? 'pt-BR' : 'es-ES';
  return new Intl.DateTimeFormat(locale, defaultOptions).format(d);
};

export const formatLocalTime = (date: Date | string | null | undefined, country: string = 'CO', options: Intl.DateTimeFormatOptions = {}, language: string = 'es'): string => {
  if (!date) return '---';
  let d: Date;
  if (typeof date === 'string') {
    let formatted = date.trim();
    if (formatted.includes(' ') && !formatted.includes('T')) {
      formatted = formatted.replace(' ', 'T');
    }
    if (!formatted.endsWith('Z') && !formatted.includes('+')) {
      formatted = formatted + 'Z';
    }
    d = new Date(formatted);
  } else {
    d = date;
  }
  if (isNaN(d.getTime())) return '---';
  
  const locale = language === 'en' ? 'en-US' : language === 'fr' ? 'fr-FR' : language === 'pt' ? 'pt-BR' : 'es-ES';
  const defaultOptions: Intl.DateTimeFormatOptions = {
    timeZone: getTimeZoneForCountry(country),
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    ...options
  };
  
  return new Intl.DateTimeFormat(locale, defaultOptions).format(d);
};

export const formatCountryTime = (country: CountryCode): string => {
  return formatFullDateTime(country);
};

export const getCountryName = (country: CountryCode): string => {
  const names: Record<CountryCode, string> = {
    'CO': 'Colombia',
    'PY': 'Paraguay',
    'PA': 'Panamá',
    'EC': 'Ecuador',
    'SV': 'El Salvador',
    'GT': 'Guatemala',
    'HN': 'Honduras',
    'MX': 'México',
    'NI': 'Nicaragua',
    'CR': 'Costa Rica',
    'DO': 'Rep. Dominicana',
    'AR': 'Argentina', 'BO': 'Bolivia', 'BR': 'Brasil', 'CL': 'Chile', 'PE': 'Perú', 'UY': 'Uruguay', 'VE': 'Venezuela',
    'US': 'Estados Unidos', 'ES': 'España', 'BZ': 'Belice', 'GY': 'Guyana', 'SR': 'Surinam',
    'CU': 'Cuba', 'HT': 'Haití', 'JM': 'Jamaica', 'TT': 'Trinidad y Tobago', 'BS': 'Bahamas', 'BB': 'Barbados',
    'LC': 'Santa Lucía', 'VC': 'San Vicente', 'GD': 'Granada', 'AG': 'Antigua y Barbuda', 'DM': 'Dominica', 'KN': 'San Cristóbal y Nieves',
    'CA': 'Canadá'
  };
  return names[country] || 'Colombia';
};

export const isHoliday = (date: Date | null | undefined, country: string, customHolidays: string[] = []): boolean => {
  if (!date || isNaN(date.getTime())) return false;

  const month = date.getMonth() + 1;
  const day = date.getDate();
  const dateStr = date.toISOString().split('T')[0];

  // Feriados Nacionales Colombia (Formato aproximado 2025/2026)
  if (country === 'CO') {
    const fixedHolidays = [
      '01-01', '01-06', '03-24', '04-17', '04-18', '05-01', '05-19',
      '06-09', '06-16', '06-23', '06-30', '07-20', '08-07', '08-18',
      '10-13', '11-03', '11-17', '12-08', '12-25'
    ];
    if (fixedHolidays.includes(`${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`)) return true;
  }

  // Feriados Nacionales Paraguay (Formato aproximado 2025/2026)
  if (country === 'PY') {
    const fixedHolidays = [
      '01-01', '03-01', '04-17', '04-18', '05-01', '05-14', '05-15',
      '06-12', '08-15', '09-29', '12-08', '12-25'
    ];
    if (fixedHolidays.includes(`${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`)) return true;
  }

  // Feriados personalizados
  if (customHolidays && customHolidays.includes(dateStr)) return true;

  return false;
};

export const getHolidayName = (date: Date | null | undefined, country: string, customHolidays: string[] = []): string | null => {
  if (!date || isNaN(date.getTime())) return null;

  const month = date.getMonth() + 1;
  const day = date.getDate();
  const mmdd = `${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`;
  const dateStr = date.toISOString().split('T')[0];

  if (country === 'PY') {
    const py: Record<string, string> = {
      '01-01': 'Año Nuevo',
      '03-01': 'Día de los Héroes',
      '04-17': 'Jueves Santo',
      '04-18': 'Viernes Santo',
      '05-01': 'Día del Trabajador',
      '05-14': 'Indep. Nacional',
      '05-15': 'Día de la Madre',
      '06-12': 'Paz del Chaco',
      '08-15': 'Fundación Asunción',
      '09-29': 'Victoria de Boquerón',
      '12-08': 'Virgen de Caacupé',
      '12-25': 'Navidad',
    };
    if (py[mmdd]) return py[mmdd];
  }

  if (country === 'CO') {
    const co: Record<string, string> = {
      '01-01': 'Año Nuevo',
      '01-06': 'Reyes Magos',
      '03-24': 'San José',
      '04-17': 'Jueves Santo',
      '04-18': 'Viernes Santo',
      '05-01': 'Día del Trabajo',
      '05-19': 'Ascensión del Señor',
      '06-09': 'Corpus Christi',
      '06-16': 'Sagrado Corazón',
      '06-30': 'San Pedro y San Pablo',
      '07-20': 'Día de Indep.',
      '08-07': 'Batalla de Boyacá',
      '08-18': 'Asunción Virgen',
      '10-13': 'Día de la Raza',
      '11-03': 'Todos los Santos',
      '11-17': 'Indep. Cartagena',
      '12-08': 'Inmaculada Concepción',
      '12-25': 'Navidad',
    };
    if (co[mmdd]) return co[mmdd];
  }

  if (country === 'AR') {
    const ar: Record<string, string> = {
      '01-01': 'Año Nuevo',
      '03-24': 'Día de la Memoria',
      '04-02': 'Malvinas',
      '04-17': 'Jueves Santo',
      '04-18': 'Viernes Santo',
      '05-01': 'Día del Trabajador',
      '05-25': 'Revolución de Mayo',
      '06-20': 'Día de la Bandera',
      '07-09': 'Día Indep.',
      '08-17': 'San Martín',
      '10-12': 'Día de la Raza',
      '11-20': 'Soberanía Nacional',
      '12-08': 'Inmaculada Concepción',
      '12-25': 'Navidad',
    };
    if (ar[mmdd]) return ar[mmdd];
  }

  if (country === 'MX') {
    const mx: Record<string, string> = {
      '01-01': 'Año Nuevo',
      '02-03': 'Constitución',
      '03-17': 'Natalicio Juárez',
      '04-17': 'Jueves Santo',
      '04-18': 'Viernes Santo',
      '05-01': 'Día del Trabajador',
      '09-16': 'Indep. México',
      '11-17': 'Revolución Mexicana',
      '12-25': 'Navidad',
    };
    if (mx[mmdd]) return mx[mmdd];
  }

  if (country === 'PE') {
    const pe: Record<string, string> = {
      '01-01': 'Año Nuevo',
      '04-17': 'Jueves Santo',
      '04-18': 'Viernes Santo',
      '05-01': 'Día del Trabajador',
      '06-29': 'San Pedro y San Pablo',
      '07-28': 'Indep. Nacional',
      '07-29': 'Indep. Nacional',
      '08-30': 'Santa Rosa de Lima',
      '10-08': 'Combate de Angamos',
      '11-01': 'Todos los Santos',
      '12-08': 'Inmaculada Concepción',
      '12-25': 'Navidad',
    };
    if (pe[mmdd]) return pe[mmdd];
  }

  if (country === 'BR') {
    const br: Record<string, string> = {
      '01-01': 'Confraternização',
      '04-18': 'Sexta-feira Santa',
      '04-21': 'Tiradentes',
      '05-01': 'Dia do Trabalho',
      '06-19': 'Corpus Christi',
      '09-07': 'Indep. do Brasil',
      '10-12': 'N. Sra. Aparecida',
      '11-02': 'Finados',
      '11-15': 'Proclamação da Rep.',
      '11-20': 'Consciência Negra',
      '12-25': 'Natal',
    };
    if (br[mmdd]) return br[mmdd];
  }

  if (country === 'BO') {
    const bo: Record<string, string> = {
      '01-01': 'Año Nuevo',
      '02-02': 'Virgen de Candelaria',
      '04-18': 'Viernes Santo',
      '05-01': 'Día del Trabajo',
      '06-21': 'Año Nuevo Andino',
      '08-02': 'Día de la Independencia',
      '08-06': 'Indep. de Bolivia',
      '10-12': 'Día de la Raza',
      '11-02': 'Día de los Difuntos',
      '12-25': 'Navidad',
    };
    if (bo[mmdd]) return bo[mmdd];
  }

  if (country === 'UY') {
    const uy: Record<string, string> = {
      '01-01': 'Año Nuevo',
      '01-06': 'Reyes Magos',
      '04-18': 'Viernes Santo',
      '05-01': 'Día del Trabajador',
      '05-18': 'Batalla de Las Piedras',
      '06-19': 'Natalicio de Artigas',
      '07-18': 'Jura de la Constitución',
      '08-25': 'Indep. de Uruguay',
      '10-12': 'Día de la Raza',
      '11-02': 'Día de los Difuntos',
      '12-25': 'Navidad',
    };
    if (uy[mmdd]) return uy[mmdd];
  }

  if (country === 'CL') {
    const cl: Record<string, string> = {
      '01-01': 'Año Nuevo',
      '04-18': 'Viernes Santo',
      '05-01': 'Día del Trabajo',
      '05-21': 'Combate de Iquique',
      '06-20': 'Día del Padre',
      '07-16': 'Virgen del Carmen',
      '08-15': 'Asunción Virgen',
      '09-18': 'Indep. de Chile',
      '09-19': 'Día de las Glorias',
      '10-12': 'Día de la Raza',
      '11-01': 'Día de los Santos',
      '12-08': 'Inmaculada Concepción',
      '12-25': 'Navidad',
    };
    if (cl[mmdd]) return cl[mmdd];
  }

  if (country === 'VE') {
    const ve: Record<string, string> = {
      '01-01': 'Año Nuevo',
      '04-19': 'Declaración Indep.',
      '05-01': 'Día del Trabajador',
      '06-24': 'Batalla de Carabobo',
      '07-05': 'Indep. de Venezuela',
      '07-24': 'Natalicio Bolívar',
      '10-12': 'Día de la Resistencia',
      '12-25': 'Navidad',
    };
    if (ve[mmdd]) return ve[mmdd];
  }

  if (country === 'GT') { // Guatemala
    const gt: Record<string, string> = {
      '01-01': 'Año Nuevo',
      '04-17': 'Jueves Santo',
      '04-18': 'Viernes Santo',
      '04-19': 'Sábado Santo',
      '05-01': 'Día del Trabajo',
      '06-30': 'Día del Ejército',
      '08-15': 'Asunción Virgen',
      '09-15': 'Indep. de Guatemala',
      '10-12': 'Día de la Raza',
      '10-20': 'Día de la Revolución',
      '11-01': 'Día de los Santos',
      '12-24': 'Nochebuena',
      '12-25': 'Navidad',
      '12-31': 'Fin de Año',
    };
    if (gt[mmdd]) return gt[mmdd];
  }

  if (country === 'SV') { // El Salvador
    const sv: Record<string, string> = {
      '01-01': 'Año Nuevo',
      '04-17': 'Jueves Santo',
      '04-18': 'Viernes Santo',
      '05-01': 'Día del Trabajo',
      '05-10': 'Día de la Madre',
      '06-17': 'Día del Padre',
      '08-01': 'Fiestas Agostinas',
      '08-03': 'Fiestas Agostinas',
      '08-05': 'Fiestas Agostinas',
      '09-15': 'Indep. de El Salvador',
      '11-02': 'Día de los Difuntos',
      '12-25': 'Navidad',
    };
    if (sv[mmdd]) return sv[mmdd];
  }

  if (country === 'HN') { // Honduras
    const hn: Record<string, string> = {
      '01-01': 'Año Nuevo',
      '04-14': 'Día de las Américas',
      '04-17': 'Jueves Santo',
      '04-18': 'Viernes Santo',
      '05-01': 'Día del Trabajo',
      '09-15': 'Indep. de Honduras',
      '10-03': 'Francisco Morazán',
      '10-12': 'Descubrimiento América',
      '10-21': 'Ejército Honduras',
      '12-25': 'Navidad',
    };
    if (hn[mmdd]) return hn[mmdd];
  }

  if (country === 'NI') { // Nicaragua
    const ni: Record<string, string> = {
      '01-01': 'Año Nuevo',
      '04-17': 'Jueves Santo',
      '04-18': 'Viernes Santo',
      '05-01': 'Día del Trabajo',
      '07-19': 'Revolución Sandinista',
      '09-14': 'Batalla de San Jacinto',
      '09-15': 'Indep. de Nicaragua',
      '12-08': 'Inmaculada Concepción',
      '12-25': 'Navidad',
    };
    if (ni[mmdd]) return ni[mmdd];
  }

  if (country === 'CR') { // Costa Rica
    const cr: Record<string, string> = {
      '01-01': 'Año Nuevo',
      '04-11': 'Juan Santamaría',
      '04-17': 'Jueves Santo',
      '04-18': 'Viernes Santo',
      '05-01': 'Día del Trabajo',
      '07-25': 'Guanacaste',
      '08-02': 'Virgen de los Ángeles',
      '08-15': 'Día de la Madre',
      '09-15': 'Indep. de Costa Rica',
      '12-25': 'Navidad',
    };
    if (cr[mmdd]) return cr[mmdd];
  }

  if (country === 'PA') { // Panamá
    const pa: Record<string, string> = {
      '01-01': 'Año Nuevo',
      '01-09': 'Día de los Mártires',
      '04-17': 'Jueves Santo',
      '04-18': 'Viernes Santo',
      '05-01': 'Día del Trabajo',
      '11-02': 'Día de los Difuntos',
      '11-03': 'Separación de Colombia',
      '11-04': 'Día de la Bandera',
      '11-10': 'Primer Grito Indep.',
      '11-28': 'Indep. de España',
      '12-08': 'Madre de la Nación',
      '12-25': 'Navidad',
    };
    if (pa[mmdd]) return pa[mmdd];
  }

  if (country === 'DO') { // Rep. Dominicana
    const doRep: Record<string, string> = {
      '01-01': 'Año Nuevo',
      '01-06': 'Reyes Magos',
      '01-21': 'Virgen de la Altagracia',
      '01-26': 'Natalicio Duarte',
      '02-27': 'Indep. Dominicana',
      '04-14': 'Viernes Santo',
      '05-01': 'Día del Trabajo',
      '06-11': 'Corpus Christi',
      '08-16': 'Restauración',
      '09-24': 'Virgen de las Mercedes',
      '11-06': 'Constitución',
      '12-25': 'Navidad',
    };
    if (doRep[mmdd]) return doRep[mmdd];
  }

  if (country === 'BZ') { // Belice
    const bz: Record<string, string> = {
      '01-01': 'New Year\'s Day',
      '03-09': 'Baron Bliss Day',
      '04-18': 'Good Friday',
      '04-21': 'Easter Monday',
      '05-01': 'Labour Day',
      '05-24': 'Commonwealth Day',
      '09-10': 'St. George\'s Caye',
      '09-21': 'Independence Day',
      '10-12': 'Day of the Americas',
      '11-19': 'Garifuna Settlement',
      '12-25': 'Christmas Day',
      '12-26': 'Boxing Day',
    };
    if (bz[mmdd]) return bz[mmdd];
  }

  // Feriados personalizados (sin nombre, mostrar genérico)
  if (customHolidays && customHolidays.includes(dateStr)) return 'Feriado';

  return null;
};



export const formatCurrency = (value: number | undefined, settings: AppSettings | undefined): string => {
  const currencySymbol = settings?.currencySymbol || '$';
  if (value === undefined || isNaN(value)) return `${currencySymbol}0`;
  
  const locale = settings?.numberFormat === 'comma' ? 'en-US' : 'es-CO';
  const formatted = Math.round(value).toLocaleString(locale);
  return `${currencySymbol}${formatted}`;
};

export const formatRawNumber = (value: number | undefined, settings?: AppSettings): string => {
  if (value === undefined || isNaN(value)) return '0';
  const locale = settings?.numberFormat === 'comma' ? 'en-US' : 'es-CO';
  return Math.round(value).toLocaleString(locale);
};

export const calculateTotalReturn = (amount: any, rate: any): number => {
  return Number(amount) * (1 + Number(rate) / 100);
};

export const generateAmortizationTable = (
  amount: any,
  rate: any,
  installments: any,
  frequency: Frequency,
  startDate: string | Date,
  country: string,
  customHolidays: string[] = []
) => {
  try {
    const numAmount = Number(amount);
    const numRate = Number(rate);
    const numInstallments = Number(installments);

    const totalAmount = Math.round(calculateTotalReturn(numAmount, numRate));
    const installmentValue = Math.ceil(totalAmount / (numInstallments || 1));
    const table = [];

    // Asegurar que startDate sea un objeto Date a las 00:00:00
    let currentDate: Date;
    if (typeof startDate === "string") {
      // Handle DD/MM/YYYY or YYYY-MM-DD
      if (startDate.includes('/') && !startDate.includes('-')) {
        const parts = startDate.split(' ')[0].split('/');
        if (parts[0].length === 2) { // DD/MM/YYYY
          currentDate = new Date(`${parts[2]}-${parts[1]}-${parts[0]}T00:00:00`);
        } else { // YYYY/MM/DD
          currentDate = new Date(`${parts[0]}-${parts[1]}-${parts[2]}T00:00:00`);
        }
      } else {
        const cleanStartDate = startDate.split(" ")[0].split("T")[0];
        currentDate = new Date(cleanStartDate + "T00:00:00");
      }
    } else {
      currentDate = new Date(startDate);
      currentDate.setHours(0, 0, 0, 0);
    }

    if (isNaN(currentDate.getTime())) {
      console.warn("Fecha inválida en amortización, usando hoy");
      currentDate = new Date();
      currentDate.setHours(0, 0, 0, 0);
    }

    for (let i = 1; i <= numInstallments; i++) {
      const freqStr = String(frequency).toLowerCase();
      // Calcular siguiente fecha según frecuencia
      if (freqStr.includes('diari') && freqStr.includes('v')) {
        currentDate.setDate(currentDate.getDate() + 1); // Diario L-V
      } else if (freqStr.includes('diari')) {
        currentDate.setDate(currentDate.getDate() + 1); // Diario L-S
      } else if (freqStr.includes('semanal') && freqStr.includes('quincenal') === false) {
        currentDate.setDate(currentDate.getDate() + 7);
      } else if (freqStr.includes('quincenal')) {
        currentDate.setDate(currentDate.getDate() + 15);
      } else if (freqStr.includes('mensual')) {
        currentDate.setMonth(currentDate.getMonth() + 1);
      }

      let safetyCounter = 0;
      const isDailyMF = freqStr.includes('diari') && freqStr.includes('v');
      
      while ((currentDate.getDay() === 0 || 
             (isDailyMF && currentDate.getDay() === 6) ||
             isHoliday(currentDate, country, customHolidays)) && safetyCounter < 45) {
        currentDate.setDate(currentDate.getDate() + 1);
        safetyCounter++;
      }

      table.push({
        number: i,
        dueDate: currentDate.toISOString().split('T')[0],
        amount: i === numInstallments ? totalAmount - (installmentValue * (numInstallments - 1)) : installmentValue,
        status: 'pending'
      });
    }
    return table;
  } catch (error) {
    console.error("Error generando tabla amortización:", error);
    return [];
  }
};

export const getDaysOverdue = (loan: Loan, settings: AppSettings, customTotalPaid?: number): number => {
  try {
    if (!loan || !loan.createdAt) return 0;


    const todayStr = getLocalDateStringForCountry(settings?.country || 'CO');
    const today = new Date(todayStr + 'T00:00:00');

    // Priorizar cálculo si se pasó `customTotalPaid`, de lo contrario hacer fallback al método legacy
    const totalPaid = customTotalPaid !== undefined
      ? Number(customTotalPaid)
      : (loan.installments || []).reduce((acc: any, i: any) => acc + (Number(i.paidAmount) || 0), 0);


    // SIEMPRE generar tabla virtual desde la fecha de creación real para el cálculo de mora.
    // Esto evita errores si el cronograma guardado en el objeto 'loan' tiene fechas futuras.
    const virtualInstallments = generateAmortizationTable(
      loan.principal,
      loan.interestRate,
      loan.totalInstallments,
      loan.frequency,
      loan.createdAt,
      settings?.country || 'CO',
      loan.customHolidays || []
    );

    if (!virtualInstallments || virtualInstallments.length === 0) return 0;

    // OPCIÓN B: Tiempo Real Infinito
    // Días de mora = Días hábiles transcurridos desde la fecha de la primera cuota impaga hasta hoy (inclusive)
    
    // 1. Calcular cuántas cuotas enteras están pagadas
    const paidInstallmentsCount = Math.floor(totalPaid / (loan.installmentValue || 1));
    
    // 2. Encontrar la fecha de la primera cuota que falta por pagar
    // (Si pagó 5, la primera impaga es la número 6, que en el array es el índice 5)
    const firstUnpaidIndex = paidInstallmentsCount;
    
    // Si ya pagó todas las cuotas (o más), no hay mora
    if (firstUnpaidIndex >= virtualInstallments.length) return 0;
    
    const firstUnpaidInstallment = virtualInstallments[firstUnpaidIndex];
    const cleanDueDateStr = firstUnpaidInstallment.dueDate.split('T')[0];
    const firstDueDate = new Date(cleanDueDateStr + 'T00:00:00');

    // Si la cuota vence en el futuro, no hay mora
    if (isNaN(firstDueDate.getTime()) || firstDueDate > today) {
      return 0;
    }

    // 3. Contar DÍAS HÁBILES desde el primer vencimiento impago hasta HOY (inclusive)
    let delayedWorkingDays = 0;
    let tempDate = new Date(firstDueDate);
    
    const freqStr = String(loan.frequency).toLowerCase();
    const isDailyMF = freqStr.includes('diari') && freqStr.includes('v');

    while (tempDate <= today) {
      const isSun = tempDate.getDay() === 0;
      const isSat = tempDate.getDay() === 6;
      const isHol = isHoliday(tempDate, settings?.country || 'CO', loan.customHolidays || []);

      const shouldSkip = isSun || (isDailyMF && isSat) || isHol;

      if (!shouldSkip) {
        delayedWorkingDays++;
      }
      
      // Avanzar al día siguiente
      tempDate.setDate(tempDate.getDate() + 1);
    }

    return delayedWorkingDays;
  } catch (err) {
    console.error("Error calculando mora para prestamo:", loan?.id, err);
    return 0; // Fallback seguro
  }
};

export const calculateOverdueDays = (dueDate: string, country: string, loan: Loan): number => {
  const todayStr = getLocalDateStringForCountry(country);
  const today = new Date(todayStr + 'T00:00:00');
  const due = new Date(dueDate + 'T00:00:00');
  if (isNaN(due.getTime()) || today <= due) return 0;

  let diffDays = 0;
  let tempDate = new Date(due);
  while (tempDate < today) {
    tempDate.setDate(tempDate.getDate() + 1);
    if (tempDate >= today) break; // Excluir hoy
    const isSun = tempDate.getDay() === 0;
    const isSat = tempDate.getDay() === 6;
    const isHol = isHoliday(tempDate, country, loan.customHolidays || []);
    
    const shouldSkip = isSun || (loan.frequency === Frequency.DAILY_MF && isSat) || isHol;

    if (!shouldSkip) {
      diffDays++;
    }
  }
  return diffDays;
};

export const compressImage = (base64: string, maxWidth = 800, maxHeight = 800): Promise<string> => {
  return new Promise((resolve) => {
    const img = new Image();
    img.src = base64;
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, maxWidth / (img.width || 1), maxHeight / (img.height || 1));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', 0.65));
    };
    img.onerror = () => resolve(base64);
  });
};

export interface ReceiptData {
  clientName: string;
  collectorName?: string;
  amountPaid: number;
  previousBalance: number;
  loanId: string;
  startDate: string;
  expiryDate: string;
  daysOverdue: number;
  remainingBalance: number;
  paidInstallments: number;
  totalInstallments: number;
  installmentValue?: number;
  totalPaidAmount?: number;
  principal?: number;
  frequency?: string;
  isRenewal?: boolean;
  isVirtual?: boolean;
  // Manual overrides
  companyNameManual?: string;
  companyAliasManual?: string;
  contactLabelManual?: string;
  contactPhoneManual?: string;
  companyIdentifierLabelManual?: string;
  companyIdentifierManual?: string;
  shareLabelManual?: string;
  shareValueManual?: string;
  supportLabelManual?: string;
  supportPhoneManual?: string;
  fullDateTimeManual?: string;
}

import { getTranslation } from './translations';

export const generateReceiptText = (data: ReceiptData, settings: AppSettings) => {
  const t = getTranslation((settings as any).language || 'es') as any;
  const format = (text: string, bold?: boolean, size?: 'normal' | 'medium' | 'large') => {
    let result = text;
    if (bold) result = `<B1>${result}<B0>`;
    if (size === 'large') result = `<GS1>${result}<GS0>`;
    if (size === 'medium') result = `<GS2>${result}<GS0>`;
    return result;
  };

  const currencySymbol = settings.currencySymbol || '$';
  const locale = settings.numberFormat === 'comma' ? 'en-US' : 'es-CO';

  // FIX: Force fallback to settings if manual overrides are empty strings or spaces
  const rawManualName = (data.companyNameManual || '').trim();
  const companyRaw = rawManualName ? rawManualName : (settings.companyName || 'ANEXO COBRO');
  const company = format(companyRaw.toUpperCase(), settings.companyNameBold, settings.companyNameSize);

  const rawManualAlias = (data.companyAliasManual || '').trim();
  const alias = (rawManualAlias ? rawManualAlias : (settings.companyAlias || '')).toUpperCase();

  const contactLabel = (data.contactLabelManual || '').trim() ? data.contactLabelManual : (t.receipt?.publicPhone || "TEL. PUBLICO");
  const rawManualPhone = (data.contactPhoneManual || '').trim();
  let phone = rawManualPhone ? rawManualPhone : (settings.contactPhone || '---');
  if (phone === '---' && settings.contactPhone) phone = settings.contactPhone;
  const formattedPhone = format(phone, settings.contactPhoneBold);

  let rawIdLabel = (data.companyIdentifierLabelManual || '').trim();
  if (rawIdLabel === 'ID EMPRESA') rawIdLabel = t.receipt?.companyId || 'ID EMPRESA';
  const idLabel = rawIdLabel ? rawIdLabel : (t.receipt?.companyId || "ID EMPRESA");
  const rawManualId = (data.companyIdentifierManual || '').trim();
  let idVal = rawManualId ? rawManualId : (settings.companyIdentifier || '---');
  if (idVal === '---' && settings.companyIdentifier) idVal = settings.companyIdentifier;
  const idValue = format(idVal, settings.companyIdentifierBold);

  let rawManualShareLabel = (data.shareLabelManual || '').trim();
  let shareFallback = settings.shareLabel || (t.receipt?.bank || 'BANCO');
  if (shareFallback.toUpperCase() === 'CUENTA') shareFallback = t.receipt?.account || 'CUENTA';
  if (rawManualShareLabel && rawManualShareLabel.toUpperCase() === 'CUENTA') rawManualShareLabel = t.receipt?.account || 'CUENTA';
  const bankLabel = (rawManualShareLabel ? rawManualShareLabel : shareFallback).toUpperCase();

  const rawManualShareVal = (data.shareValueManual || '').trim();
  let bankVal = rawManualShareVal ? rawManualShareVal : (settings.shareValue || '');
  if ((!bankVal || bankVal === '---') && settings.shareValue) bankVal = settings.shareValue;
  const bankValue = format(bankVal.toUpperCase(), settings.shareValueBold, settings.shareValueSize);

  const supportLabel = t.receipt?.publicPhone || "TEL. PUBLICO";
  const rawManualSupport = (data.supportPhoneManual || '').trim();
  let supportVal = rawManualSupport ? rawManualSupport : (settings.contactPhone || '');
  if ((!supportVal || supportVal === '---') && settings.contactPhone) supportVal = settings.contactPhone;
  const supportValue = format(supportVal, settings.contactPhoneBold);

  const dateTime = data.fullDateTimeManual || formatFullDateTime(settings.country);
  const [datePart, timePart] = dateTime.split(',');

  let finalDateStr = datePart ? datePart.trim() : dateTime;
  if (datePart) {
    const parts = datePart.trim().split('/');
    if (parts.length === 3) {
      const day = parseInt(parts[0], 10);
      const month = parseInt(parts[1], 10) - 1;
      const year = parseInt(parts[2], 10);
      const dateObj = new Date(year, month, day);
      if (!isNaN(dateObj.getTime())) {
        const weekday = new Intl.DateTimeFormat('es-ES', { weekday: 'long' }).format(dateObj);
        finalDateStr = `${weekday.toUpperCase()}, ${datePart.trim()}`;
      }
    }
  }

  const remainingInst = Math.max(0, data.totalInstallments - Math.floor(data.paidInstallments));

  const pendingInstallmentText = () => {
    if (data.installmentValue && data.totalPaidAmount !== undefined) {
      const progress = data.totalPaidAmount / data.installmentValue;
      const exactRemainder = data.totalPaidAmount % data.installmentValue;
      if (exactRemainder > 0 && Math.floor(progress) < data.totalInstallments) {
        const pendingAmount = data.installmentValue - exactRemainder;
        const nextInstallmentNum = Math.floor(progress) + 1;
        return `\n${t.receipt?.pending || 'PENDIENTE'} ${currencySymbol}${pendingAmount.toLocaleString(locale)}  /  ${nextInstallmentNum}`;
      }
    }
    return '';
  };

  let displayedPaidInstallments = data.paidInstallments;
  if (data.installmentValue && data.totalPaidAmount !== undefined) {
    const fullInstallments = Math.floor(data.totalPaidAmount / data.installmentValue);
    const fraction = (data.totalPaidAmount % data.installmentValue) / data.installmentValue;

    let decimalPart = 0;
    if (fraction > 0) {
      decimalPart = Math.floor(fraction * 10) / 10;
      if (decimalPart === 0) decimalPart = 0.1;
      if (decimalPart > 0.9) decimalPart = 0.9;
    }

    // Override the raw calculation with the precise decimal scale
    displayedPaidInstallments = fullInstallments + decimalPart;
  }

  // Formatting for the new "MONTO, CUOTA, PLAZO" block
  const montoStr = data.principal ? data.principal.toLocaleString(locale) : '---';
  const cuotaStr = data.installmentValue ? data.installmentValue.toLocaleString(locale) : '---';
  const plazoStr = `${data.totalInstallments} ${data.frequency || ''}`.toUpperCase().trim();

  const hidden = settings?.hiddenReceiptFields || {};

  // Sección 1: Encabezado de la Empresa
  const s1Lines: string[] = [];
  if (!hidden['companyName']) s1Lines.push(company);
  if (!hidden['companyAlias'] && alias) s1Lines.push(alias);
  if (!hidden['bankInfo'] && bankVal && bankVal !== '---') {
    s1Lines.push(bankLabel);
    s1Lines.push(`${bankLabel.includes('CUENTA') ? 'NUMERO' : (t.receipt?.account || 'CUENTA')}: ${bankValue}`);
  }

  // Sección 2: Datos del Cliente y la Transacción
  const s2Lines: string[] = [];
  if (!hidden['collector'] && data.collectorName && data.collectorName.trim()) {
    s2Lines.push(`${t.receipt?.collector || 'COBRADOR'}: ${data.collectorName.trim().toUpperCase()}`);
  }
  if (!hidden['clientName']) s2Lines.push(`${t.receipt?.client || 'CLIENTE'}: ${data.clientName.toUpperCase()}`);
  if (!hidden['date']) s2Lines.push(`${t.receipt?.date || 'FECHA'}: ${finalDateStr}`);
  if (!hidden['time']) s2Lines.push(`${t.receipt?.time || 'HORA'}: ${timePart ? timePart.trim() : '---'}`);
  if (!hidden['method']) s2Lines.push(`${t.receipt?.method || 'METODO'}: ${data.isVirtual ? (t.receipt?.transfer || 'TRANSFERENCIA') : (t.receipt?.cash || 'EFECTIVO')}`);

  // Sección 3: Condiciones del Préstamo
  const s3Lines: string[] = [];
  if (!hidden['principal']) s3Lines.push(`${t.receipt?.amount || 'MONTO'}: ${montoStr}`);
  if (!hidden['installmentValue']) s3Lines.push(`${t.receipt?.installment || 'CUOTA'}: ${cuotaStr}`);
  if (!hidden['term']) s3Lines.push(`${t.receipt?.term || 'PLAZO'}: ${plazoStr}`);

  // Sección 4: Estado de la Cuenta
  const s4Lines: string[] = [];
  if (!hidden['previousBalance']) s4Lines.push(`${t.receipt?.prevBalance || 'SALDO ANTERIOR'}: ${currencySymbol}${data.previousBalance.toLocaleString(locale)}`);
  if (!hidden['amountPaid']) s4Lines.push(`${t.receipt?.payment || 'ABONO'}: ${currencySymbol}${data.amountPaid.toLocaleString(locale)}`);
  if (!hidden['remainingBalance']) s4Lines.push(`${t.receipt?.currentBalance || 'SALDO ACTUAL'}: ${currencySymbol}${data.remainingBalance.toLocaleString(locale)}`);

  // Sección 5: Progreso de Cuotas
  const s5Lines: string[] = [];
  if (!hidden['paidInstallments']) s5Lines.push(`${t.receipt?.paidInstallments || 'CUOTAS PAGADAS'}: ${displayedPaidInstallments}`);
  if (!hidden['totalInstallments']) s5Lines.push(`${t.receipt?.totalInstallments || 'CUOTAS TOTALES'}: ${data.totalInstallments}${pendingInstallmentText()}`);

  // Sección 6: Fechas de Control y Mora
  const s6Lines: string[] = [];
  if (!hidden['startDate']) s6Lines.push(`${t.receipt?.startDate || 'FECHA DE INICIO'}: ${formatDate(data.startDate)}`);
  if (!hidden['expiryDate']) s6Lines.push(`${t.receipt?.expiryDate || 'FECHA DE VENCIMIENTO'}: ${formatDate(data.expiryDate)}`);
  if (!hidden['daysOverdue']) s6Lines.push(`${t.receipt?.daysOverdue || 'DIAS DE MORA'}: ${data.daysOverdue} ${t.receipt?.days || 'dias'}`);

  // Sección 7: Pie del Ticket
  const s7Lines: string[] = [];
  if (!hidden['contactPhone']) s7Lines.push(`${contactLabel}: ${formattedPhone}`);
  if (!hidden['companyId']) s7Lines.push(`${idLabel}: ${t.receipt?.accountState || 'ESTADO DE CUENTA'}`);
  if (!hidden['thanksMessage']) s7Lines.push(`${t.receipt?.thanks || 'GRACIAS POR SU PAGO'}`);

  const sections = [s1Lines, s2Lines, s3Lines, s4Lines, s5Lines, s6Lines, s7Lines]
    .filter(sec => sec.length > 0)
    .map(sec => sec.join('\n'));

  return '\n' + sections.join('\n===============================\n') + '\n';
};

export const generateNoPaymentReceiptText = (data: ReceiptData, settings: AppSettings) => {
  const t = getTranslation((settings as any).language || 'es') as any;
  const company = settings.companyName || 'ANEXO COBRO';
  const currencySymbol = settings.currencySymbol || '$';
  const collectorBlock = data.collectorName && data.collectorName.trim()
    ? `${t.receipt?.collector || 'COBRADOR'}: ${data.collectorName.trim().toUpperCase()}\n`
    : '';
  return `
===============================
       ${t.receipt?.notification || 'NOTIFICACION'}
===============================
${collectorBlock}${t.receipt?.client || 'CLIENTE'}: ${data.clientName}
${t.receipt?.date || 'FECHA'}: ${formatFullDateTime(settings.country)}
${t.receipt?.balance || 'SALDO'}: ${currencySymbol}${data.remainingBalance.toLocaleString('es-CO')}
===============================
`;
};

export const getAssignedCollectorName = (
  loan?: { collectorId?: string; [key: string]: any } | null,
  client?: any,
  users?: any[],
  currentUser?: any,
  allLoans?: any[]
): string => {
  let colId = loan?.collectorId || (loan as any)?.collector_id || client?.collectorId || (client as any)?.collector_id;

  if (!colId && client && Array.isArray(allLoans)) {
    const clientLoan = allLoans.find(l => (l.clientId === client.id || (l as any).client_id === client.id) && (l.status === 'Activo' || l.status === 'Mora' || l.collectorId));
    if (clientLoan?.collectorId || (clientLoan as any)?.collector_id) {
      colId = clientLoan.collectorId || (clientLoan as any).collector_id;
    }
  }

  if (colId && Array.isArray(users)) {
    const user = users.find(u => u && (u.id === colId || u.username === colId || u.name === colId));
    if (user && user.name) return user.name;
    if (user && user.username) return user.username;
  }

  const addedBy = client?.addedBy || (client as any)?.added_by;
  if (addedBy && Array.isArray(users)) {
    const user = users.find(u => u && (u.id === addedBy || u.username === addedBy || u.name === addedBy));
    if (user && (user.role === 'Cobrador' || user.role === 'COLLECTOR')) {
      if (user.name) return user.name;
      if (user.username) return user.username;
    }
  }

  if (currentUser?.role === 'Cobrador' || currentUser?.role === 'COLLECTOR') {
    if (currentUser.name) return currentUser.name;
  }

  if (colId && typeof colId === 'string' && colId.length < 30 && !colId.includes('-')) {
    return colId;
  }

  if (currentUser?.name) {
    return currentUser.name;
  }

  return '';
};

export const getReceiptCollectorName = (
  loan?: { collectorId?: string; [key: string]: any } | null,
  client?: any,
  users?: any[],
  currentUser?: any,
  allLoans?: any[],
  recordedById?: string
): string => {
  const isAdminRole = (role?: string) => {
    const r = (role || '').toLowerCase();
    return r === 'administrador' || r === 'admin' || r === 'gerente' || r === 'manager';
  };

  if (recordedById) {
    const recLower = recordedById.toLowerCase();
    if (currentUser?.id && currentUser.id.toLowerCase() === recLower && isAdminRole(currentUser.role)) {
      return currentUser.name || currentUser.username || 'ADMINISTRADOR';
    }
    if (Array.isArray(users)) {
      const recorder = users.find(u => u && u.id?.toLowerCase() === recLower);
      if (recorder && (recorder.name || recorder.username)) {
        return recorder.name || recorder.username;
      }
      if (recorder && isAdminRole(recorder.role)) {
        return 'ADMINISTRADOR';
      }
    }
  } else if (isAdminRole(currentUser?.role)) {
    return currentUser?.name || currentUser?.username || 'ADMINISTRADOR';
  }

  return getAssignedCollectorName(loan, client, users, currentUser, allLoans);
};

export const convertReceiptForWhatsApp = (receiptText: string): string => {
  return receiptText.replace(/<GS[012]>/g, '').replace(/<B[01]>/g, '');
};

export const formatDate = (dateString: string): string => {
  if (!dateString) return '---';
  const cleanDate = dateString.split('T')[0];
  const date = new Date(cleanDate + 'T00:00:00');
  return date.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
};

export const formatDateWithDay = (dateString: string): string => {
  if (!dateString) return '---';
  const cleanDate = dateString.split('T')[0];
  const date = new Date(cleanDate + 'T00:00:00');
  
  const days = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const dayName = days[date.getDay()];
  const formattedDate = date.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
  
  return `${dayName}, ${formattedDate}`;
};

/**
 * Robustly parses a currency string by stripping non-numeric characters.
 * Handles cases like "25.000", "$ 25.000", "25,000.00" etc.
 */
export const parseAmount = (input: string | number): number => {
  if (typeof input === 'number') return input;
  if (!input) return 0;

  let str = String(input).trim();
  if (str === '-' || str === '--' || str === '0100-01-01') return 0;
  
  // Si tiene puntos y comas, asumimos que el último es el decimal
  const clean = str.replace(/[^\d.,-]/g, '');
  const lastDot = clean.lastIndexOf('.');
  const lastComma = clean.lastIndexOf(',');

  // Caso específico de Paraguay/Argentina: "1.320.000" o "1.320" 
  // No hay comas, pero hay puntos. Si el punto NO es el decimal (porque hay múltiples o porque hay 3 dígitos después)
  if (lastComma === -1 && lastDot !== -1) {
    const dots = (clean.match(/\./g) || []).length;
    const afterLastDot = clean.substring(lastDot + 1);
    
    // Si hay más de un punto, DEFINITIVAMENTE son separadores de miles
    if (dots > 1) return parseFloat(clean.replace(/\./g, '')) || 0;
    
    // Si hay un solo punto pero tiene 3 dígitos después (ej: 1.500), tratamos como miles
    // EXCEPCIÓN: Si es un número pequeño con decimales (ej: 1.50). 
    // En el contexto de esta App (Cobros), 1.320 suele ser mil trescientos veinte, no uno punto tres.
    if (afterLastDot.length === 3) return parseFloat(clean.replace(/\./g, '')) || 0;
  }

  // Lógica estándar para otros casos
  if (lastDot > lastComma) {
    // El punto es el decimal, quitamos comas
    return parseFloat(clean.replace(/,/g, '')) || 0;
  } else if (lastComma > lastDot) {
    // La coma es el decimal, quitamos puntos y cambiamos coma por punto
    return parseFloat(clean.replace(/\./g, '').replace(',', '.')) || 0;
  }

  const res = parseFloat(clean);
  return isNaN(res) ? 0 : res;
};

/**
 * Returns the tailwind class for the renewal button based on global rules:
 * 0-39 days: Blue
 * Exactly 40 days: Yellow
 * 41-60 days: Orange
 * >60 days: Red
 */
export const getRenewalButtonColor = (maxOverdueDays: number): string => {
  if (maxOverdueDays <= 39) return 'bg-blue-600 hover:bg-blue-700';
  if (maxOverdueDays === 40) return 'bg-yellow-500 hover:bg-yellow-600';
  if (maxOverdueDays <= 60) return 'bg-orange-600 hover:bg-orange-700';
  return 'bg-red-600 hover:bg-red-700';
};

/**
 * Universal Coordinate Parser
 * Safely extracts lat/lng from DD, DMS, DDM or Google Maps links.
 */
export const parseUniversalCoordinates = (input: string | null | undefined): { lat: number, lng: number } | null => {
    if (!input) return null;
    let str = input.trim();

    // 1. Google Maps URL extraction
    const urlMatch = str.match(/(?:q=|@|ll=)(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (urlMatch) {
        return { lat: parseFloat(urlMatch[1]), lng: parseFloat(urlMatch[2]) };
    }

    // 2. Pure Decimal Degrees (DD)
    const ddMatch = str.match(/^(-?\d+\.\d+)[\s,]+(-?\d+\.\d+)$/);
    if (ddMatch) {
        return { lat: parseFloat(ddMatch[1]), lng: parseFloat(ddMatch[2]) };
    }

    // 3. Helper to convert DMS/DDM to decimal
    const parseComponent = (comp: string): number | null => {
        // match degrees, minutes, seconds and direction
        const regex = /(\d+(?:\.\d+)?)°?\s*(?:(\d+(?:\.\d+)?)['′]\s*)?(?:(\d+(?:\.\d+)?)["″]\s*)?([NSEWO])/i;
        const m = comp.match(regex);
        if (!m) return null;

        const deg = parseFloat(m[1]) || 0;
        const min = parseFloat(m[2]) || 0;
        const sec = parseFloat(m[3]) || 0;
        const dir = m[4].toUpperCase();

        let dec = deg + (min / 60) + (sec / 3600);
        if (dir === 'S' || dir === 'W' || dir === 'O') {
            dec = dec * -1;
        }
        return dec;
    };

    let latPart = "";
    let lngPart = "";

    if (str.includes(',')) {
        const parts = str.split(',');
        latPart = parts[0];
        lngPart = parts.slice(1).join(',');
    } else {
        const nsMatch = str.match(/([NS])/i);
        if (nsMatch && nsMatch.index !== undefined) {
            latPart = str.substring(0, nsMatch.index + 1);
            lngPart = str.substring(nsMatch.index + 1);
        } else {
            return null;
        }
    }

    const latDec = parseComponent(latPart);
    const lngDec = parseComponent(lngPart);

    if (latDec !== null && lngDec !== null && !isNaN(latDec) && !isNaN(lngDec)) {
        return { lat: latDec, lng: lngDec };
    }

    return null;
};

export const getCountryTZ = (country: string): string => {
  const tz: Record<string, string> = {
    PY: 'America/Asuncion', CO: 'America/Bogota', MX: 'America/Mexico_City',
    AR: 'America/Argentina/Buenos_Aires', PE: 'America/Lima', CL: 'America/Santiago',
    VE: 'America/Caracas', EC: 'America/Guayaquil', BO: 'America/La_Paz',
    UY: 'America/Montevideo', BR: 'America/Sao_Paulo', DO: 'America/Santo_Domingo',
    GT: 'America/Guatemala', HN: 'America/Tegucigalpa', SV: 'America/El_Salvador',
    NI: 'America/Managua', CR: 'America/Costa_Rica', PA: 'America/Panama',
    CU: 'America/Havana', PR: 'America/Puerto_Rico',
  };
  return tz[country?.toUpperCase()] || 'America/Asuncion';
};

export const getLocalHour = (country: string): number => {
  return parseInt(new Intl.DateTimeFormat('es', { hour: 'numeric', hour12: false, timeZone: getCountryTZ(country) }).format(new Date()), 10);
};

export const getShiftDate = (country: string): string => {
  const localHour = getLocalHour(country);
  const tz = getCountryTZ(country);
  const now = new Date();
  if (localHour < 6) {
      now.setDate(now.getDate() - 1);
  }
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const year = parts.find(p => p.type === 'year')?.value;
  const month = parts.find(p => p.type === 'month')?.value;
  const day = parts.find(p => p.type === 'day')?.value;
  return `${year}-${month}-${day}`;
};

export const normalizeSearchText = (value?: string | null): string =>
  (value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Puntaje de relevancia para búsquedas (menor = más relevante / aparece primero):
 * 0: Coincidencia exacta con el nombre
 * 1: El nombre empieza con el texto buscado
 * 2: Alguna palabra del nombre empieza con el texto buscado (o cédula exacta/prefijo)
 * 3: El texto aparece en medio del nombre
 * 4: Coincide con documento, teléfono o dirección
 * 99: No coincide
 */
export const getSearchRelevanceScore = (
  query: string,
  name?: string | null,
  documentId?: string | null,
  phone?: string | null,
  secondaryPhone?: string | null,
  address?: string | null
): number => {
  const qNorm = normalizeSearchText(query);
  if (!qNorm) return 0;

  const qCompact = qNorm.replace(/\s+/g, '');
  const nameNorm = normalizeSearchText(name);
  const nameCompact = nameNorm.replace(/\s+/g, '');

  if (nameNorm === qNorm || nameCompact === qCompact) return 0;
  if (nameNorm.startsWith(qNorm) || nameCompact.startsWith(qCompact)) return 1;

  if (nameNorm) {
    const words = nameNorm.split(' ');
    for (let i = 0; i < words.length; i++) {
      if (words[i].startsWith(qNorm) || words[i].startsWith(qCompact)) {
        return 2;
      }
    }
    if (nameNorm.includes(qNorm) || nameCompact.includes(qCompact)) return 3;
  }

  const docNorm = (documentId || '').toLowerCase().replace(/\s+/g, '');
  if (docNorm) {
    if (docNorm === qCompact || docNorm.startsWith(qCompact)) return 2;
    if (docNorm.includes(qCompact)) return 4;
  }

  const qDigits = qCompact.replace(/\D/g, '');
  if (qDigits) {
    const phoneNorm = (phone || '').replace(/\D/g, '');
    const secPhoneNorm = (secondaryPhone || '').replace(/\D/g, '');
    if (phoneNorm.includes(qDigits) || secPhoneNorm.includes(qDigits)) return 4;
  }

  if (address) {
    const addrNorm = normalizeSearchText(address);
    const addrCompact = addrNorm.replace(/\s+/g, '');
    if (addrNorm.includes(qNorm) || addrCompact.includes(qCompact)) return 4;
  }

  return 99;
};
