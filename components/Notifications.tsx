
import React, { useMemo } from 'react';
import { AppState, PaymentStatus, LoanStatus, Role, CollectionLog } from '../types';
import { formatCurrency, getDaysOverdue, calculateTotalPaidFromLogs, normalizePhone } from '../utils/helpers';
import { getTranslation } from '../utils/translations';

interface NotificationsProps {
  state: AppState;
}

const Notifications: React.FC<NotificationsProps> = ({ state }) => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const t = getTranslation(state.settings.language);

  const alerts = useMemo(() => {
    const pendingAlerts: any[] = [];
    const processedClients = new Set<string>();

    const loansSafe = Array.isArray(state.loans) ? state.loans : [];
    const clientsSafe = Array.isArray(state.clients) ? state.clients : [];
    const logsSafe = Array.isArray(state.collectionLogs) ? state.collectionLogs : [];
    const usersSafe = Array.isArray(state.users) ? state.users : [];
    const deletedItemsSafe = Array.isArray(state.deletedItems) ? state.deletedItems : [];

    // IDs marcados como eliminados en la papelera de sincronización (deleted_items)
    const deletedClientIds = new Set<string>();
    const deletedLoanIds = new Set<string>();
    for (let i = 0; i < deletedItemsSafe.length; i++) {
      const d = deletedItemsSafe[i];
      if (!d) continue;
      if (d.tableName === 'clients' && d.recordId) deletedClientIds.add(d.recordId);
      if (d.tableName === 'loans' && d.recordId) deletedLoanIds.add(d.recordId);
    }

    // Construir mapa de clientes válidos de MI CARTERA (misma regla que Cartera General en Clients.tsx)
    const validCollectors = usersSafe.filter(
      u => u && u.role === Role.COLLECTOR && !u.deletedAt && !(u as any).deleted_at
    );
    const validCollectorIds = validCollectors.map(col => col.id.toLowerCase());
    const currentUserId = state.currentUser?.id?.toLowerCase() || '';
    const branchId = ((state.currentUser as any)?.branchId || (state.currentUser as any)?.branch_id || '').toLowerCase();
    const validOwnerIds = new Set<string>([...validCollectorIds, currentUserId, branchId].filter(Boolean));

    const clientsById = new Map<string, any>();
    for (let i = 0; i < clientsSafe.length; i++) {
      const c = clientsSafe[i];
      if (!c) continue;
      if (c.deletedAt || (c as any).deleted_at || c.isHidden || (c as any).is_hidden || deletedClientIds.has(c.id)) {
        continue;
      }
      clientsById.set(c.id, c);
    }

    // Pre-indexar cobros por préstamo para cálculo O(1) del saldo real
    const logsByLoanId = new Map<string, CollectionLog[]>();
    for (let i = 0; i < logsSafe.length; i++) {
      const log = logsSafe[i];
      if (!log || log.deletedAt || (log as any).deleted_at) continue;
      const lId = log.loanId || (log as any).loan_id;
      if (!lId) continue;
      let arr = logsByLoanId.get(lId);
      if (!arr) {
        arr = [];
        logsByLoanId.set(lId, arr);
      }
      arr.push(log);
    }

    for (let i = 0; i < loansSafe.length; i++) {
      const loan = loansSafe[i];
      if (!loan || loan.deletedAt || (loan as any).deleted_at || deletedLoanIds.has(loan.id)) continue;
      if (loan.status !== LoanStatus.ACTIVE && (loan.status as any) !== 'Activo') continue;

      const cId = loan.clientId || (loan as any).client_id;
      const client = clientsById.get(cId);
      if (!client || processedClients.has(client.id)) continue;

      // Verificar que el cliente/crédito pertenezca a la cartera activa del usuario/sucursal
      const addedByLower = (client.addedBy || (client as any).added_by || '').toLowerCase();
      const loanColLower = (loan.collectorId || (loan as any).collector_id || '').toLowerCase();
      if (validOwnerIds.size > 0 && !validOwnerIds.has(addedByLower) && !validOwnerIds.has(loanColLower)) {
        continue;
      }

      // Verificar saldo real con logs (excluir créditos ya liquidados)
      const totalPaid = calculateTotalPaidFromLogs(loan, logsSafe, logsByLoanId.get(loan.id) || []);
      const remainingBalance = Math.max(0, (loan.totalAmount || 0) - totalPaid);
      if (remainingBalance <= 0.01) continue;

      const mDays = getDaysOverdue(loan, state.settings, totalPaid);

      const pendingInst = (Array.isArray(loan.installments) ? loan.installments : []).find(inst => {
        const dueDate = new Date(inst.dueDate.split('T')[0] + 'T00:00:00');
        dueDate.setHours(0, 0, 0, 0);
        return inst.status !== PaymentStatus.PAID && (dueDate <= today || mDays > 0);
      });

      if (pendingInst) {
        processedClients.add(client.id);
        pendingAlerts.push({
          id: `${loan.id}-${pendingInst.number}`,
          client,
          loan,
          installment: pendingInst,
          isOverdue: mDays > 0,
          daysDiff: mDays,
          remainingBalance
        });
      }
    }

    return pendingAlerts.sort((a, b) => (b.isOverdue ? 1 : 0) - (a.isOverdue ? 1 : 0));
  }, [state.loans, state.clients, state.collectionLogs, state.users, state.deletedItems, state.currentUser, state.settings]);

  const sendOverdueSupport = (alert: any) => {
    const { client, daysDiff, remainingBalance } = alert;
    const phoneWithCode = normalizePhone(client.phone || '', state.settings.country);
    const msg = `Hola ${client.name}, te informamos que hoy no se registró tu pago. Tu saldo pendiente es de ${formatCurrency(remainingBalance, state.settings)} y cuentas con ${daysDiff} días de atraso. Por favor, ponte al día para evitar inconvenientes gracias`;
    window.open(`https://wa.me/${phoneWithCode}?text=${encodeURIComponent(msg)}`, '_blank');
  };

  return (
    <div className="space-y-6 animate-fadeIn max-w-4xl mx-auto pb-20">
      <div className="flex justify-between items-center bg-white p-6 rounded-none border border-slate-100 shadow-sm">
        <div>
          <h2 className="text-2xl font-black text-slate-800 uppercase tracking-tight flex items-center gap-3">
            <i className="fa-solid fa-bell text-blue-600 animate-swing"></i>
            {t.notifications.title}
          </h2>
          <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mt-1">{t.notifications.subtitle}</p>
        </div>
        <div className="bg-blue-50 px-4 py-2 rounded-none border border-blue-100">
          <span className="text-sm font-black text-blue-600">{alerts.length} {t.notifications.pending}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4">
        {alerts.length === 0 ? (
          <div className="bg-white py-20 rounded-none border-2 border-dashed border-slate-100 flex flex-col items-center justify-center text-slate-400">
            <i className="fa-solid fa-circle-check text-5xl mb-4 text-green-200"></i>
            <p className="text-lg font-bold">{t.notifications.clean}</p>
          </div>
        ) : (
          alerts.map((alert) => (
            <div key={alert.id} className={`bg-white p-6 rounded-none border border-slate-100 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6 hover:shadow-md transition-all border-l-4 ${alert.isOverdue ? 'border-l-red-500' : 'border-l-amber-500'}`}>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-3 mb-2">
                  <span className={`px-2 py-0.5 rounded-none text-[8px] font-black uppercase ${alert.isOverdue ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'}`}>
                    {alert.isOverdue ? `MORA: ${alert.daysDiff} ${t.notifications.daysLate}` : t.notifications.overdue}
                  </span>
                </div>
                <h4 className="font-black text-xl text-slate-800 uppercase tracking-tighter truncate">{alert.client.name}</h4>
                <p className="text-sm font-black text-blue-600 mt-2">{formatCurrency(alert.installment.amount, state.settings)} ({state.settings.language === 'fr' ? 'Échéance #' : state.settings.language === 'pt' ? 'Parcela #' : 'Cuota #'}{alert.installment.number})</p>
              </div>
              <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto">
                <button
                  onClick={() => sendOverdueSupport(alert)}
                  className="flex-1 md:flex-none flex items-center justify-center gap-2 bg-red-600 hover:bg-red-700 text-white px-6 py-4 rounded-none font-black text-[10px] uppercase tracking-widest shadow-lg shadow-red-600/20 transition-all active:scale-95"
                >
                  <i className="fa-solid fa-file-invoice text-sm"></i>
                  {t.notifications.support}
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export default Notifications;
