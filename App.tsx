import React, { useState, useEffect, useRef, Suspense } from 'react';
import { lazyWithRetry } from './utils/lazyWithRetry';
import { Role, LoanStatus, CollectionLogType, User, Loan, Client, CollectionLog } from './types';
import { SplashScreen } from '@capacitor/splash-screen';
import { supabase } from './utils/supabaseClient';
import { getTranslation } from './utils/translations';
import { formatCurrency, formatLocalDate } from './utils/helpers';
import { spawnGoldenSparks } from './utils/goldenSparks';
import { useAppInitialization, CURRENT_VERSION_ID } from './hooks/useAppInitialization';
import { useAppSyncEngine } from './hooks/useAppSyncEngine';
import { useAppActions } from './hooks/useAppActions';

import { useGPSWarmer } from './hooks/useGPSWarmer';
import { useLiveTracker } from './hooks/useLiveTracker';

// ── CARGA ESTÁTICA (Eager) ── Solo lo mínimo para arrancar ──
import Sidebar from './components/Sidebar';
import Login from './components/Login';
import FloatingBackButton from './components/FloatingBackButton';
import LocationEnforcer from './components/LocationEnforcer';
import ErrorBoundary from './components/ErrorBoundary';
import LicenseReminder from './components/LicenseReminder';
import AutoUpdater from './components/AutoUpdater';
import AppLoading from './components/AppLoading';

// ── CARGA DIFERIDA (Lazy) ── Todo lo pesado se carga después del arranque ──
// CRÍTICOS del flujo (se descargan en segundo plano, listos cuando el usuario los abre)
const Dashboard = lazyWithRetry(() => import('./components/Dashboard'));
const Clients = lazyWithRetry(() => import('./components/Clients'));
const Loans = lazyWithRetry(() => import('./components/Loans'));
const CollectionRoute = lazyWithRetry(() => import('./components/CollectionRoute'));
const Reports = lazyWithRetry(() => import('./components/Reports'));
const MobileCollectorMode = lazyWithRetry(() => import('./components/MobileCollectorMode'));
const WeatherWidget = lazyWithRetry(() => import('./components/WeatherWidget'));
const HolidaysWidget = lazyWithRetry(() => import('./components/HolidaysWidget'));
const MobileOrdersWidget = lazyWithRetry(() => import('./components/MobileOrdersWidget'));


// ── CARGA DIFERIDA (Lazy) ── Secciones administrativas/secundarias ──
// Solo se descargan la primera vez que el Admin/Manager las abre
const Expenses = lazyWithRetry(() => import('./components/Expenses'));
const CollectorCommission = lazyWithRetry(() => import('./components/CollectorCommission'));
const Collectors = lazyWithRetry(() => import('./components/Collectors'));
const Managers = lazyWithRetry(() => import('./components/Managers'));
const CollectorPerformance = lazyWithRetry(() => import('./components/CollectorPerformance'));
const Notifications = lazyWithRetry(() => import('./components/Notifications'));
const Simulator = lazyWithRetry(() => import('./components/Simulator'));
const Settings = lazyWithRetry(() => import('./components/Settings'));
const Profile = lazyWithRetry(() => import('./components/Profile'));
const Generator = lazyWithRetry(() => import('./components/Generator/Generator'));
const QuickAddClientModal = lazyWithRetry(() => import('./components/QuickAddClientModal'));

