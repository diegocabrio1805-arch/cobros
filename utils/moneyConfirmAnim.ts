// Animaciones flotantes estilo "Me Gusta" de Instagram al confirmar Pago ($) o No Pago
// Motor 100% autocontenido por requestAnimationFrame con dt acotado (<= 40 ms):
// - Funciona en intentos ilimitados seguidos (sin estado global ni conflictos de CSS @keyframes)
// - Sin filter: drop-shadow ni will-change acumulados (evita límites de capas GPU en Android WebView)
// - Si WhatsApp abre al instante, rAF se pausa solo en segundo plano y retoma al volver.

const MONEY_ICON_DATA = "data:image/png;base64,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";
const NOPAY_GIF_URL = `${(import.meta as any).env?.BASE_URL || './'}icons/no-pay-angry.gif`;
let noPayGifBlob: Blob | null = null;

// Pre-decodificar ambos recursos una sola vez en memoria (y guardar el GIF en Blob para reinicio 100% offline)
if (typeof Image !== 'undefined') {
  const pre1 = new Image();
  pre1.src = MONEY_ICON_DATA;
  const pre2 = new Image();
  pre2.src = NOPAY_GIF_URL;
}
if (typeof fetch !== 'undefined') {
  fetch(NOPAY_GIF_URL)
    .then((r) => (r.ok ? r.blob() : null))
    .then((b) => {
      if (b) noPayGifBlob = b;
    })
    .catch(() => {});
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

// Curva de keyframes idéntica al rebote elástico de Instagram (p de 0 a 1)
const samplePopKeyframes = (p: number): { opacity: number; scale: number; rot: number; y: number } => {
  if (p <= 0.18) {
    const t = p / 0.18;
    const e = 1 - Math.pow(1 - t, 3);
    return { opacity: lerp(0, 1, e), scale: lerp(0.18, 1.22, e), rot: lerp(-14, 7, e), y: lerp(20, 0, e) };
  }
  if (p <= 0.34) {
    const t = (p - 0.18) / 0.16;
    return { opacity: 1, scale: lerp(1.22, 0.94, t), rot: lerp(7, -4, t), y: 0 };
  }
  if (p <= 0.50) {
    const t = (p - 0.34) / 0.16;
    return { opacity: 1, scale: lerp(0.94, 1.06, t), rot: lerp(-4, 0, t), y: 0 };
  }
  if (p <= 0.74) {
    const t = (p - 0.50) / 0.24;
    return { opacity: 1, scale: lerp(1.06, 1.0, t), rot: 0, y: lerp(0, -4, t) };
  }
  const t = Math.min(1, (p - 0.74) / 0.26);
  const e = t * t;
  return { opacity: lerp(1, 0, e), scale: lerp(1.0, 1.26, e), rot: lerp(0, 4, e), y: lerp(-4, -48, e) };
};

const sampleGifKeyframes = (p: number): { opacity: number; scale: number; rot: number; y: number } => {
  if (p <= 0.11) {
    const t = p / 0.11;
    const e = 1 - Math.pow(1 - t, 3);
    return { opacity: lerp(0, 1, e), scale: lerp(0.25, 1.12, e), rot: lerp(-8, 4, e), y: lerp(18, 0, e) };
  }
  if (p <= 0.18) {
    const t = (p - 0.11) / 0.07;
    return { opacity: 1, scale: lerp(1.12, 1.0, t), rot: lerp(4, 0, t), y: 0 };
  }
  if (p <= 0.87) {
    return { opacity: 1, scale: 1.0, rot: 0, y: 0 };
  }
  const t = Math.min(1, (p - 0.87) / 0.13);
  const e = t * t;
  return { opacity: lerp(1, 0, e), scale: lerp(1.0, 1.16, e), rot: 0, y: lerp(0, -32, e) };
};

const spawnCenterPopIcon = (src: string, durationMs = 850, isGif = false): void => {
  if (typeof document === 'undefined' || !document.body) return;

  // Quitar cualquier overlay previo del DOM para mantener siempre 1 sola capa ligera
  const prevOverlays = document.querySelectorAll('[data-anexo-pop-anim="1"]');
  prevOverlays.forEach((el) => {
    try { el.remove(); } catch {}
  });

  const overlay = document.createElement('div');
  overlay.setAttribute('data-anexo-pop-anim', '1');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.style.cssText = [
    'position: fixed',
    'top: 0',
    'left: 0',
    'right: 0',
    'bottom: 0',
    'width: 100%',
    'height: 100%',
    'z-index: 2147483647',
    'pointer-events: none',
    'display: flex',
    'align-items: center',
    'justify-content: center',
    'background: transparent',
    'margin: 0',
    'padding: 0',
  ].join(';');

  const img = document.createElement('img');
  let objectUrl: string | null = null;
  if (isGif && noPayGifBlob && typeof URL !== 'undefined' && URL.createObjectURL) {
    objectUrl = URL.createObjectURL(noPayGifBlob);
    img.src = objectUrl;
  } else {
    img.src = src;
  }
  img.alt = '';
  img.style.cssText = [
    'height: min(56vh, 440px)',
    'width: auto',
    'max-width: 78vw',
    'max-height: 70%',
    'object-fit: contain',
    'background: transparent',
    'border: none',
    'box-shadow: none',
    'opacity: 0',
    'transform: scale(0.18) rotate(-14deg) translateY(20px)',
  ].join(';');

  overlay.appendChild(img);
  document.body.appendChild(overlay);

  const DURATION_MS = durationMs;
  let elapsed = 0;
  let lastTs = 0;
  let rafId = 0;

  const finish = () => {
    if (rafId) cancelAnimationFrame(rafId);
    if (overlay.parentNode) overlay.remove();
    if (objectUrl) {
      try { URL.revokeObjectURL(objectUrl); } catch {}
      objectUrl = null;
    }
  };

  const step = (ts: number) => {
    // Si otro intento más reciente ya removió este overlay, detener este loop limpiamente
    if (!overlay.isConnected) {
      finish();
      return;
    }

    if (lastTs === 0) {
      lastTs = ts;
    } else if (!document.hidden) {
      // Acotar dt a 40ms: si WhatsApp mandó la app a segundo plano, el tiempo NO se desperdicia
      const dt = Math.min(40, Math.max(0, ts - lastTs));
      elapsed += dt;
      lastTs = ts;
    } else {
      lastTs = ts;
    }

    const p = Math.min(1, elapsed / DURATION_MS);
    const k = isGif ? sampleGifKeyframes(p) : samplePopKeyframes(p);
    const tr = `translate3d(0, ${k.y.toFixed(1)}px, 0) scale(${k.scale.toFixed(3)}) rotate(${k.rot.toFixed(1)}deg)`;
    img.style.opacity = k.opacity.toFixed(3);
    img.style.transform = tr;
    (img.style as any).webkitTransform = tr;

    if (p >= 1) {
      finish();
    } else {
      rafId = requestAnimationFrame(step);
    }
  };

  rafId = requestAnimationFrame(step);
};

export const spawnMoneyConfirmAnim = (): void => {
  spawnCenterPopIcon(MONEY_ICON_DATA, 850, false);
};

export const spawnNoPayConfirmAnim = (): void => {
  spawnCenterPopIcon(NOPAY_GIF_URL, 2000, true);
};
