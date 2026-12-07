import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { AppState, Client, Role } from '../types';

type GeoPoint = { lat: number; lng: number };
import { compressImage, generateUUID, parseUniversalCoordinates } from '../utils/helpers';
import { getFastLocation } from '../utils/gpsHelper';
import FastInput from './FastInput';

interface QuickAddClientModalProps {
  state: AppState;
  activeLocation: GeoPoint | null;
  onClose: () => void;
  onSaveClient: (client: Client) => Promise<void> | void;
}

type PhotoField = 'profilePic' | 'documentPic' | 'documentBackPic' | 'housePic' | 'businessPic';

const PHOTO_SLOTS: { key: PhotoField; label: string }[] = [
  { key: 'profilePic', label: 'Perfil' },
  { key: 'documentPic', label: 'Cédula' },
  { key: 'documentBackPic', label: 'Cédula Dorso' },
  { key: 'housePic', label: 'Fachada' },
  { key: 'businessPic', label: 'Negocio' },
];

const QuickAddClientModal: React.FC<QuickAddClientModalProps> = ({
  state,
  activeLocation,
  onClose,
  onSaveClient,
}) => {
  const isPowerUser = state.currentUser?.role === Role.ADMIN || state.currentUser?.role === Role.MANAGER;
  const collectors = (Array.isArray(state.users) ? state.users : []).filter(
    u => u && u.role === Role.COLLECTOR && !u.deletedAt && !(u as any).deleted_at
  );

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [secondaryPhone, setSecondaryPhone] = useState('');
  const [homeCity, setHomeCity] = useState('');
  const [homeNeighborhood, setHomeNeighborhood] = useState('');
  const [homeStreetMain, setHomeStreetMain] = useState('');
  const [homeStreetSecondary, setHomeStreetSecondary] = useState('');
  const [houseNumber, setHouseNumber] = useState('');
  const [workCity, setWorkCity] = useState('');
  const [workNeighborhood, setWorkNeighborhood] = useState('');
  const [workStreetMain, setWorkStreetMain] = useState('');
  const [workStreetSecondary, setWorkStreetSecondary] = useState('');
  const [domicilioLocation, setDomicilioLocation] = useState<GeoPoint | undefined>(undefined);
  const [workLocation, setWorkLocation] = useState<GeoPoint | undefined>(undefined);
  const [assignedCollectorId, setAssignedCollectorId] = useState<string>(
    isPowerUser ? (collectors[0]?.id || '') : (state.currentUser?.id || '')
  );
  const [photos, setPhotos] = useState<Record<PhotoField, string>>({
    profilePic: '',
    documentPic: '',
    documentBackPic: '',
    housePic: '',
    businessPic: '',
  });
  const [capturingGps, setCapturingGps] = useState<'home' | 'work' | null>(null);
  const [manualCoordTarget, setManualCoordTarget] = useState<'home' | 'work' | null>(null);
  const [manualCoordInput, setManualCoordInput] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const handleCaptureGps = async (target: 'home' | 'work') => {
    setCapturingGps(target);
    try {
      const loc = await getFastLocation(activeLocation);
      if (loc && loc.lat && loc.lng) {
        if (target === 'home') setDomicilioLocation(loc);
        else setWorkLocation(loc);
      } else {
        alert('No se pudo obtener el GPS. Activa la ubicación del teléfono o ingresa las coordenadas manualmente.');
      }
    } catch {
      alert('Error al capturar la ubicación GPS.');
    } finally {
      setCapturingGps(null);
    }
  };

  const handleApplyManualCoords = () => {
    if (!manualCoordTarget) return;
    const parsed = parseUniversalCoordinates(manualCoordInput);
    if (!parsed) {
      alert('Coordenadas o enlace inválido. Pega un link de Google Maps o formato "-25.30, -57.60".');
      return;
    }
    const loc: GeoPoint = { lat: parsed.lat, lng: parsed.lng };
    if (manualCoordTarget === 'home') setDomicilioLocation(loc);
    else setWorkLocation(loc);
    setManualCoordTarget(null);
    setManualCoordInput('');
  };

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>, field: PhotoField) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const raw = ev.target?.result as string;
      if (!raw) return;
      if (file.type === 'application/pdf') {
        setPhotos(prev => ({ ...prev, [field]: raw }));
        return;
      }
      const compressed = await compressImage(raw);
      setPhotos(prev => ({ ...prev, [field]: compressed }));
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    const cleanFirst = firstName.trim();
    const cleanLast = lastName.trim();
    const cleanPhone = phone.trim();
    if (!cleanFirst) {
      alert('Ingresa el Nombre del cliente.');
      return;
    }
    if (!cleanLast) {
      alert('Ingresa el Apellido del cliente.');
      return;
    }
    if (!cleanPhone) {
      alert('Ingresa el número de WhatsApp del cliente.');
      return;
    }
    const cleanName = `${cleanFirst} ${cleanLast}`;

    setIsSaving(true);
    try {
      const ownerId = isPowerUser
        ? (assignedCollectorId || state.currentUser?.id || '')
        : (state.currentUser?.id || '');

      const formattedHomeAddress = [
        homeStreetMain.trim(),
        houseNumber.trim() ? `N° ${houseNumber.trim()}` : '',
        homeStreetSecondary.trim() ? `c/ ${homeStreetSecondary.trim()}` : '',
        homeNeighborhood.trim(),
        homeCity.trim(),
      ].filter(Boolean).join(', ');

      const formattedWorkAddress = [
        workStreetMain.trim(),
        workStreetSecondary.trim() ? `c/ ${workStreetSecondary.trim()}` : '',
        workNeighborhood.trim(),
        workCity.trim(),
      ].filter(Boolean).join(', ');

      const newClient: Client = {
        id: generateUUID(),
        documentId: '',
        name: cleanName.toUpperCase(),
        phone: cleanPhone,
        secondaryPhone: secondaryPhone.trim(),
        address: formattedHomeAddress || formattedWorkAddress || '---',
        creditLimit: 1000000,
        domicilioLocation,
        location: workLocation,
        locationCoords: workLocation ? `${workLocation.lat}, ${workLocation.lng}` : '',
        particularCity: homeCity.trim(),
        particularNeighborhood: homeNeighborhood.trim(),
        particularStreetMain: homeStreetMain.trim(),
        particularStreetSecondary: homeStreetSecondary.trim(),
        houseNumber: houseNumber.trim(),
        workCity: workCity.trim(),
        workNeighborhood: workNeighborhood.trim(),
        workStreetMain: workStreetMain.trim(),
        workStreetSecondary: workStreetSecondary.trim(),
        profilePic: photos.profilePic,
        documentPic: photos.documentPic,
        documentBackPic: photos.documentBackPic,
        housePic: photos.housePic,
        businessPic: photos.businessPic,
        allowCollectorLocationUpdate: false,
        isActive: true,
        addedBy: ownerId,
      };

      await onSaveClient(newClient);
      alert('Cliente registrado correctamente. Ya aparece en Clientes / Cartera para completar el resto cuando quieras.');
      onClose();
    } catch (err) {
      console.error('[QuickAddClient] Error guardando cliente:', err);
      alert('No se pudo guardar el cliente. Intenta nuevamente.');
    } finally {
      setIsSaving(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-[9999] flex items-center justify-center p-3 md:p-6 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-xl shadow-2xl w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-orange-600 to-amber-500 px-5 py-4 flex items-center justify-between text-white shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-white/20 flex items-center justify-center">
              <i className="fa-solid fa-user-plus text-base"></i>
            </div>
            <div>
              <h3 className="text-sm font-black uppercase tracking-wider leading-none">Agregar Cliente Rápido</h3>
              <p className="text-[10px] font-bold text-orange-100 uppercase tracking-widest mt-1">
                Registro de datos básicos, GPS y fotos
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center transition-colors"
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-4 md:p-5 space-y-4 overflow-y-auto flex-1 bg-slate-50">
          {isPowerUser && (
            <div className="bg-white p-3.5 rounded-xl border border-orange-200 shadow-sm">
              <label className="block text-[10px] font-black text-orange-600 uppercase tracking-widest mb-1.5">
                <i className="fa-solid fa-user-tie mr-1.5"></i>Asignar Cobrador
              </label>
              <select
                value={assignedCollectorId}
                onChange={(e) => setAssignedCollectorId(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 text-xs font-black text-slate-800 uppercase outline-none focus:ring-2 focus:ring-orange-500"
              >
                {collectors.length === 0 && (
                  <option value={state.currentUser?.id || ''}>Sin cobradores (Admin)</option>
                )}
                {collectors.map(col => (
                  <option key={col.id} value={col.id}>
                    {col.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Nombre y Apellido */}
          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1">
                  Nombre *
                </label>
                <FastInput
                  type="text"
                  placeholder="Ej. JUAN"
                  value={firstName}
                  onValueChange={setFirstName}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-bold text-slate-900 uppercase outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
              <div>
                <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1">
                  Apellido *
                </label>
                <FastInput
                  type="text"
                  placeholder="Ej. PÉREZ"
                  value={lastName}
                  onValueChange={setLastName}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-bold text-slate-900 uppercase outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-black text-emerald-600 uppercase tracking-widest mb-1">
                  <i className="fa-brands fa-whatsapp mr-1"></i>Número de WhatsApp *
                </label>
                <FastInput
                  type="tel"
                  inputMode="tel"
                  placeholder="Ej. 0981 000 000"
                  value={phone}
                  onValueChange={setPhone}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label className="block text-[10px] font-black text-blue-600 uppercase tracking-widest mb-1">
                  <i className="fa-solid fa-phone mr-1"></i>Número para Llamadas
                </label>
                <FastInput
                  type="tel"
                  inputMode="tel"
                  placeholder="Ej. 0971 000 000"
                  value={secondaryPhone}
                  onValueChange={setSecondaryPhone}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
          </div>

          {/* Dirección de Casa */}
          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm space-y-2.5">
            <span className="block text-[10px] font-black text-emerald-700 uppercase tracking-widest">
              <i className="fa-solid fa-house mr-1"></i>Dirección de Casa (Particular)
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[9px] font-black text-slate-500 uppercase tracking-widest mb-1">Ciudad</label>
                <FastInput
                  type="text"
                  placeholder="Ej. Asunción"
                  value={homeCity}
                  onValueChange={setHomeCity}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
              <div>
                <label className="block text-[9px] font-black text-slate-500 uppercase tracking-widest mb-1">Barrio</label>
                <FastInput
                  type="text"
                  placeholder="Ej. San Pablo"
                  value={homeNeighborhood}
                  onValueChange={setHomeNeighborhood}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
              <div>
                <label className="block text-[9px] font-black text-slate-500 uppercase tracking-widest mb-1">Calle Principal</label>
                <FastInput
                  type="text"
                  placeholder="Calle principal..."
                  value={homeStreetMain}
                  onValueChange={setHomeStreetMain}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
              <div>
                <label className="block text-[9px] font-black text-slate-500 uppercase tracking-widest mb-1">Calle Secundaria</label>
                <FastInput
                  type="text"
                  placeholder="Casi / esquina..."
                  value={homeStreetSecondary}
                  onValueChange={setHomeStreetSecondary}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[9px] font-black text-slate-500 uppercase tracking-widest mb-1">Nro. de Casa</label>
                <FastInput
                  type="text"
                  placeholder="Ej. 651"
                  value={houseNumber}
                  onValueChange={setHouseNumber}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
            </div>
          </div>

          {/* Dirección de Trabajo */}
          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm space-y-2.5">
            <span className="block text-[10px] font-black text-blue-700 uppercase tracking-widest">
              <i className="fa-solid fa-briefcase mr-1"></i>Dirección de Trabajo (Laboral)
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[9px] font-black text-slate-500 uppercase tracking-widest mb-1">Ciudad</label>
                <FastInput
                  type="text"
                  placeholder="Ej. Fernando de la Mora"
                  value={workCity}
                  onValueChange={setWorkCity}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
              <div>
                <label className="block text-[9px] font-black text-slate-500 uppercase tracking-widest mb-1">Barrio</label>
                <FastInput
                  type="text"
                  placeholder="Ej. Zona Norte"
                  value={workNeighborhood}
                  onValueChange={setWorkNeighborhood}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
              <div>
                <label className="block text-[9px] font-black text-slate-500 uppercase tracking-widest mb-1">Calle Principal</label>
                <FastInput
                  type="text"
                  placeholder="Calle principal..."
                  value={workStreetMain}
                  onValueChange={setWorkStreetMain}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
              <div>
                <label className="block text-[9px] font-black text-slate-500 uppercase tracking-widest mb-1">Calle Secundaria</label>
                <FastInput
                  type="text"
                  placeholder="Casi / esquina..."
                  value={workStreetSecondary}
                  onValueChange={setWorkStreetSecondary}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
            </div>
          </div>

          {/* Ubicaciones GPS */}
          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm space-y-3">
            <span className="block text-[10px] font-black text-slate-500 uppercase tracking-widest">
              Ubicaciones GPS
            </span>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <button
                  type="button"
                  disabled={capturingGps !== null}
                  onClick={() => handleCaptureGps('home')}
                  className={`w-full py-2.5 px-3 rounded-lg font-black text-[10px] uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all active:scale-95 ${
                    domicilioLocation
                      ? 'bg-emerald-600 text-white shadow-md'
                      : 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                  }`}
                >
                  <i className={`fa-solid ${capturingGps === 'home' ? 'fa-spinner animate-spin' : 'fa-house-chimney'}`}></i>
                  {domicilioLocation ? 'GPS Casa OK' : 'Marcar GPS Casa'}
                </button>
                <button
                  type="button"
                  onClick={() => { setManualCoordTarget('home'); setManualCoordInput(''); }}
                  className="w-full py-1.5 px-2 rounded-md border border-dashed border-emerald-300 text-[9px] font-black text-emerald-700 uppercase hover:bg-emerald-50"
                >
                  <i className="fa-solid fa-keyboard mr-1"></i>Ingresar Link/Coord.
                </button>
              </div>

              <div className="space-y-1.5">
                <button
                  type="button"
                  disabled={capturingGps !== null}
                  onClick={() => handleCaptureGps('work')}
                  className={`w-full py-2.5 px-3 rounded-lg font-black text-[10px] uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all active:scale-95 ${
                    workLocation
                      ? 'bg-blue-600 text-white shadow-md'
                      : 'bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100'
                  }`}
                >
                  <i className={`fa-solid ${capturingGps === 'work' ? 'fa-spinner animate-spin' : 'fa-briefcase'}`}></i>
                  {workLocation ? 'GPS Trabajo OK' : 'Marcar GPS Trabajo'}
                </button>
                <button
                  type="button"
                  onClick={() => { setManualCoordTarget('work'); setManualCoordInput(''); }}
                  className="w-full py-1.5 px-2 rounded-md border border-dashed border-blue-300 text-[9px] font-black text-blue-700 uppercase hover:bg-blue-50"
                >
                  <i className="fa-solid fa-keyboard mr-1"></i>Ingresar Link/Coord.
                </button>
              </div>
            </div>

            {manualCoordTarget && (
              <div className="p-2.5 rounded-lg bg-slate-100 border border-slate-200 space-y-2">
                <p className="text-[10px] font-black text-slate-600 uppercase">
                  Pegar Link de Maps o Coordenadas ({manualCoordTarget === 'home' ? 'Casa' : 'Trabajo'})
                </p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={manualCoordInput}
                    onChange={(e) => setManualCoordInput(e.target.value)}
                    placeholder="-25.3012, -57.5812 o link Google Maps"
                    className="flex-1 bg-white border border-slate-300 rounded-md px-2.5 py-1.5 text-xs font-semibold text-slate-800 outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleApplyManualCoords}
                    className="px-3 py-1.5 bg-slate-900 text-white rounded-md text-[10px] font-black uppercase"
                  >
                    OK
                  </button>
                  <button
                    type="button"
                    onClick={() => setManualCoordTarget(null)}
                    className="px-2.5 py-1.5 bg-white border border-slate-300 text-slate-600 rounded-md text-[10px] font-black uppercase"
                  >
                    X
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Documentación Fotográfica (mismos 5 campos que Planilla de Cliente) */}
          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm space-y-2.5">
            <span className="block text-[10px] font-black text-slate-500 uppercase tracking-widest">
              <i className="fa-solid fa-camera mr-1 text-orange-500"></i>Documentación Fotográfica
            </span>
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              {PHOTO_SLOTS.map(({ key, label }) => {
                const val = photos[key];
                return (
                  <label
                    key={key}
                    className="relative flex flex-col items-center justify-center h-20 rounded-lg border-2 border-dashed border-slate-200 bg-slate-50 hover:border-orange-400 cursor-pointer overflow-hidden transition-colors"
                  >
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      className="hidden"
                      onChange={(e) => handlePhotoChange(e, key)}
                    />
                    {val ? (
                      val.startsWith('data:application/pdf') ? (
                        <div className="flex flex-col items-center text-rose-600">
                          <i className="fa-solid fa-file-pdf text-lg"></i>
                          <span className="text-[8px] font-black uppercase mt-1">{label}</span>
                        </div>
                      ) : (
                        <img src={val} alt={label} className="w-full h-full object-cover" />
                      )
                    ) : (
                      <div className="flex flex-col items-center text-slate-400 px-1 text-center">
                        <i className="fa-solid fa-camera text-sm"></i>
                        <span className="text-[8px] font-black uppercase mt-1 leading-tight">{label}</span>
                      </div>
                    )}
                    {val && (
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.preventDefault();
                          ev.stopPropagation();
                          setPhotos(prev => ({ ...prev, [key]: '' }));
                        }}
                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-red-600 text-white text-[9px] flex items-center justify-center shadow"
                        title="Quitar foto"
                      >
                        <i className="fa-solid fa-xmark"></i>
                      </button>
                    )}
                  </label>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            disabled={isSaving}
            className="w-full py-3.5 bg-gradient-to-r from-orange-600 to-amber-500 hover:from-orange-700 hover:to-amber-600 text-white font-black uppercase text-xs tracking-widest rounded-xl shadow-lg active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {isSaving ? <i className="fa-solid fa-spinner animate-spin"></i> : <i className="fa-solid fa-check"></i>}
            <span>{isSaving ? 'Guardando Cliente...' : 'Guardar Cliente'}</span>
          </button>
        </form>
      </div>
    </div>,
    document.body
  );
};

export default QuickAddClientModal;
