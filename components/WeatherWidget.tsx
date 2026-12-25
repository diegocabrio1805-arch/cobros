import FastInput from './FastInput';
import React, { useState, useEffect } from 'react';

const WEATHER_CODE_MAP: Record<number, { icon: string, label: string }> = {
  0: { icon: 'fa-sun', label: 'Despejado' },
  1: { icon: 'fa-cloud-sun', label: 'Mayormente despejado' },
  2: { icon: 'fa-cloud-sun', label: 'Parcialmente nublado' },
  3: { icon: 'fa-cloud', label: 'Nublado' },
  45: { icon: 'fa-smog', label: 'Niebla' },
  48: { icon: 'fa-smog', label: 'Niebla escarcha' },
  51: { icon: 'fa-cloud-rain', label: 'Llovizna ligera' },
  53: { icon: 'fa-cloud-rain', label: 'Llovizna moderada' },
  55: { icon: 'fa-cloud-rain', label: 'Llovizna densa' },
  56: { icon: 'fa-cloud-rain', label: 'Llovizna helada ligera' },
  57: { icon: 'fa-cloud-rain', label: 'Llovizna helada densa' },
  61: { icon: 'fa-cloud-showers-heavy', label: 'Lluvia ligera' },
  63: { icon: 'fa-cloud-showers-heavy', label: 'Lluvia moderada' },
  65: { icon: 'fa-cloud-showers-heavy', label: 'Lluvia fuerte' },
  66: { icon: 'fa-cloud-showers-heavy', label: 'Lluvia helada ligera' },
  67: { icon: 'fa-cloud-showers-heavy', label: 'Lluvia helada fuerte' },
  71: { icon: 'fa-snowflake', label: 'Nieve ligera' },
  73: { icon: 'fa-snowflake', label: 'Nieve moderada' },
  75: { icon: 'fa-snowflake', label: 'Nieve fuerte' },
  77: { icon: 'fa-snowflake', label: 'Granos de nieve' },
  80: { icon: 'fa-cloud-showers-heavy', label: 'Chubascos ligeros' },
  81: { icon: 'fa-cloud-showers-heavy', label: 'Chubascos moderados' },
  82: { icon: 'fa-cloud-showers-heavy', label: 'Chubascos violentos' },
  85: { icon: 'fa-snowflake', label: 'Chubascos de nieve ligeros' },
  86: { icon: 'fa-snowflake', label: 'Chubascos de nieve fuertes' },
  95: { icon: 'fa-cloud-bolt', label: 'Tormenta eléctrica' },
  96: { icon: 'fa-cloud-bolt', label: 'Tormenta eléctrica leve' },
  99: { icon: 'fa-cloud-bolt', label: 'Tormenta eléctrica fuerte' },
};

const WEATHER_CACHE_KEY = 'cached_weather_data_v2';
const WEATHER_COORDS_KEY = 'cached_weather_coords_v1';
const WEATHER_TTL_MS = 15 * 60 * 1000; // 15 minutos

interface CachedWeather {
  data: any;
  name: string;
  lat: number;
  lon: number;
  timestamp: number;
}

let memoryWeatherCache: CachedWeather | null = null;

function readWeatherCache(): CachedWeather | null {
  if (memoryWeatherCache?.data) return memoryWeatherCache;
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedWeather;
    if (parsed && parsed.data) {
      memoryWeatherCache = parsed;
      return parsed;
    }
  } catch {}
  return null;
}

function writeWeatherCache(entry: CachedWeather) {
  memoryWeatherCache = entry;
  try {
    localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(entry));
  } catch {}
}

