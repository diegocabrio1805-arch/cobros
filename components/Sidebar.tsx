import React, { useState, useEffect } from 'react';
import { CURRENT_VERSION_ID } from '../hooks/useAppInitialization';
import { User, Role, AppState, CountryCode } from '../types';
import { getTranslation } from '../utils/translations';
import { formatCountryTime, getCountryName, getTimeZoneForCountry } from '../utils/helpers';

const SidebarClock: React.FC<{ countryCode: CountryCode }> = React.memo(({ countryCode }) => {
  const [currentDateStr, setCurrentDateStr] = useState<string>('');
  const [currentTimeStr, setCurrentTimeStr] = useState<string>('');

  useEffect(() => {
    const updateDateTime = () => {
      const now = new Date();
      const tz = getTimeZoneForCountry(countryCode);
      const dateOpts: Intl.DateTimeFormatOptions = { timeZone: tz, weekday: 'long', year: 'numeric', month: 'long', day: '2-digit' };
      const timeOpts: Intl.DateTimeFormatOptions = { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false };
      setCurrentDateStr(new Intl.DateTimeFormat('es-ES', dateOpts).format(now).toUpperCase());
      setCurrentTimeStr(new Intl.DateTimeFormat('es-ES', timeOpts).format(now));
    };

    const timer = setInterval(updateDateTime, 1000);
    updateDateTime();
    return () => clearInterval(timer);
  }, [countryCode]);

  return (
    <div className="flex flex-col gap-1.5 text-sky-300">
      <span className="text-[10px] font-black tracking-widest leading-none text-sky-300">{currentDateStr}</span>
      <div className="flex items-center gap-2">
        <i className="fa-regular fa-clock text-xs text-sky-400"></i>
        <span className="text-base font-black font-serif tracking-wider tabular-nums lining-nums leading-none text-sky-200">{currentTimeStr}</span>
      </div>
    </div>
  );
});

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  onLogout: () => void;
  user: User;
  state: AppState;
  isSyncing?: boolean;
  isFullSyncing?: boolean;
  queueLength?: number;
}