const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [showQuickAddClient, setShowQuickAddClient] = useState(false);
  const [initialDossierClientId, setInitialDossierClientId] = useState<string | null>(null);
  const [pullY, setPullY] = useState(0);
  const isPulling = useRef(false);
  const pullStartY = useRef(0);
  const MAX_PULL = 120;
  const REFRESH_THRESHOLD = 80;

  // 1. Initialize State and App Data
  const { state, setState, isInitializing, isSecondaryLoading, resolvedSettings } = useAppInitialization();

  // 2. Initialize Sync Engine
  const sync = useAppSyncEngine(state, setState, resolvedSettings, isInitializing);
  const { isSyncing, isFullSyncing, isOnline, queueLength, filteredState, handleForceSync, handleDeepReset, clearQueue } = sync;

  // 3. Initialize GPS Warmer (Global Background Tracking)
  const activeLocation = useGPSWarmer(state.currentUser);

  // 3.5 Initialize Live Tracker (Broadcasts location for Admins)
  useLiveTracker(state.currentUser, activeLocation);

  // 4. Initialize Actions
  const actions = useAppActions(state, setState, setActiveTab, sync);
  const { 
    handleLogin, handleLogout, addUser, updateUser, deleteUser, updateSettings,
    addClient, addLoan, updateClient, deleteClient, updateLoan, 
    recalculateLoanStatus, deleteLoan: deleteLoanAction, addCollectionAttempt, 
    deleteCollectionLog, updateCollectionLog, addBulkData, updateCollectionLogNotes, 
    addExpense, removeExpense, updateExpense, addIsolatedExpenseAction, removeIsolatedExpenseAction, updateInitialCapital, updateCommissionBrackets, 
    handleSyncUser, deleteRemoteClientAction, renewLoan, checkAndPurgeExpiredCollectors, undoLastBulkImport 
  } = actions;

  // SESSION VALIDATION EFFECT: Prevenir que el dashboard cargue sin sesión de Supabase real.
  // FIX SAMSUNG A02: Los cobradores usan autenticación NATIVA (username/password en profiles),
  // NO Supabase Auth. Por eso getSession() siempre devuelve null para ellos.
  // Antes, en dispositivos lentos (A02), los 8s+5s se cumplían antes de que el sistema
  // detectara que era un cobrador nativo → logout forzado erróneo a los ~60s.
  // Solución: excluir Role.COLLECTOR de esta validación por completo.
  useEffect(() => {
    if (isInitializing) return;
    // Los cobradores tienen su propio sistema de auth en `profiles`. No usar Supabase Auth.
    if (!state.currentUser || state.currentUser.role === Role.COLLECTOR) return;

    let cancelled = false;
    const validateSession = async () => {
      // Delay generoso: protege cold start de Render Y da margen a dispositivos lentos (A02, etc.)
      await new Promise(r => setTimeout(r, 15000));
      if (cancelled) return;
      if (state.currentUser && navigator.onLine) {
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (!session && !cancelled) {
            // Segundo intento: delay extendido para dispositivos lentos
            await new Promise(r => setTimeout(r, 8000));
            const { data: { session: session2 } } = await supabase.auth.getSession();
            if (!session2 && !cancelled) {
              console.warn("[App] Session mismatch confirmed after retry. Forcing login.");
              handleLogout();
            }
          }
        } catch (e) {
          console.warn("[App] Session validation error (possibly offline):", e);
        }
      }
    };
    validateSession();
    return () => { cancelled = true; };
  }, [state.currentUser?.id, state.currentUser?.role, handleLogout, isInitializing]);

  // AUTO-PURGE EXPIRED COLLECTORS (20 DAYS)
  useEffect(() => {
    if (isInitializing || !state.currentUser || state.currentUser.role !== Role.ADMIN) return;
    
    const runPurge = async () => {
      // Retrasar la ejecución para no bloquear el inicio de sesión
      await new Promise(r => setTimeout(r, 10000));
      if (navigator.onLine) {
         await checkAndPurgeExpiredCollectors();
      }
    };
    runPurge();
  }, [state.currentUser?.id, isInitializing]);


  const hasAttemptedInitialSyncRef = useRef(false);
  const lastSyncedUserIdRef = useRef<string | null>(null);

  // GLOBAL EXPOSURE: For legacy handleSync alias support
  useEffect(() => {
    if (isInitializing) return;
    (window as any)._triggerForceSync = () => handleForceSync(true);
    
    // AUTO-SYNC ON EMPTY DATA: Si el usuario entra y no hay datos, forzar una descarga inicial
    // isSecondaryLoading protege este bloque durante la Fase 2 del arranque (evita Full Sync falso)
    if (state.currentUser?.id !== lastSyncedUserIdRef.current) {
      lastSyncedUserIdRef.current = state.currentUser?.id || null;
      hasAttemptedInitialSyncRef.current = false;
    }

    const visibleCount = state.clients.filter(c => c.isActive !== false && !c.deletedAt).length;
    const activeLoansCount = state.loans.filter(l => !l.deletedAt).length;
    if (state.currentUser && (visibleCount === 0 || activeLoansCount === 0) && !isFullSyncing && navigator.onLine && !hasAttemptedInitialSyncRef.current && !isSecondaryLoading) {
      hasAttemptedInitialSyncRef.current = true;
      console.log("[App] No data or missing loans found. Triggering initial full sync...");
      (window as any)._webStartupFullSyncStarted = true; // evita un 2º Full Sync del motor web
      setTimeout(() => {
        handleForceSync(false, "¡Descargando Cartera Completa!", true);
      }, 1500);
    }
  }, [handleForceSync, state.currentUser?.id, state.clients.length, state.loans.length, isFullSyncing, isInitializing, isSecondaryLoading]);

  // BACKGROUND CHUNK PRE-LOADING (Task 2)
  // Precarga los chunks más pesados en segundo plano para que el cambio de pestaña sea instantáneo
  useEffect(() => {
    if (isInitializing || isSecondaryLoading) return;
    
    const prefetchTimer = setTimeout(() => {
      if (state.currentUser?.role === Role.ADMIN || state.currentUser?.role === Role.MANAGER) {
        import('./components/Clients').catch(() => {});
        import('./components/Loans').catch(() => {});
        import('./components/CollectionRoute').catch(() => {});
      } else {
        import('./components/MobileCollectorMode').catch(() => {});
      }
    }, 4000);
    
    return () => clearTimeout(prefetchTimer);
  }, [isInitializing, isSecondaryLoading, state.currentUser?.role]);

  // Removed aggressive Bluetooth initialization here to prevent Samsung A13 Android permissions crash

  // Pull to Refresh Handlers (Zero re-renders on normal taps / input focus)
  const handleTouchStart = (e: React.TouchEvent) => {
    const activeTag = document.activeElement?.tagName;
    if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') {
      isPulling.current = false;
      return;
    }
    if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, button')) {
      isPulling.current = false;
      return;
    }
    if (window.scrollY <= 5) {
      pullStartY.current = e.touches[0].clientY;
      isPulling.current = true;
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!isPulling.current) return;
    const dy = e.touches[0].clientY - pullStartY.current;
    if (dy > 35 && window.scrollY <= 5) {
      setPullY(Math.min((dy - 35) * 0.4, MAX_PULL));
    } else if (dy < 0) {
      isPulling.current = false;
      if (pullY > 0) setPullY(0);
    }
  };

  const handleTouchEnd = () => {
    if (!isPulling.current) return;
    isPulling.current = false;
    if (pullY > REFRESH_THRESHOLD) {
      setPullY(50);
      handleForceSync(false, "¡Sincronizando Todo!", true).finally(() => setPullY(0));
    } else if (pullY > 0) {
      setPullY(0);
    }
  };

  useEffect(() => {
    if (!isInitializing) {
      setTimeout(() => {
        SplashScreen.hide().catch(e => console.log('Splash hide error:', e));
      }, 500);
    }
  }, [isInitializing]);

  if (isInitializing) {
    return <AppLoading />;
  }

  if (!state.currentUser) {
    return (
      <Login 
        onLogin={handleLogin} 
        users={state.users} 
        onGenerateManager={() => { }} 
        onSyncUser={handleSyncUser} 
        onForceSync={() => handleForceSync(true)} 
      />
    );
  }

  const isPowerUser = state.currentUser.role === Role.ADMIN || state.currentUser.role === Role.MANAGER;
  const isAdmin = state.currentUser.role === Role.ADMIN;
  const t = getTranslation(resolvedSettings.language).menu;

  return (
    <ErrorBoundary>
      <AutoUpdater />
      <LocationEnforcer isRequired={!!state.currentUser.requiresLocation} onLocationEnabled={() => { }} />
      <div
        className="flex flex-col md:flex-row min-h-full bg-brushed-metal relative overflow-x-hidden"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        style={{ transform: `translateY(${pullY}px)`, transition: isPulling ? 'none' : 'transform 0.3s ease-out' }}
      >
        {/* Pull Indicator Overlay */}
        <div className="absolute top-0 left-0 right-0 flex justify-center items-center pointer-events-none z-[200]" style={{ height: pullY, opacity: pullY / REFRESH_THRESHOLD, marginTop: -40 }}>
          {pullY > 10 && (
            <div className="p-2 bg-white rounded-full shadow-md">
              <i className={`fa-solid fa-arrows-rotate text-emerald-600 ${pullY > REFRESH_THRESHOLD ? 'animate-spin' : ''}`}></i>
            </div>
          )}
        </div>

        {/* MOBILE HEADER */}
        <header className="md:hidden bg-[#11141d] border-b border-white/10 pt-6 pb-1.5 pr-3 pl-0 h-[132px] sticky top-0 z-[999] shadow-md flex items-center justify-between gap-2">
          <div className="h-full flex items-center min-w-0" onClick={() => isMobileMenuOpen && setIsMobileMenuOpen(false)}>
            <div className="h-full overflow-hidden bg-[#11141d] shrink-0">
              <img
                src={`${import.meta.env.BASE_URL}icons/logo-anio-nuevo.jpg`}
                alt="ANEXO COBRO - Sistema de Cobranza"
                className="h-full w-auto object-cover block"
              />
            </div>
          </div>

          <div className="flex flex-col items-end justify-center gap-1.5 shrink-0 mt-3">
            <div className="flex items-center gap-2">
              {queueLength > 0 && <span className="text-[8px] font-black text-amber-200 bg-amber-500/20 px-1.5 py-0.5 rounded border border-amber-300/40 animate-pulse">{queueLength}</span>}
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-sky-400 via-blue-600 to-blue-950 border border-sky-300/40 shadow-md flex items-center justify-center text-white text-sm font-black" onClick={() => setActiveTab('profile')}>
                {state.currentUser?.name.charAt(0)}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <div className={`w-2 h-2 rounded-full ${isOnline ? 'bg-sky-400 animate-pulse shadow-[0_0_6px_rgba(56,189,248,0.8)]' : 'bg-red-400'}`}></div>
              <span className={`text-[8px] font-black uppercase tracking-widest leading-none ${isOnline ? 'text-sky-300' : 'text-red-300'}`}>
                {isOnline ? 'Conectado' : 'Sin Internet'}
              </span>
            </div>
          </div>

          {/* FLOATING MENU BUTTON (oculto mientras el menú de opciones móvil está abierto) */}
          {!isMobileMenuOpen && (
            <button
              onClick={() => setIsMobileMenuOpen(true)}
              className="md:hidden fixed left-3 top-[140px] z-[1000] w-11 h-11 rounded-2xl flex items-center justify-center transition-all shadow-lg bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-amber-400/40"
            >
              <i className="fa-solid fa-bars-staggered text-base"></i>
            </button>
          )}

          {/* MOBILE MENU OVERLAY */}
          {isMobileMenuOpen && (
            <div className="fixed inset-0 top-[132px] left-0 w-full h-[calc(100vh-132px)] bg-[linear-gradient(180deg,#2d343e_0%,#3c4552_40%,#1c2128_100%)] border-b border-white/15 pt-4 pb-6 px-4 grid grid-cols-2 gap-2 animate-fadeIn shadow-2xl z-[990] overflow-y-auto">
              <div className="col-span-2 mb-2 flex flex-col gap-2">
                <WeatherWidget />
                
                <div className="flex items-center gap-3 bg-slate-800 text-white px-4 py-2 rounded-md shadow-lg border border-white/10">
                  <i className="fa-solid fa-calendar-day text-sky-400 text-xs"></i>
                  <span className="text-[11px] font-bold uppercase tracking-widest opacity-90">
                    {formatLocalDate(new Date(), resolvedSettings.country, { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }, resolvedSettings.language)}
                  </span>
                </div>
                
                <HolidaysWidget countryCode={resolvedSettings.country} />
              </div>
              {[
                { id: 'dashboard', metallic: 'dashboard', label: t.dashboard, powerOnly: true },
                { id: 'clients', metallic: 'clients', label: t.clients, powerOnly: false },
                { id: 'loans', metallic: 'loans', label: t.loans, powerOnly: false },
                { id: 'notifications', metallic: 'notifications', label: t.notifications, powerOnly: false },
                { id: 'collectors', metallic: 'collectors', label: t.collectors, powerOnly: true },
                { id: 'performance', metallic: 'performance', label: t.performance, powerOnly: true },
                { id: 'expenses', metallic: 'expenses', label: t.expenses, powerOnly: true },
                { id: 'simulator', metallic: 'simulator', label: t.simulator, powerOnly: false },
                { id: 'reports', metallic: 'reports', label: t.reports, powerOnly: true },
                { id: 'commission', metallic: 'commission', label: t.commission, powerOnly: false },
                { id: 'generator', metallic: 'generator', label: 'Pagares', powerOnly: false },
                { id: 'profile', metallic: 'profile', label: t.profile, powerOnly: false },
                { id: 'settings', metallic: 'settings', label: t.settings, powerOnly: false },
                { id: 'managers', metallic: 'collectors', label: t.managers, adminOnly: true },
              ].filter(item => {
                const isReportsHidden = state.currentUser?.role === Role.MANAGER && !!(state.currentUser?.hideReports ?? state.currentUser?.payConfig?.hideReports);
                if (item.id === 'reports' && isReportsHidden) return false;
                if (item.adminOnly) return isAdmin;
                if (item.powerOnly) return isPowerUser;
                return true;
              }).map((item) => (
                <button 
                  key={item.id} 
                  onClick={(e) => {
                    spawnGoldenSparks(e, () => {
                      setActiveTab(item.id);
                      setIsMobileMenuOpen(false);
                    });
                  }} 
                  className={`flex items-center gap-2.5 p-2.5 rounded-xl transition-all border ${activeTab === item.id ? 'bg-white text-black border-slate-300 shadow-lg' : 'bg-slate-900 text-white border-slate-700/80 active:bg-slate-800 shadow-sm'}`}
                >
                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center overflow-hidden shrink-0 border ${activeTab === item.id ? 'border-slate-300' : 'border-white/15'}`}>
                    <img
                      src={`${import.meta.env.BASE_URL}icons/metallic/${item.metallic}.png`}
                      alt={item.label}
                      className="w-full h-full object-cover"
                      loading="eager"
                    />
                  </div>
                  <span className="text-[9px] font-black uppercase tracking-wider truncate">{item.label}</span>
                </button>
              ))}
              {(() => {
                const cu = state.currentUser;
                let hideQuickAdd = false;
                if (cu && cu.role === Role.MANAGER) {
                  hideQuickAdd = !!(cu.hideQuickAddClient ?? cu.payConfig?.hideQuickAddClient);
                } else if (cu && cu.role === Role.COLLECTOR) {
                  const mgrId = (cu.managedBy || (cu as any).managed_by || '').toLowerCase();
                  const mgr = mgrId
                    ? (Array.isArray(state.users) ? state.users : []).find(u => u && u.id?.toLowerCase() === mgrId)
                    : undefined;
                  hideQuickAdd = mgr
                    ? !!(mgr.hideQuickAddClient ?? mgr.payConfig?.hideQuickAddClient)
                    : !!(cu.hideQuickAddClient ?? cu.payConfig?.hideQuickAddClient);
                }
                if (hideQuickAdd) return null;
                return (
              <div className="col-span-2 p-1 pb-0">
                <button
                  type="button"
                  onClick={(e) => {
                    spawnGoldenSparks(e, () => {
                      setIsMobileMenuOpen(false);
                      setShowQuickAddClient(true);
                    });
                  }}
                  className="w-full flex items-center justify-between gap-3 p-4 rounded-2xl border border-orange-400/80 bg-gradient-to-r from-orange-500 to-amber-500 text-white shadow-lg shadow-orange-500/25 transition-all active:scale-95 cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center text-white text-lg font-black">
                      <i className="fa-solid fa-plus"></i>
                    </div>
                    <div className="flex flex-col items-start leading-tight">
                      <span className="text-[11px] font-black uppercase tracking-widest">
                        + AGREGAR CLIENTE
                      </span>
                      <span className="text-[8px] font-bold text-orange-100 uppercase tracking-tighter">
                        Registro Rápido (Datos, GPS y Fotos)
                      </span>
                    </div>
                  </div>
                  <i className="fa-solid fa-chevron-right text-xs text-white/80"></i>
                </button>
              </div>
                );
              })()}
              <div className="col-span-2 p-1">
                <button 
                  disabled={isSyncing}
                  onClick={() => handleForceSync(false)}
                  className={`w-full flex items-center justify-between gap-3 p-4 rounded-2xl border transition-all active:scale-95 ${isSyncing ? 'bg-emerald-50 text-emerald-700 border-emerald-200 shadow-inner' : 'bg-white/85 text-black border-black/15 shadow-md cursor-pointer'}`}
                >
                  <div className="flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${isSyncing ? 'bg-emerald-600 text-white animate-pulse' : 'bg-slate-200 text-black'}`}>
                      <i className={`fa-solid fa-sync ${isSyncing ? 'animate-spin' : ''}`}></i>
                    </div>
                    <div className="flex flex-col items-start leading-tight">
                      <span className={`text-[11px] font-black uppercase tracking-widest ${isSyncing ? 'text-emerald-600' : 'text-black'}`}>
                        {isSyncing ? 'SINCRONIZANDO...' : 'SINCRO TURBO (4S)'}
                      </span>
                      <span className={`text-[8px] font-bold uppercase tracking-tighter ${isSyncing ? 'opacity-70' : 'text-black/75'}`}>Automático Total / Manual</span>
                    </div>
                  </div>
                </button>
              </div>
              <button 
                onClick={handleLogout}
                disabled={!isOnline || queueLength > 0}
                title={!isOnline ? 'Sin conexión a internet: no puedes cerrar sesión hasta volver a conectarte' : (queueLength > 0 ? 'Espera a que se suban los pagos pendientes antes de cerrar sesión' : undefined)}
                className={`col-span-2 flex items-center justify-center gap-3 p-4 mt-2 rounded-2xl border font-black uppercase text-[10px] tracking-widest transition-all ${
                  (!isOnline || queueLength > 0)
                    ? 'bg-amber-50 text-amber-700 border-amber-200 opacity-85 cursor-not-allowed'
                    : 'bg-gradient-to-b from-red-500 via-red-700 to-red-950 hover:from-red-400 hover:via-red-600 hover:to-red-900 text-white border-red-300/40 shadow-lg shadow-red-950/40 active:scale-95'
                }`}
              >
                <i className={`fa-solid ${(!isOnline || queueLength > 0) ? 'fa-lock' : 'fa-power-off'}`}></i>
                {queueLength > 0 ? `BLOQUEADO (${queueLength} SIN SUBIR)` : (!isOnline ? 'BLOQUEADO (SIN INTERNET)' : 'CERRAR SESIÓN')}
              </button>
              <MobileOrdersWidget state={filteredState} onCloseMenu={() => setIsMobileMenuOpen(false)} />
            </div>
          )}
        </header>

        <FloatingBackButton 
          onClick={() => setActiveTab(isPowerUser ? 'dashboard' : 'route')} 
          visible={activeTab !== 'dashboard' && activeTab !== 'route'} 
        />
        
        <Sidebar
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          onLogout={handleLogout}
          user={state.currentUser}
          state={filteredState}
          isSyncing={isSyncing}
          isFullSyncing={isFullSyncing}
          queueLength={queueLength}
        />

        <main className={`flex-1 ${activeTab === 'reports' ? 'p-0' : 'p-2 md:p-8'} mobile-scroll-container`}>
          <div className={`${activeTab === 'reports' ? 'w-full' : 'max-w-[1400px] mx-auto'} pb-12`}>
            {/* PERF FIX (12/10): Se quitó el keep-alive (display:none). Montar 4 pantallas pesadas a la vez
                causaba lentitud y el error React #185 en el perfil Administrador. */}
            {/* ErrorBoundary envuelve Suspense para capturar ChunkLoadErrors offline */}
            <ErrorBoundary>
            <Suspense fallback={<div className="flex-1 w-full h-full min-h-[500px] flex items-center justify-center"><div className="w-8 h-8 rounded-full border-4 border-slate-300 border-t-emerald-500 animate-spin"></div></div>}>
            {activeTab === 'dashboard' && isPowerUser && <Dashboard state={filteredState} onViewClientDossier={(clientId) => { setInitialDossierClientId(clientId); setActiveTab('clients'); }} />}
            {activeTab === 'clients' && (
              <Clients 
                state={filteredState} 
                addClient={addClient} 
                addLoan={addLoan} 
                updateClient={updateClient} 
                updateLoan={updateLoan} 
                deleteCollectionLog={deleteCollectionLog} 
                updateCollectionLog={updateCollectionLog} 
                updateCollectionLogNotes={updateCollectionLogNotes} 
                addCollectionAttempt={addCollectionAttempt} 
                globalState={state} 
                onForceSync={handleForceSync} 
                deleteLoan={deleteLoanAction}
                recalculateLoanStatus={recalculateLoanStatus}
                setActiveTab={setActiveTab}
                fetchClientPhotos={sync.fetchClientPhotos}
                deleteClient={deleteClient}
                addBulkData={addBulkData}
                undoLastBulkImport={undoLastBulkImport}
                renewLoan={renewLoan}
                setState={setState}
                pushLoan={sync.pushLoan}
                activeLocation={activeLocation}
                initialDossierClientId={initialDossierClientId}
                onClearInitialDossier={() => setInitialDossierClientId(null)}
              />
            )}
            {activeTab === 'loans' && (
              <Loans 
                state={filteredState} 
                addLoan={addLoan} 
                updateLoanDates={() => { }} 
                addCollectionAttempt={addCollectionAttempt} 
                deleteCollectionLog={deleteCollectionLog} 
                onForceSync={handleForceSync} 
                setActiveTab={setActiveTab}
                activeLocation={activeLocation}
                onUpdateLoan={updateLoan}
              />
            )}
            {activeTab === 'route' && (
              !isPowerUser ? (
                <MobileCollectorMode 
                  state={filteredState} 
                  addCollectionAttempt={addCollectionAttempt} 
                  onForceSync={handleForceSync}
                  activeLocation={activeLocation}
                />
              ) : (
                <CollectionRoute 
                  state={filteredState} 
                  addCollectionAttempt={addCollectionAttempt} 
                  deleteCollectionLog={deleteCollectionLog} 
                  updateClient={updateClient} 
                  deleteClient={deleteRemoteClientAction} 
                  onForceSync={handleForceSync}
                  activeLocation={activeLocation}
                  onUpdateLoan={updateLoan}
                />
              )
            )}
            {activeTab === 'notifications' && <Notifications state={filteredState} />}
            {activeTab === 'expenses' && isPowerUser && (
              <Expenses 
                state={{ ...filteredState, expenses: state.expenses }} 
                addExpense={addExpense} 
                removeExpense={removeExpense} 
                updateExpense={updateExpense}
                addIsolatedExpenseAction={addIsolatedExpenseAction}
                removeIsolatedExpenseAction={removeIsolatedExpenseAction}
                updateInitialCapital={updateInitialCapital} 
                updateUser={updateUser}
                updateSettings={updateSettings}
                onViewClientDossier={(clientId) => {
                  setInitialDossierClientId(clientId);
                  setActiveTab('clients');
                }}
              />
            )}
            {activeTab === 'commission' && (
              <CollectorCommission 
                state={filteredState} 
                setCommissionPercentage={(p) => { 
                  setState(prev => ({ ...prev, commissionPercentage: p })); 
                  setTimeout(() => handleForceSync(true), 200); 
                }} 
                updateCommissionBrackets={updateCommissionBrackets} 
                deleteCollectionLog={deleteCollectionLog} 
                updateUser={updateUser}
              />
            )}
            {activeTab === 'collectors' && (
              <Collectors 
                state={filteredState} 
                onAddUser={addUser} 
                onUpdateUser={updateUser} 
                onDeleteUser={deleteUser} 
                updateSettings={updateSettings} 
                setActiveTab={setActiveTab} 
              />
            )}
            {activeTab === 'managers' && isAdmin && (
              <Managers 
                state={filteredState} 
                onAddUser={addUser} 
                onUpdateUser={updateUser} 
                onDeleteUser={deleteUser} 
                setActiveTab={setActiveTab} 
              />
            )}
            {activeTab === 'performance' && isPowerUser && <CollectorPerformance state={filteredState} />}
            {activeTab === 'simulator' && <Simulator settings={resolvedSettings} state={filteredState} />}
            {activeTab === 'reports' && isPowerUser && !(state.currentUser?.role === Role.MANAGER && !!(state.currentUser?.hideReports ?? state.currentUser?.payConfig?.hideReports)) && <Reports state={filteredState} settings={resolvedSettings} updateClient={updateClient} />}
            {activeTab === 'settings' && (
              <Settings 
                state={filteredState} 
                updateSettings={updateSettings} 
                setActiveTab={setActiveTab} 
                onForceSync={() => handleForceSync(true)} 
                onClearQueue={clearQueue} 
                isOnline={isOnline} 
                isSyncing={isSyncing} 
                isFullSyncing={isFullSyncing} 
                onDeepReset={handleDeepReset} 
              />
            )}
            {activeTab === 'generator' && <Generator settings={resolvedSettings} />}
            {activeTab === 'profile' && <Profile state={filteredState} onUpdateUser={updateUser} />}
            </Suspense>
            </ErrorBoundary>
          </div>
        </main>
        {isPowerUser && <LicenseReminder currentUser={state.currentUser} users={filteredState.users} />}
        {showQuickAddClient && (
          <Suspense fallback={null}>
            <QuickAddClientModal
              state={filteredState}
              activeLocation={activeLocation}
              onClose={() => setShowQuickAddClient(false)}
              onSaveClient={(client) => addClient(client)}
            />
          </Suspense>
        )}
      </div>
    </ErrorBoundary>
  );
};

export default App;