const WeatherWidget: React.FC = () => {
  const initialCache = readWeatherCache();
  const [weatherData, setWeatherData] = useState<any>(() => initialCache?.data ?? null);
  const [locationName, setLocationName] = useState<string>(() => initialCache?.name ?? 'Buscando ubicación...');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(() => !initialCache?.data);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [showHourly, setShowHourly] = useState(false);
  
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showSearchDrop, setShowSearchDrop] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  const loadWeather = async (lat: number, lon: number, name: string, silent = false) => {
    if (!silent) setLoading(true);
    // PARCHE A: AbortController con 5s de timeout para evitar spinner infinito offline
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    try {
      const weatherRes = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,precipitation_probability,weather_code&hourly=temperature_2m,weather_code,uv_index&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max&timezone=auto`,
        { signal: controller.signal }
      );
      const wData = await weatherRes.json();
      setLocationName(name);
      setWeatherData(wData);
      setErrorMsg(null);
      writeWeatherCache({ data: wData, name, lat, lon, timestamp: Date.now() });
    } catch (e: any) {
      if (!readWeatherCache()?.data) {
        if (e.name === 'AbortError') {
          setErrorMsg('Sin conexión · Escribir ciudad manualmente');
        } else {
          setErrorMsg('Error al obtener datos del clima');
        }
      }
    } finally {
      clearTimeout(timeoutId);
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!searchQuery || searchQuery.length < 3) {
      setSearchResults([]);
      setShowSearchDrop(false);
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(searchQuery)}&count=5&language=es&format=json`);
        const data = await res.json();
        setSearchResults(data.results || []);
        setShowSearchDrop(true);
      } catch (e) {
        console.error(e);
      } finally {
        setIsSearching(false);
      }
    }, 500);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  const handleSelectLocation = (loc: any) => {
    const name = `${loc.name}, ${loc.country}`;
    const lat = loc.latitude;
    const lon = loc.longitude;
    localStorage.setItem('manual_weather_location', JSON.stringify({ lat, lon, name }));
    setShowSearchDrop(false);
    setSearchQuery('');
    loadWeather(lat, lon, name);
  };

  useEffect(() => {
    const cached = readWeatherCache();
    if (cached && Date.now() - cached.timestamp < WEATHER_TTL_MS) {
      return;
    }

    const silent = !!cached?.data;

    const savedLoc = localStorage.getItem('manual_weather_location');
    if (savedLoc) {
      try {
        const { lat, lon, name } = JSON.parse(savedLoc);
        loadWeather(lat, lon, name, silent);
        return;
      } catch(e) {}
    }

    const savedGeo = localStorage.getItem(WEATHER_COORDS_KEY);
    if (savedGeo) {
      try {
        const { lat, lon, name } = JSON.parse(savedGeo);
        loadWeather(lat, lon, name, silent);
        return;
      } catch(e) {}
    }

    const checkAndGetLocation = async () => {
      if (!navigator.geolocation) {
        if (!silent) setErrorMsg('Geolocalización no soportada en este navegador');
        setLoading(false);
        return;
      }

      try {
        const result = await navigator.permissions.query({ name: 'geolocation' });
        if (result.state === 'denied') {
          if (!silent) setErrorMsg('ESCRIBIR ubicación o buscar ciudad manualmente');
          setLoading(false);
          return;
        }
      } catch (e) {
        // Ignorar si navigator.permissions no está soportado en este navegador viejo
      }

      navigator.geolocation.getCurrentPosition(
        async (position) => {
          const lat = position.coords.latitude;
          const lon = position.coords.longitude;
          // PARCHE A: AbortController con 5s para reverse geocoding offline
          const geoController = new AbortController();
          const geoTimeoutId = setTimeout(() => geoController.abort(), 5000);
          try {
            const locRes = await fetch(
              `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=es`,
              { signal: geoController.signal }
            );
            const locData = await locRes.json();
            const name = locData.locality || locData.city || locData.principalSubdivision || 'Mi Ubicación';
            try { localStorage.setItem(WEATHER_COORDS_KEY, JSON.stringify({ lat, lon, name })); } catch {}
            loadWeather(lat, lon, name, silent);
          } catch (e: any) {
            if (e.name === 'AbortError') {
              // Sin red pero sí hay coords GPS → cargar clima igualmente con nombre genérico
              loadWeather(lat, lon, 'Mi Ubicación', silent);
            } else {
              if (!silent) setErrorMsg('Error al obtener nombre de ubicación');
              setLoading(false);
            }
          } finally {
            clearTimeout(geoTimeoutId);
          }
        },
        (err) => {
          // Eliminado console.error para no ensuciar consola si se bloquea el GPS
          if (!silent) setErrorMsg('ESCRIBIR ubicación o buscar ciudad manualmente');
          setLoading(false);
        },
        { timeout: 10000 }
      );
    };

    checkAndGetLocation();
  }, []);

  if (loading) {
    return (
      <div className="flex-1 max-w-2xl bg-slate-800/60 rounded-md p-4 border border-white/10 shadow-inner flex items-center justify-center min-h-[90px]">
        <div className="animate-pulse flex items-center gap-2 text-emerald-400">
          <i className="fa-solid fa-spinner fa-spin"></i>
          <span className="text-[10px] font-bold tracking-widest uppercase">Obteniendo clima actual...</span>
        </div>
      </div>
    );
  }

  if (errorMsg || !weatherData) {
    return (
      <div className="flex-1 max-w-2xl bg-slate-900/80 rounded-md p-4 border border-rose-500/20 shadow-inner flex flex-col justify-center min-h-[90px] relative z-[9999]">
        <div className="flex items-center justify-center gap-3 text-white mb-3">
          <i className="fa-solid fa-location-dot animate-bounce text-emerald-400 text-lg"></i>
          <span className="text-sm font-black uppercase tracking-widest drop-shadow-md">{errorMsg || "Ubicación no encontrada"}</span>
        </div>
        <div className="relative z-[9999]">
           <FastInput 
             type="text" 
             placeholder="Buscar ciudad manualmente (ej. Asunción)..." 
             value={searchQuery}
             onChange={(e) => setSearchQuery(e.target.value)}
             className="w-full bg-black border border-white/10 rounded-md py-2.5 px-3 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-500 transition-colors relative z-[9999]"
           />
           {isSearching && <i className="fa-solid fa-spinner fa-spin absolute right-3 top-3 text-emerald-500 text-xs z-[9999]"></i>}
        </div>

        {showSearchDrop && searchResults.length > 0 && (
          <div className="absolute top-[100%] left-0 right-0 mt-2 bg-slate-800 border border-white/10 rounded-md shadow-2xl z-[9999] max-h-[180px] overflow-y-auto custom-scrollbar">
             {searchResults.map((loc) => (
               <button 
                 key={loc.id} 
                 onClick={() => handleSelectLocation(loc)}
                 className="w-full text-left px-3 py-2.5 text-xs text-slate-300 hover:bg-white/10 hover:text-white transition-colors border-b border-white/5 last:border-0"
               >
                 <span className="font-bold text-white">{loc.name}</span>
                 {loc.admin1 && <span className="text-[10px]">, {loc.admin1}</span>}
                 <span className="text-[10px] ml-1 opacity-70">({loc.country})</span>
               </button>
             ))}
          </div>
        )}
      </div>
    );
  }

  const current = weatherData?.current;
  const daily = weatherData?.daily;
  const hourly = weatherData?.hourly;

  // Guard defensivo: si el estado asíncrono aún no resolvió current, esperamos en silencio
  if (!current || current.weather_code === undefined) return null;

  const weatherStatus = WEATHER_CODE_MAP[current.weather_code as keyof typeof WEATHER_CODE_MAP] || { icon: 'fa-cloud', label: 'Desconocido' };

  const getBackgroundImage = (code: number) => {
    const isNight = currentTime.getHours() >= 19 || currentTime.getHours() < 6;
    const base = import.meta.env.BASE_URL || './';
    
    if (code === 0 || code === 1) {
      return isNight ? `${base}weather/night_clear.png` : `${base}weather/sunny.png`;
    }
    if ([2, 3, 45, 48].includes(code)) return `${base}weather/cloudy.png`;
    return `${base}weather/rainy.png`;
  };
  
  const getIconForTime = (icon: string, hours: number) => {
    const isNight = hours >= 19 || hours < 6;
    if (isNight) {
      if (icon === 'fa-sun') return 'fa-moon';
      if (icon === 'fa-cloud-sun') return 'fa-cloud-moon';
    }
    return icon;
  };
  
  const bgImage = getBackgroundImage(current.weather_code);
  const currentIcon = getIconForTime(weatherStatus.icon, currentTime.getHours());

  let startIndex = 0;
  if (hourly && hourly.time) {
     const nowTime = currentTime.getTime();
     startIndex = hourly.time.findIndex((t: string) => new Date(t).getTime() > nowTime) - 1;
     if (startIndex < 0) startIndex = 0;
  }

  const feelsLike =
    current.apparent_temperature !== undefined && current.apparent_temperature !== null
      ? Math.round(current.apparent_temperature)
      : null;

  const rawUv =
    hourly?.uv_index && hourly.uv_index[startIndex] !== undefined && hourly.uv_index[startIndex] !== null
      ? Number(hourly.uv_index[startIndex])
      : daily?.uv_index_max && daily.uv_index_max[0] !== undefined && daily.uv_index_max[0] !== null
        ? Number(daily.uv_index_max[0])
        : null;

  const currentUv = rawUv !== null && Number.isFinite(rawUv) ? Math.round(rawUv) : null;

  const getUvInfo = (uv: number | null) => {
    if (uv === null) return { label: '--', color: 'text-slate-300', bg: 'bg-black/25 border-white/15' };
    if (uv <= 2) return { label: 'Bajo', color: 'text-emerald-400', bg: 'bg-emerald-500/15 border-emerald-400/30' };
    if (uv <= 5) return { label: 'Moderado', color: 'text-yellow-300', bg: 'bg-yellow-500/15 border-yellow-400/30' };
    if (uv <= 7) return { label: 'Alto', color: 'text-orange-400', bg: 'bg-orange-500/15 border-orange-400/30' };
    if (uv <= 10) return { label: 'Muy alto', color: 'text-rose-400', bg: 'bg-rose-500/15 border-rose-400/30' };
    return { label: 'Extremo', color: 'text-fuchsia-400', bg: 'bg-fuchsia-500/15 border-fuchsia-400/30' };
  };
  const uvInfo = getUvInfo(currentUv);

  const handleResetLocation = () => {
    localStorage.removeItem('manual_weather_location');
    setWeatherData(null);
    setSearchQuery('');
    setErrorMsg('Buscar nueva ubicación');
  };

  return (
    <div className="flex-1 w-full max-w-4xl mx-auto xl:mx-0 flex flex-col relative group transition-all z-20">
      <div 
        className={`w-full p-3 border border-white/10 shadow-xl flex flex-col sm:flex-row gap-3 sm:gap-4 overflow-hidden relative transition-all duration-300 ${showHourly ? 'rounded-t-md rounded-b-none border-b-0' : 'rounded-md'}`}
        style={{
          backgroundImage: `url(${bgImage})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
        }}
      >
        {/* Semi-transparent overlay for text readability on bright backgrounds */}
        <div className="absolute inset-0 bg-black/50 group-hover:bg-black/40 transition-colors pointer-events-none z-0"></div>
      
      {/* TODAY WEATHER */}
      <div className="w-full sm:w-[250px] shrink-0 pb-2.5 sm:pb-0 border-b sm:border-b-0 sm:border-r border-white/20 sm:pr-4 flex flex-col justify-center relative z-10 text-shadow-sm">
        <div className="flex items-center justify-between mb-1.5 gap-2">
          <div 
            className="flex items-center gap-1.5 text-slate-300 cursor-pointer hover:text-white transition-colors group/loc min-w-0"
            onClick={handleResetLocation}
            title="Haz clic para cambiar la ubicación"
          >
            <i className="fa-solid fa-location-dot text-[11px] text-emerald-400 group-hover/loc:scale-125 transition-transform shrink-0"></i>
            <span className="text-[11px] font-bold uppercase tracking-widest truncate">{locationName}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-1 text-[10px] font-bold text-blue-400 uppercase tracking-widest drop-shadow-md" title="Probabilidad de Lluvia">
               <i className="fa-solid fa-droplet"></i>
               <span>{current.precipitation_probability || 0}%</span>
            </div>
            <button
              type="button"
              onClick={() => setShowHourly(!showHourly)}
              className="sm:hidden px-1.5 py-0.5 bg-black/40 hover:bg-black/60 rounded text-white/80 hover:text-white text-[9px] font-bold uppercase tracking-wider flex items-center gap-1 transition-colors"
              title="Ver previsión por horas"
            >
              <span>Horas</span>
              <i className={`fa-solid fa-chevron-${showHourly ? 'up' : 'down'} text-[8px]`}></i>
            </button>
          </div>
        </div>
        <div className="flex items-center justify-between sm:justify-center gap-2 sm:gap-4 py-0.5">
          {/* Sensación Térmica (izquierda en móvil) */}
          <div
            className="sm:hidden flex flex-col items-center justify-center bg-black/30 border border-amber-400/25 rounded-md px-2 py-1.5 min-w-[76px] shrink-0"
            title="Sensación térmica actual"
          >
            <span className="text-[8px] font-black uppercase tracking-wider text-amber-300 leading-none flex items-center gap-1">
              <i className="fa-solid fa-temperature-half text-[9px]"></i>
              Sensación
            </span>
            <span className="text-lg font-black text-white font-mono leading-tight mt-0.5 drop-shadow">
              {feelsLike !== null ? `${feelsLike}°` : '--'}
            </span>
            <span className="text-[7.5px] font-bold uppercase tracking-wider text-slate-300 leading-none">
              Térmica
            </span>
          </div>

          {/* Bloque central de temperatura */}
          <div className="flex items-center justify-center gap-2.5 sm:gap-4 min-w-0">
            <div className="w-11 h-11 sm:w-14 sm:h-14 rounded-md bg-white/10 flex items-center justify-center text-white text-2xl sm:text-3xl shadow-inner shrink-0">
              <i className={`fa-solid ${currentIcon}`}></i>
            </div>
            <div className="flex flex-col items-center justify-center">
              <div className="text-4xl sm:text-5xl font-black text-white font-mono leading-none tracking-tighter drop-shadow-md">
                {Math.round(current.temperature_2m)}°
              </div>
              <div className="text-[10px] sm:text-[11px] font-bold text-slate-200 uppercase tracking-widest leading-tight mt-1 text-center">
                {weatherStatus.label}
              </div>
            </div>
          </div>

          {/* Rayos UV (derecha en móvil) */}
          <div
            className={`sm:hidden flex flex-col items-center justify-center border rounded-md px-2 py-1.5 min-w-[76px] shrink-0 ${uvInfo.bg}`}
            title="Índice de rayos UV actual"
          >
            <span className={`text-[8px] font-black uppercase tracking-wider leading-none flex items-center gap-1 ${uvInfo.color}`}>
              <i className="fa-solid fa-sun text-[9px]"></i>
              Rayos UV
            </span>
            <span className="text-lg font-black text-white font-mono leading-tight mt-0.5 drop-shadow">
              {currentUv !== null ? currentUv : '--'}
            </span>
            <span className={`text-[7.5px] font-black uppercase tracking-wider leading-none ${uvInfo.color}`}>
              {uvInfo.label}
            </span>
          </div>
        </div>

        {/* Sensación Térmica y Rayos UV (vista escritorio / PC) */}
        <div className="hidden sm:flex items-center justify-between gap-2 mt-2 pt-1.5 border-t border-white/15">
          <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-200" title="Sensación térmica actual">
            <i className="fa-solid fa-temperature-half text-amber-300 text-[11px]"></i>
            <span className="uppercase tracking-wider text-slate-300">ST</span>
            <span className="font-mono font-black text-white">{feelsLike !== null ? `${feelsLike}°` : '--'}</span>
          </div>
          <div className={`flex items-center gap-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded border ${uvInfo.bg}`} title="Índice de rayos UV actual">
            <i className={`fa-solid fa-sun text-[10px] ${uvInfo.color}`}></i>
            <span className="font-mono font-black text-white">UV {currentUv !== null ? currentUv : '--'}</span>
            <span className={`text-[9px] font-black uppercase tracking-wider ${uvInfo.color}`}>{uvInfo.label}</span>
          </div>
        </div>
      </div>

      {/* 5-DAY FORECAST — 5 columnas completas en móvil para ver todos los días sin recorte */}
      <div className="w-full sm:flex-1 grid grid-cols-5 sm:flex sm:justify-between items-center gap-1 relative z-10 px-0 sm:px-2">
        {[1, 2, 3, 4, 5].map((index) => {
          if (!daily || !daily.time || !daily.time[index]) return null;
          const dateStr = daily.time[index];
          const dateObj = new Date(dateStr + "T00:00:00");
          let dayName = new Intl.DateTimeFormat('es', { weekday: 'short' }).format(dateObj);
          dayName = dayName.replace('.', '');
          dayName = dayName.charAt(0).toUpperCase() + dayName.slice(1);
          
          const code = daily.weather_code[index];
          const stat = WEATHER_CODE_MAP[code as keyof typeof WEATHER_CODE_MAP] || { icon: 'fa-cloud' };
          
          const maxTemp = Math.round(daily.temperature_2m_max[index]);
          const minTemp = Math.round(daily.temperature_2m_min[index]);
          const rain = daily.precipitation_probability_max[index];

          return (
            <div key={index} className="flex flex-col items-center justify-center gap-1 px-0.5 sm:px-3 shrink-0">
              <span className="text-[10px] font-bold text-slate-200 uppercase tracking-wider drop-shadow-sm">{dayName}</span>
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-white/15 flex items-center justify-center text-xs sm:text-sm text-white hover:scale-110 hover:bg-white/25 transition-all cursor-help" title={`${maxTemp}° / ${minTemp}° - Lluvia: ${rain}%`}>
                <i className={`fa-solid ${stat.icon} drop-shadow-md`}></i>
              </div>
              <div className="flex flex-col items-center gap-0 text-[10px] font-mono font-bold tracking-tighter leading-tight drop-shadow-sm">
                <span className="text-white">{maxTemp}°</span>
                <span className="text-slate-300">{minTemp}°</span>
              </div>
            </div>
          );
        })}
      </div>

      <button 
        type="button"
        onClick={() => setShowHourly(!showHourly)}
        className="hidden sm:flex absolute bottom-0 right-0 w-6 h-6 bg-black/30 hover:bg-black/50 rounded-tl-md items-center justify-center text-white/70 hover:text-white transition-colors z-20"
        title="Ver previsión por horas"
      >
         <i className={`fa-solid fa-chevron-${showHourly ? 'up' : 'down'} text-[10px]`}></i>
      </button>
    </div>

    {/* HOURLY FORECAST DRAWER */}
    {showHourly && hourly && (
      <div className="w-full bg-slate-950 border border-white/10 rounded-b-md p-3 overflow-x-auto custom-scrollbar flex gap-4 animate-fadeIn shadow-2xl relative z-10" style={{ marginTop: '-1px' }}>
        {hourly.time.slice(startIndex, startIndex + 24).map((timeStr: string, idx: number) => {
          const date = new Date(timeStr);
          const isNow = idx === 0;
          const hourLabel = isNow ? 'Ahora' : date.toLocaleTimeString('es', {hour: '2-digit', minute:'2-digit', hour12: false});
          
          const code = hourly.weather_code[startIndex + idx];
          const temp = Math.round(hourly.temperature_2m[startIndex + idx]);
          const stat = WEATHER_CODE_MAP[code as keyof typeof WEATHER_CODE_MAP] || { icon: 'fa-cloud' };
          const hourlyIcon = getIconForTime(stat.icon, date.getHours());

          return (
            <div key={idx} className={`flex flex-col items-center gap-2.5 min-w-[50px] shrink-0 ${isNow ? 'bg-white/10 rounded-md p-1.5 -m-1.5' : ''}`}>
              <span className={`text-[10px] font-bold tracking-widest uppercase ${isNow ? 'text-emerald-400' : 'text-slate-300'}`}>{hourLabel}</span>
              <i className={`fa-solid ${hourlyIcon} ${isNow ? 'text-white' : 'text-slate-300'} text-xl drop-shadow-md`}></i>
              <span className={`text-sm font-mono font-black tracking-tighter ${isNow ? 'text-white' : 'text-slate-200'}`}>{temp}°</span>
            </div>
          );
        })}
      </div>
    )}
  </div>
  );
};

export default WeatherWidget;