const Sidebar: React.FC<SidebarProps> = ({ activeTab, setActiveTab, onLogout, user, state, isSyncing, isFullSyncing, queueLength = 0 }) => {
  const isAdmin = user.role === Role.ADMIN;
  const isManager = user.role === Role.MANAGER;
  const isPowerUser = isAdmin || isManager;
  const isReportsHidden = isManager && !!(user.hideReports ?? user.payConfig?.hideReports);

  const t = getTranslation(state.settings.language).menu;

  const countryCode = state.settings.country as CountryCode;
  const countryName = getCountryName(countryCode);

  const flags: Record<string, string> = {
    AG: '🇦🇬', AR: '🇦🇷', BS: '🇧🇸', BB: '🇧🇧', BZ: '🇧🇿', BO: '🇧🇴', BR: '🇧🇷',
    CA: '🇨🇦', CL: '🇨🇱', CO: '🇨🇴', CR: '🇨🇷', CU: '🇨🇺', DM: '🇩🇲', EC: '🇪🇨',
    SV: '🇸🇻', US: '🇺🇸', GD: '🇬🇩', GT: '🇬🇹', GY: '🇬🇾', HT: '🇭🇹', HN: '🇭🇳',
    JM: '🇯🇲', MX: '🇲🇽', NI: '🇳🇮', PA: '🇵🇦', PY: '🇵🇾', PE: '🇵🇪', DO: '🇩🇴',
    KN: '🇰🇳', VC: '🇻🇨', LC: '🇱🇨', SR: '🇸🇷', TT: '🇹🇹', UY: '🇺🇾', VE: '🇻🇪'
  };

  const iconBase = `${import.meta.env.BASE_URL}icons/metallic/`;
  const menuItems = [
    { id: 'dashboard', icon: 'fa-chart-line', metallic: 'dashboard', label: t.dashboard, powerOnly: true },
    { id: 'clients', icon: 'fa-users', metallic: 'clients', label: t.clients, powerOnly: false },
    { id: 'loans', icon: 'fa-money-bill-wave', metallic: 'loans', label: t.loans, powerOnly: false },
    { id: 'notifications', icon: 'fa-bell', metallic: 'notifications', label: t.notifications, powerOnly: false },
    { id: 'collectors', icon: 'fa-user-gear', metallic: 'collectors', label: t.collectors, powerOnly: true },
    { id: 'performance', icon: 'fa-chart-column', metallic: 'performance', label: t.performance, powerOnly: true },
    { id: 'expenses', icon: 'fa-wallet', metallic: 'expenses', label: t.expenses, powerOnly: true },
    { id: 'simulator', icon: 'fa-calculator', metallic: 'simulator', label: t.simulator, powerOnly: false },
    { id: 'reports', icon: 'fa-file-invoice-dollar', metallic: 'reports', label: t.reports, powerOnly: true },
    { id: 'commission', icon: 'fa-percent', metallic: 'commission', label: t.commission, powerOnly: false },
    { id: 'generator', icon: 'fa-file-signature', metallic: 'generator', label: 'Pagares', powerOnly: false },
    { id: 'profile', icon: 'fa-user-circle', metallic: 'profile', label: t.profile, powerOnly: false },
    { id: 'settings', icon: 'fa-gear', metallic: 'settings', label: t.settings, powerOnly: false },
    { id: 'managers', icon: 'fa-user-tie', metallic: 'collectors', label: t.managers, adminOnly: true },
  ];

  const filteredItems = menuItems.filter(item => {
    if (item.id === 'reports' && isReportsHidden) return false;
    if (item.adminOnly) return isAdmin;
    if (item.powerOnly) return isPowerUser;
    return true;
  });

  const technicalSupportPhone = state.settings.technicalSupportPhone;
  const [isOnline, setIsOnline] = useState(navigator.onLine);

  useEffect(() => {
    const handleStatus = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', handleStatus);
    window.addEventListener('offline', handleStatus);
    return () => {
      window.removeEventListener('online', handleStatus);
      window.removeEventListener('offline', handleStatus);
    };
  }, []);

  return (
    <div className="w-72 bg-slate-500 h-screen sticky top-0 hidden md:flex flex-col text-slate-100 border-r border-slate-600/50 shadow-2xl z-[100]">
      <div className="p-5 border-b border-white/15 space-y-4">
        <div className="w-full rounded-xl overflow-hidden shadow-lg border border-white/15 bg-[#3d4c5d] select-none">
          <img
            src={`${import.meta.env.BASE_URL}icons/logo-navidad.jpg`}
            alt="ANEXO COBRO - Sistema de Cobranza"
            className="w-full h-auto block object-cover"
            loading="eager"
          />
        </div>

        {/* Sección de País y Hora Local - Premium Card */}
        <div className="bg-slate-600/75 rounded-md p-4 border border-white/15 shadow-inner transition-all hover:bg-slate-600 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="text-base font-black text-white uppercase tracking-wider truncate leading-none">{countryName}</span>
            <div className="flex items-center gap-3">
              <div className={`w-2 h-2 rounded-full ${isOnline ? 'bg-sky-400 animate-pulse shadow-[0_0_8px_rgba(56,189,248,0.8)]' : 'bg-red-500'}`}></div>
            </div>
          </div>
          <SidebarClock countryCode={countryCode} />
        </div>
      </div>

      <nav className="flex-1 p-6 space-y-1.5 overflow-y-auto custom-scrollbar">
        {filteredItems.map((item) => (
          <React.Fragment key={item.id}>
            <button
              onClick={() => setActiveTab(item.id)}
              className={`w-full flex items-center gap-4 px-5 py-3.5 rounded-md text-[10px] font-black uppercase tracking-[0.15em] transition-all group relative overflow-hidden ${activeTab === item.id
                ? 'bg-white text-black shadow-lg shadow-black/20'
                : 'bg-slate-900 hover:bg-slate-800 text-white border border-slate-700/80 shadow-sm'
                }`}
            >
              <div className={`w-9 h-9 rounded-lg flex items-center justify-center overflow-hidden shrink-0 transition-all border ${activeTab === item.id ? 'border-slate-300 shadow-sm' : 'border-white/15 group-hover:border-white/30'}`}>
                <img
                  src={`${iconBase}${item.metallic}.png`}
                  alt={item.label}
                  className="w-full h-full object-cover"
                  loading="eager"
                />
              </div>
              <span className="relative z-10">{item.label}</span>
              {activeTab === item.id && (
                <div className="absolute right-0 top-0 bottom-0 w-1 bg-slate-900/30"></div>
              )}
            </button>

            {item.id === 'settings' && isPowerUser && technicalSupportPhone && (
              <div className="px-5 py-4 mt-2 bg-amber-500/5 rounded-md border border-amber-500/10 animate-fadeIn">
                <p className="text-[9px] font-black text-slate-600 uppercase tracking-widest mb-2">Soporte VIP</p>
                <a 
                  href={`https://wa.me/${technicalSupportPhone.replace(/[^\d]/g, '')}?text=${encodeURIComponent("¡Hola! Me comunico desde el panel del sistema Anexo Cobro.")}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm font-black text-amber-400 flex items-center gap-3 hover:text-amber-300 transition-colors"
                >
                  <div className="w-6 h-6 bg-amber-500/20 rounded-md flex items-center justify-center">
                    <i className="fa-brands fa-whatsapp text-xs"></i>
                  </div>
                  {technicalSupportPhone}
                </a>
              </div>
            )}
            
            {item.id === 'settings' && (
              <div className="px-5 py-3">
                <div
                  className={`w-full flex items-center justify-between p-3 rounded-md border transition-all ${isSyncing ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300' : 'bg-white/25 border-black/15 text-black'}`}
                >
                  <div className="flex items-center gap-3">
                    <div className={`w-8 h-8 rounded-md flex items-center justify-center ${isSyncing ? 'bg-emerald-500 text-white animate-pulse' : 'bg-white/60 text-black'}`}>
                      <i className={`fa-solid fa-rotate text-xs ${isSyncing ? 'animate-spin' : ''}`}></i>
                    </div>
                    <div className="flex flex-col">
                      <span className={`text-[9px] font-black uppercase tracking-widest leading-none ${isSyncing ? 'text-emerald-300' : 'text-black'}`}>
                        {isSyncing ? 'Sincronizando...' : 'Online'}
                      </span>
                      <p className={`text-[7px] font-bold uppercase mt-0.5 ${isSyncing ? 'text-emerald-200' : 'text-black/80'}`}>Cloud Sync v2</p>
                    </div>
                  </div>
                  {isSyncing && (
                    <div className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-ping"></div>
                  )}
                </div>
              </div>
            )}
          </React.Fragment>
        ))}
      </nav>

      <div className="p-6 border-t border-white/15 bg-slate-600/50">
        <div 
          className="flex items-center gap-4 p-4 bg-slate-600/75 rounded-md border border-white/15 cursor-pointer hover:bg-slate-600 transition-all group" 
          onClick={() => setActiveTab('profile')}
        >
          <div className="w-12 h-12 rounded-md bg-gradient-to-br from-sky-400 via-blue-600 to-blue-950 border border-sky-300/40 flex items-center justify-center text-white text-lg font-black shadow-lg shadow-blue-900/40 group-hover:scale-105 transition-transform">
            {user.name.charAt(0)}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[11px] font-black text-white truncate uppercase tracking-tighter leading-none">{user.name}</p>
            <div className="flex items-center gap-1.5 mt-1.5">
              <div className="w-1.5 h-1.5 rounded-full bg-sky-400"></div>
              <p className="text-[9px] text-sky-300 font-black uppercase tracking-widest">{user.role}</p>
            </div>
          </div>
        </div>

        <button
          onClick={onLogout}
          disabled={!isOnline || queueLength > 0}
          title={!isOnline ? 'Sin conexión a internet: no puedes cerrar sesión hasta volver a conectarte.' : (queueLength > 0 ? 'Tienes cobros o cambios pendientes de subir al servidor. Conéctate a internet y espera a que sincronice.' : undefined)}
          className={`w-full flex items-center justify-center gap-3 px-5 py-3.5 mt-4 rounded-md text-[10px] font-black transition-all uppercase tracking-[0.2em] border ${
            (!isOnline || queueLength > 0)
              ? 'text-amber-200 bg-amber-500/20 border-amber-300/40 cursor-not-allowed opacity-85'
              : 'bg-gradient-to-b from-red-500 via-red-700 to-red-950 hover:from-red-400 hover:via-red-600 hover:to-red-900 text-white border-red-300/40 shadow-lg shadow-red-950/40 active:scale-95'
          }`}
        >
          <i className={`fa-solid ${(!isOnline || queueLength > 0) ? 'fa-lock' : 'fa-power-off'} text-lg`}></i>
          {queueLength > 0 ? `BLOQUEADO (${queueLength} SIN SUBIR)` : (!isOnline ? 'BLOQUEADO (SIN INTERNET)' : t.logout)}
        </button>
      </div>
    </div>
  );
};

export default Sidebar;
