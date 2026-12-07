
import React, { useMemo } from 'react';
import { AppState, Role, CollectionLogType, PaymentStatus, LoanStatus, CollectionLog } from '../types';
import { formatCurrency, calculateMonthlyStats, calculateTotalPaidFromLogs, getDaysOverdue, generateAmortizationTable, isHoliday } from '../utils/helpers';
import { getTranslation } from '../utils/translations';
import { saveAndOpenPDF } from '../utils/pdfHelper';
import CollectorComparisons from './CollectorComparisons';

interface CollectorPerformanceProps {
  state: AppState;
}

const CollectorPerformance: React.FC<CollectorPerformanceProps> = ({ state }) => {
  const collectors = useMemo(() => {
    return (Array.isArray(state.users) ? state.users : []).filter(u => {
      if (u.role !== Role.COLLECTOR) return false;
      if (state.currentUser?.role === Role.COLLECTOR) {
        return u.id === state.currentUser?.id;
      }
      return true; // Administrador o Gerente ve a todos
    });
  }, [state.users, state.currentUser]);
  const t = getTranslation(state.settings.language);

  const currentMonth = new Date().getMonth();
  const currentYear = new Date().getFullYear();

  // Pre-indexación O(N + M) en una sola pasada para evitar O(Cobradores × Préstamos × Cobros)
  const statsByCollector = useMemo(() => {
    const loansSafe = Array.isArray(state.loans) ? state.loans : [];
    const logsSafe = Array.isArray(state.collectionLogs) ? state.collectionLogs : [];
    const clientsSafe = Array.isArray(state.clients) ? state.clients : [];

    const loansById = new Map<string, any>();
    const logsByLoanId = new Map<string, CollectionLog[]>();
    const activeLoansByCollector = new Map<string, any[]>();
    const monthlyLogsByCollector = new Map<string, CollectionLog[]>();
    const clientsById = new Map<string, any>();

    for (let i = 0; i < clientsSafe.length; i++) {
      clientsById.set(clientsSafe[i].id, clientsSafe[i]);
    }

    for (let i = 0; i < loansSafe.length; i++) {
      const l = loansSafe[i];
      loansById.set(l.id, l);
    }

    for (let i = 0; i < logsSafe.length; i++) {
      const log = logsSafe[i];
      if (!log || log.deletedAt || (log as any).deleted_at) continue;
      const lId = log.loanId || (log as any).loan_id;
      if (lId) {
        let arr = logsByLoanId.get(lId);
        if (!arr) {
          arr = [];
          logsByLoanId.set(lId, arr);
        }
        arr.push(log);

        const logDate = new Date(log.date);
        if (logDate.getMonth() === currentMonth && logDate.getFullYear() === currentYear) {
          const loan = loansById.get(lId);
          const cId = loan ? ((loan as any).collectorId || (loan as any).collector_id) : undefined;
          if (cId) {
            let mArr = monthlyLogsByCollector.get(cId);
            if (!mArr) {
              mArr = [];
              monthlyLogsByCollector.set(cId, mArr);
            }
            mArr.push(log);
          }
        }
      }
    }

    for (let i = 0; i < loansSafe.length; i++) {
      const l = loansSafe[i];
      const status = (l as any).status;
      if (status !== LoanStatus.ACTIVE && status !== 'Activo') continue;
      const cId = (l as any).collectorId || (l as any).collector_id;
      if (!cId) continue;
      const totalPaid = calculateTotalPaidFromLogs(l, logsSafe, logsByLoanId.get(l.id) || []);
      const isFullyPaid = Math.max(0, l.totalAmount - totalPaid) <= 0.01;
      if (!isFullyPaid) {
        let arr = activeLoansByCollector.get(cId);
        if (!arr) {
          arr = [];
          activeLoansByCollector.set(cId, arr);
        }
        arr.push(l);
      }
    }

    const result = new Map<string, any>();

    collectors.forEach(collector => {
      const collectorId = collector.id;
      const assignedLoans = activeLoansByCollector.get(collectorId) || [];
      const assignedClientIds = new Set<string>();
      for (let i = 0; i < assignedLoans.length; i++) {
        const clientId = (assignedLoans[i] as any).clientId || (assignedLoans[i] as any).client_id;
        if (clientId) assignedClientIds.add(clientId);
      }
      const totalActiveClients = assignedClientIds.size;

      const monthlyLogs = monthlyLogsByCollector.get(collectorId) || [];
      const visitedClientIds = new Set<string>();
      for (let i = 0; i < monthlyLogs.length; i++) {
        const cid = monthlyLogs[i].clientId || (monthlyLogs[i] as any).client_id;
        if (cid) visitedClientIds.add(cid);
      }

      let clientsVisitedCount = 0;
      const missedClients: any[] = [];
      assignedClientIds.forEach(id => {
        if (visitedClientIds.has(id)) {
          clientsVisitedCount++;
        } else {
          const cObj = clientsById.get(id);
          if (cObj) missedClients.push(cObj);
        }
      });

      const monthlyStats = calculateMonthlyStats(loansSafe, logsSafe, currentMonth, currentYear, collectorId);
      const coverage = totalActiveClients > 0 ? (clientsVisitedCount / totalActiveClients) * 100 : 0;
      const allVisited = totalActiveClients > 0 && clientsVisitedCount >= totalActiveClients;

      result.set(collectorId, {
        collectedThisMonth: monthlyStats.collectedThisMonth,
        monthlyGoal: monthlyStats.monthlyGoal,
        moneyNotCollected: monthlyStats.remainingBalance,
        totalActiveClients,
        clientsVisited: clientsVisitedCount,
        missedClients,
        monthlyLogs,
        coverage,
        allVisited
      });
    });

    return result;
  }, [collectors, state.loans, state.collectionLogs, state.clients, currentMonth, currentYear]);

  const handleExportDetailedPDF = async (collector: any, stats: any) => {
    const { jsPDF } = await import('jspdf');
    const doc = new jsPDF();
    const dateStr = new Date().toLocaleDateString(state.settings.language || 'es', { day: '2-digit', month: 'long', year: 'numeric' });

    // --- ESTILO EXCEL ---
    const drawCell = (text: string, x: number, y: number, w: number, h: number, isHeader = false) => {
      doc.setDrawColor(200);
      doc.rect(x, y, w, h);
      if (isHeader) {
        doc.setFillColor(241, 245, 249);
        doc.rect(x, y, w, h, 'F');
        doc.setFont('helvetica', 'bold');
      } else {
        doc.setFont('helvetica', 'normal');
      }
      doc.text(text, x + 2, y + (h / 2) + 1, { maxWidth: w - 4 });
    };

    // Header
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, 210, 40, 'F');
    doc.setTextColor(255);
    doc.setFontSize(20);
    doc.setFont('helvetica', 'bold');
    doc.text(((t as any).performanceDashboard?.pdf?.title || 'REPORTE DE RENDIMIENTO EXCEL'), 105, 20, { align: 'center' });
    doc.setFontSize(10);
    doc.text(`${((t as any).performanceDashboard?.pdf?.collector || 'COBRADOR:')} ${collector.name.toUpperCase()}  |  ${((t as any).performanceDashboard?.pdf?.period || 'PERIODO:')} ${dateStr.toUpperCase()}`, 105, 30, { align: 'center' });

    doc.setTextColor(30);
    let currentY = 50;

    // Resumen General (Excel Style Table)
    doc.setFontSize(12);
    doc.text(((t as any).performanceDashboard?.pdf?.summaryTitle || 'RESUMEN DE GESTIÓN MÓVIL'), 20, currentY);
    currentY += 8;

    const rowH = 10;
    const colW = 60;
    drawCell(((t as any).performanceDashboard?.pdf?.collected || 'RECAUDADO'), 20, currentY, colW, rowH, true);
    drawCell(((t as any).performanceDashboard?.pdf?.notCollected || 'NO RECAUDADO'), 20 + colW, currentY, colW, rowH, true);
    drawCell(((t as any).performanceDashboard?.pdf?.effectiveness || 'EFECTIVIDAD'), 20 + (colW * 2), currentY, colW, rowH, true);
    currentY += rowH;

    const effectiveness = stats.collectedThisMonth > 0 ? Math.round((stats.collectedThisMonth / (stats.collectedThisMonth + stats.moneyNotCollected)) * 100) : 0;
    drawCell(formatCurrency(stats.collectedThisMonth, state.settings), 20, currentY, colW, rowH);
    drawCell(formatCurrency(stats.moneyNotCollected, state.settings), 20 + colW, currentY, colW, rowH);
    drawCell(`${effectiveness}%`, 20 + (colW * 2), currentY, colW, rowH);

    currentY += 25;

    // Tabla 1: Gestiones del Mes
    doc.text(((t as any).performanceDashboard?.pdf?.detailsTitle || 'DETALLE DE REGISTROS (VISITAS CON PAGO/GESTIÓN)'), 20, currentY);
    currentY += 8;

    const logsCols = [40, 90, 40]; // Fecha, Cliente, Monto
    const headers = [
      ((t as any).performanceDashboard?.pdf?.date || 'FECHA'), 
      ((t as any).performanceDashboard?.pdf?.client || 'CLIENTE'), 
      ((t as any).performanceDashboard?.pdf?.amount || 'MONTO')
    ];
    let startX = 20;
    headers.forEach((h, i) => drawCell(h, startX + logsCols.slice(0, i).reduce((a, b) => a + b, 0), currentY, logsCols[i], rowH, true));
    currentY += rowH;

    stats.monthlyLogs.sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime()).slice(0, 20).forEach((log: CollectionLog) => {
      if (currentY > 270) { doc.addPage(); currentY = 20; }
      const client = state.clients.find(c => c.id === log.clientId)?.name || 'Desconocido';
      const logDate = new Date(log.date).toLocaleDateString(state.settings.language || 'es');

      const rowX = 20;
      drawCell(logDate, rowX, currentY, logsCols[0], rowH);
      drawCell(client.substring(0, 30), rowX + logsCols[0], currentY, logsCols[1], rowH);
      drawCell(formatCurrency(log.amount || 0, state.settings), rowX + logsCols[0] + logsCols[1], currentY, logsCols[2], rowH);
      currentY += rowH;
    });

    currentY += 20;

    // Tabla 2: Clientes NO Visitados (CRÍTICO)
    if (currentY > 250) { doc.addPage(); currentY = 20; }
    doc.setTextColor(220, 38, 38);
    doc.text(((t as any).performanceDashboard?.pdf?.criticalTitle || '⚠️ SECCIÓN CRÍTICA: CLIENTES SIN GESTIÓN ESTE MES'), 20, currentY);
    doc.setTextColor(30);
    currentY += 8;

    const missedCols = [70, 65, 35];
    drawCell(((t as any).performanceDashboard?.pdf?.clientName || 'NOMBRE DEL CLIENTE'), 20, currentY, missedCols[0], rowH, true);
    drawCell(((t as any).performanceDashboard?.pdf?.daysWithoutVisit || 'DÍAS SIN GESTIÓN'), 20 + missedCols[0], currentY, missedCols[1], rowH, true);
    drawCell('DÍAS DE ATRASO', 20 + missedCols[0] + missedCols[1], currentY, missedCols[2], rowH, true);
    currentY += rowH;

    stats.missedClients.forEach((client: any) => {
      if (currentY > 270) { doc.addPage(); currentY = 20; }

      const allLogs = state.collectionLogs.filter(l => l.clientId === client.id && !l.deletedAt);
      const lastLog = allLogs.length > 0 ? new Date(Math.max(...allLogs.map(l => new Date(l.date).getTime()))) : null;
      const diff = lastLog ? Math.floor((new Date().getTime() - lastLog.getTime()) / (1000 * 3600 * 24)) : ((t as any).performanceDashboard?.pdf?.never || 'NUNCA');

      const activeLoan = (Array.isArray(state.loans) ? state.loans : []).find(l => 
        (l.clientId === client.id || (l as any).client_id === client.id) && 
        (l.status === LoanStatus.ACTIVE || l.status === 'Activo')
      );
      
      let diasAtrasoReal = 0;
      if (activeLoan) {
        const totalPaid = calculateTotalPaidFromLogs(activeLoan, state.collectionLogs);
        diasAtrasoReal = getDaysOverdue(activeLoan, state.settings, totalPaid);
      }

      drawCell(client.name.substring(0, 35), 20, currentY, missedCols[0], rowH);
      drawCell(`${diff} ${diff !== ((t as any).performanceDashboard?.pdf?.never || 'NUNCA') ? 'días sin gestión de pago' : ''}`.trim(), 20 + missedCols[0], currentY, missedCols[1], rowH);
      drawCell(`${diasAtrasoReal} días atrasado`, 20 + missedCols[0] + missedCols[1], currentY, missedCols[2], rowH);
      currentY += rowH;
    });

    // --- AUDITORÍA COMPLEJA (REPLICACIÓN DE DASHBOARD) ---
    // 1. Logs By Loan Id
    const logsByLoanId = new Map<string, number>();
    state.collectionLogs.forEach(log => {
      if (log.deletedAt) return;
      if (log.type !== CollectionLogType.PAYMENT && String(log.type).toUpperCase() !== 'PAGO') return;
      if (log.isOpening || (log as any).is_opening) return;
      const loanId = log.loanId || log.loan_id;
      if (!loanId) return;
      const amt = typeof log.amount === 'number' ? log.amount : (parseFloat(String(log.amount).replace(/[^\d.-]/g, '')) || 0);
      logsByLoanId.set(loanId, (logsByLoanId.get(loanId) || 0) + amt);
    });

    // 2. Last Visit Map
    const lastVisitMap = new Map<string, number>();
    state.collectionLogs.forEach(log => {
      if (log.deletedAt) return;
      const cId = log.clientId || (log as any).client_id;
      if (!cId) return;
      const time = new Date(log.date || log.createdAt).getTime();
      const current = lastVisitMap.get(cId) || 0;
      if (time > current) {
        lastVisitMap.set(cId, time);
      }
    });

    // 3. Categorización
    const sanos: any[] = [];
    const mora: any[] = [];
    const abandonados: any[] = [];
    const cancelados: any[] = [];

    const uidLower = collector.id.toLowerCase();
    const validClients = state.clients.filter(c => !c.isHidden && !c.deletedAt);
    
    const validClientsForCollector = validClients.filter(c => {
      const addedByLower = (c.addedBy || (c as any).added_by || '').toLowerCase();
      const activeLoan = state.loans.find(l => (l.clientId || (l as any).client_id) === c.id && (l.status === LoanStatus.ACTIVE || l.status === LoanStatus.DEFAULT || l.status === 'Activo'));
      const anyHistoricLoan = state.loans.find(l => (l.clientId || (l as any).client_id) === c.id && (l.collectorId || (l as any).collector_id)?.toLowerCase() === uidLower);
      return addedByLower === uidLower || (activeLoan?.collectorId || (activeLoan as any)?.collector_id)?.toLowerCase() === uidLower || !!anyHistoricLoan;
    });

    validClientsForCollector.forEach(c => {
      const clientLoans = state.loans.filter(l => (l.clientId || (l as any).client_id) === c.id && (l.status === LoanStatus.ACTIVE || l.status === LoanStatus.DEFAULT || l.status === 'Activo'));
      const sortedLoans = clientLoans.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      const activeLoan = sortedLoans[0];
      
      let balance = 0;
      let daysOverdue = 0;
      
      if (activeLoan) {
         const paid = logsByLoanId.get(activeLoan.id) || 0;
         balance = Math.max(0, activeLoan.totalAmount - paid);
         daysOverdue = getDaysOverdue(activeLoan, state.settings, paid);
      }
      
      if (balance > 0.01) {
         const lastVisitTime = lastVisitMap.get(c.id);
         let isAbandoned = false;
         let diffDays = 0;
         if (!lastVisitTime) {
             isAbandoned = true;
         } else {
             diffDays = Math.abs(new Date().getTime() - lastVisitTime) / (1000 * 60 * 60 * 24);
             if (diffDays > 10) isAbandoned = true;
         }
         
         const clientData = { client: c, balance, daysOverdue, lastVisitTime, diffDays };
         
         if (isAbandoned) {
             abandonados.push(clientData);
         } else if (daysOverdue > 35) {
             mora.push(clientData);
         } else {
             sanos.push(clientData);
         }
      } else {
         const allClientLoans = state.loans.filter(l => (l.clientId || (l as any).client_id) === c.id);
         const maxOverdue = allClientLoans.length > 0 ? Math.max(...allClientLoans.map(loan => {
           // Si el crédito sigue activo (aunque el cliente tenga saldo 0 total, este crédito podría estar bugueado)
           if (loan.status === LoanStatus.ACTIVE || loan.status === 'Activo') {
             const p = logsByLoanId.get(loan.id) || 0;
             return getDaysOverdue(loan, state.settings, p);
           }
           
           // Si está pagado, calcular días entre vencimiento teórico y última fecha de pago (cancelación)
           const inicio = new Date(loan.createdAt);
           const amortization = generateAmortizationTable(loan.principal, loan.interestRate, loan.totalInstallments, loan.frequency, inicio, state.settings.country, loan.customHolidays || []);
           const vencimiento = amortization.length > 0 ? new Date(amortization[amortization.length - 1].dueDate) : inicio;
           
           const loanPayments = state.collectionLogs.filter(log => log.loanId === loan.id && log.type === 'PAGO');
           let cancelado: Date | null = null;
           
           if (loanPayments.length > 0) {
             const sorted = loanPayments.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
             cancelado = new Date(sorted[0].date);
           } else if (loan.updatedAt || (loan as any).updated_at) {
             cancelado = new Date(loan.updatedAt || (loan as any).updated_at);
           }

           if (cancelado && cancelado > vencimiento) {
             const country = state.settings?.country || 'PY';
             const customHols = (loan.customHolidays || []).map((h: any) => {
               const d = typeof h === 'string' ? new Date(h) : new Date(h.date || h);
               return d.toISOString().split('T')[0];
             });
             
             let current = new Date(vencimiento);
             current.setDate(current.getDate() + 1);
             current.setHours(0,0,0,0);
             const endDate = new Date(cancelado);
             endDate.setHours(0,0,0,0);
             
             let days = 0;
             while (current <= endDate) {
               const isSunday = current.getDay() === 0;
               const isHol = isHoliday(current, country, customHols);
               if (!isSunday && !isHol) days++;
               current.setDate(current.getDate() + 1);
             }
             return days;
           }
           return 0;
         })) : 0;
         
         cancelados.push({ client: c, maxOverdue });
      }
    });

    // Ordenar Cancelados: menos mora a más mora
    cancelados.sort((a, b) => a.maxOverdue - b.maxOverdue);

    // Helper para dibujar tablas
    const drawCustomTable = (title: string, titleColor: number[], data: any[], type: 'sanos'|'mora'|'abandonados'|'cancelados') => {
      if (data.length === 0) return;
      currentY += 15;
      if (currentY > 260) { doc.addPage(); currentY = 20; }
      
      doc.setTextColor(titleColor[0], titleColor[1], titleColor[2]);
      doc.text(title.toUpperCase(), 20, currentY);
      doc.setTextColor(30);
      currentY += 8;

      let cols = [70, 50, 50]; // Nombre, Dato1, Dato2
      let headers: string[] = [];
      if (type === 'sanos' || type === 'mora') {
        headers = ['NOMBRE DEL CLIENTE', 'SALDO ACTUAL', 'DÍAS DE ATRASO'];
      } else if (type === 'abandonados') {
        headers = ['NOMBRE DEL CLIENTE', 'SALDO ACTUAL', 'DÍAS ABANDONADO'];
      } else if (type === 'cancelados') {
        headers = ['NOMBRE DEL CLIENTE', 'MÁX. ATRASO HISTÓRICO', 'ESTADO'];
      }

      drawCell(headers[0], 20, currentY, cols[0], rowH, true);
      drawCell(headers[1], 20 + cols[0], currentY, cols[1], rowH, true);
      drawCell(headers[2], 20 + cols[0] + cols[1], currentY, cols[2], rowH, true);
      currentY += rowH;

      data.forEach((item: any) => {
        if (currentY > 270) { doc.addPage(); currentY = 20; }
        
        let d1 = '';
        let d2 = '';
        if (type === 'sanos' || type === 'mora' || type === 'abandonados') {
          d1 = formatCurrency(item.balance, state.settings);
          if (type === 'abandonados') {
            d2 = item.lastVisitTime ? `${Math.floor(item.diffDays)} días` : 'NUNCA';
          } else {
            d2 = `${item.daysOverdue} días`;
          }
        } else if (type === 'cancelados') {
          d1 = `${item.maxOverdue} días`;
          d2 = 'CANCELADO';
        }

        drawCell(item.client.name.substring(0, 35), 20, currentY, cols[0], rowH);
        drawCell(d1, 20 + cols[0], currentY, cols[1], rowH);
        drawCell(d2, 20 + cols[0] + cols[1], currentY, cols[2], rowH);
        currentY += rowH;
      });
    };

    drawCustomTable(`AL DÍA (${sanos.length})`, [16, 185, 129], sanos, 'sanos');
    drawCustomTable(`EN MORA (${mora.length})`, [244, 63, 94], mora, 'mora');
    drawCustomTable(`ABANDONADOS (${abandonados.length})`, [245, 158, 11], abandonados, 'abandonados');
    drawCustomTable(`CANCELADOS (${cancelados.length})`, [100, 116, 139], cancelados, 'cancelados');

    currentY += 20;
    if (currentY > 270) { doc.addPage(); currentY = 20; }

    // Footer
    doc.setFontSize(8);
    doc.setTextColor(150);
    doc.text(((t as any).performanceDashboard?.pdf?.footer || 'Este reporte es un documento de control interno generado por ANEXO COBRO.'), 105, 285, { align: 'center' });

    saveAndOpenPDF(doc, `RENDIMIENTO_${collector.name.replace(/\s+/g, '_')}.pdf`);
  };

  return (
    <div className="space-y-6 animate-fadeIn pb-24">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-2xl font-black text-slate-900 uppercase tracking-tighter flex items-center gap-3">
            <i className="fa-solid fa-chart-pie text-blue-600"></i>
            {t.menu.performance}
          </h2>
          <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mt-1">{(t as any).performanceDashboard?.subtitle || 'Análisis de Gestión Mensual'}</p>
        </div>
        <div className="bg-white px-5 py-3 rounded-md border border-slate-100 shadow-sm flex items-center gap-4">
          <div className="text-right">
            <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest">{(t as any).performanceDashboard?.currentPeriod || 'Periodo Actual'}</p>
            <p className="text-xs font-black text-slate-800 uppercase">
              {new Date().toLocaleDateString(state.settings.language || 'es', { month: 'long', year: 'numeric' })}
            </p>
          </div>
          <div className="w-10 h-10 bg-blue-50 text-blue-600 rounded-md flex items-center justify-center">
            <i className="fa-solid fa-calendar-check"></i>
          </div>
        </div>
      </div>

      <CollectorComparisons state={state} />

      <div className="grid grid-cols-1 gap-6">
        {(Array.isArray(collectors) ? collectors : []).length === 0 ? (
          <div className="py-20 bg-white rounded-md border-2 border-dashed border-slate-100 flex flex-col items-center justify-center text-slate-400">
            <i className="fa-solid fa-user-tag text-5xl mb-4 opacity-20"></i>
            <p className="text-lg font-bold">{(t as any).performanceDashboard?.noCollectors || 'No hay cobradores para auditar.'}</p>
          </div>
        ) : (
          (Array.isArray(collectors) ? collectors : []).map(collector => {
            const stats = statsByCollector.get(collector.id) || {
              collectedThisMonth: 0,
              monthlyGoal: 0,
              moneyNotCollected: 0,
              totalActiveClients: 0,
              clientsVisited: 0,
              missedClients: [],
              monthlyLogs: [],
              coverage: 0,
              allVisited: false
            };

            return (
              <div key={collector.id} className="bg-white rounded-md border border-slate-100 shadow-sm overflow-hidden hover:shadow-xl hover:border-blue-100 transition-all duration-300 group">
                <div className="p-8 flex flex-col lg:flex-row gap-8 items-center">
                  {/* Perfil y Cobertura */}
                  <div className="w-full lg:w-1/4 flex flex-col items-center text-center space-y-4 border-b lg:border-b-0 lg:border-r border-slate-100 pb-6 lg:pb-0 lg:pr-8">
                    <div className="relative">
                      <div className="w-20 h-20 bg-slate-900 text-white rounded-md flex items-center justify-center text-3xl font-black shadow-2xl transition-transform group-hover:scale-110 duration-500">
                        {collector.name.charAt(0)}
                      </div>
                      {stats.allVisited && (
                        <div className="absolute -top-2 -right-2 w-8 h-8 bg-emerald-500 text-white rounded-full flex items-center justify-center border-4 border-white shadow-lg animate-bounce">
                          <i className="fa-solid fa-check text-xs"></i>
                        </div>
                      )}
                    </div>
                    <div>
                      <h3 className="text-xl font-black text-slate-800 uppercase tracking-tighter">{collector.name}</h3>
                      <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">{(t as any).performanceDashboard?.routeCollector || 'Cobrador de Ruta'}</p>
                    </div>
                    <div className="w-full space-y-2">
                      <div className="flex justify-between items-end">
                        <p className="text-[8px] font-black text-slate-400 uppercase">{(t as any).performanceDashboard?.visitCoverage || 'Cobertura de Visitas'}</p>
                        <p className={`text-xs font-black ${stats.allVisited ? 'text-emerald-500' : 'text-blue-600'}`}>{Math.round(stats.coverage)}%</p>
                      </div>
                      <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-all duration-1000 ${stats.allVisited ? 'bg-emerald-500' : 'bg-blue-600'}`}
                          style={{ width: `${stats.coverage}%` }}
                        />
                      </div>
                      <p className="text-[8px] font-bold text-slate-400 uppercase">
                        {stats.clientsVisited} {((t as any).performanceDashboard?.activeClientsVisited || 'de {0} clientes activos visitados').replace('{0}', stats.totalActiveClients.toString())}
                      </p>
                    </div>
                  </div>

                  {/* Métricas Financieras Mensuales */}
                  <div className="flex-1 w-full grid grid-cols-1 sm:grid-cols-3 gap-6">
                    <div className="p-6 bg-emerald-50/50 rounded-md border border-emerald-100 flex flex-col justify-between group-hover:bg-emerald-50 transition-colors">
                      <div className="w-10 h-10 bg-emerald-600 text-white rounded-md flex items-center justify-center mb-4 shadow-lg shadow-emerald-500/20">
                        <i className="fa-solid fa-money-bill-trend-up"></i>
                      </div>
                      <div>
                        <p className="text-[9px] font-black text-emerald-600 uppercase tracking-widest mb-1">{(t as any).performanceDashboard?.collectedThisMonth || 'Recaudado este mes'}</p>
                        <p className="text-2xl font-black text-slate-900 tracking-tighter">{formatCurrency(stats.collectedThisMonth, state.settings)}</p>
                      </div>
                    </div>

                    <div className="p-6 bg-red-50/50 rounded-md border border-red-100 flex flex-col justify-between group-hover:bg-red-50 transition-colors">
                      <div className="w-10 h-10 bg-red-600 text-white rounded-md flex items-center justify-center mb-4 shadow-lg shadow-red-500/20">
                        <i className="fa-solid fa-hand-holding-dollar"></i>
                      </div>
                      <div>
                        <p className="text-[9px] font-black text-red-600 uppercase tracking-widest mb-1">{(t as any).performanceDashboard?.notCollectedThisMonth || 'No recaudado (Mes)'}</p>
                        <p className="text-2xl font-black text-slate-900 tracking-tighter">{formatCurrency(stats.moneyNotCollected, state.settings)}</p>
                      </div>
                    </div>

                    <div className="p-6 bg-slate-900 rounded-md text-white flex flex-col justify-between relative overflow-hidden group-hover:shadow-2xl transition-all duration-500">
                      <div className="w-10 h-10 bg-white/20 text-white rounded-md flex items-center justify-center mb-4">
                        <i className="fa-solid fa-star text-amber-400"></i>
                      </div>
                      <div className="relative z-10">
                        <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">{(t as any).performanceDashboard?.goalEffectiveness || 'Efectividad Meta'}</p>
                        <p className="text-2xl font-black text-white tracking-tighter">
                          {stats.monthlyGoal > 0 ? Math.round((stats.collectedThisMonth / stats.monthlyGoal) * 100) : 0}%
                        </p>
                      </div>
                      <i className="fa-solid fa-award absolute -right-4 -bottom-4 text-7xl text-white/5"></i>
                    </div>
                  </div>

                  {/* Status Final */}
                  <div className="w-full lg:w-48 flex flex-col gap-3">
                    <div className={`p-4 rounded-md border text-center ${stats.allVisited ? 'bg-emerald-50 border-emerald-100' : 'bg-red-50 border-red-100 animate-pulse'}`}>
                      <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest mb-1">{(t as any).performanceDashboard?.pendingClients || 'Clientes Pendientes'}</p>
                      <p className={`text-xs font-black uppercase ${stats.allVisited ? 'text-emerald-600' : 'text-red-600'}`}>
                        {stats.allVisited ? ((t as any).performanceDashboard?.yesCompleted || 'SÍ, CUMPLIÓ') : `${stats.missedClients.length} ${((t as any).performanceDashboard?.withoutVisit || 'SIN VISITA')}`}
                      </p>
                    </div>
                    <button
                      onClick={() => handleExportDetailedPDF(collector, stats)}
                      className="w-full py-3 bg-blue-600 text-white rounded-md font-black text-[9px] uppercase tracking-widest shadow-lg shadow-blue-500/20 active:scale-95 transition-all hover:bg-blue-700"
                    >
                      {(t as any).performanceDashboard?.fullDetail || 'DETALLE COMPLETO'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

export default CollectorPerformance;
