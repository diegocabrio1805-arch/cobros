// Animaciones flotantes estilo "Me Gusta" de Instagram al confirmar Pago ($) o No Pago (🚫$)
// 100% autocontenidas con estilos inline + Web Animations API (no dependen de caché de CSS),
// centradas exactamente en el medio de la pantalla, grandes, sin fondo ni bloqueos.

const spawnCenterPopIcon = (iconFile: string, shadowRgba: string): void => {
  if (typeof document === 'undefined') return;

  const baseUrl = (import.meta as any).env?.BASE_URL || './';
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const iconSrc = `${normalizedBase}icons/${iconFile}`;

  const overlay = document.createElement('div');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.style.cssText = [
    'position: fixed',
    'top: 0',
    'left: 0',
    'width: 100vw',
    'height: 100vh',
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
  img.src = iconSrc;
  img.alt = '';
  img.decoding = 'async';
  img.style.cssText = [
    'height: min(60vh, 460px)',
    'width: auto',
    'max-width: 82vw',
    'object-fit: contain',
    'background: transparent',
    'border: none',
    'box-shadow: none',
    `filter: drop-shadow(0 18px 36px ${shadowRgba})`,
    'will-change: transform, opacity',
    'opacity: 0',
  ].join(';');

  overlay.appendChild(img);
  document.body.appendChild(overlay);

  if (typeof img.animate === 'function') {
    img.animate(
      [
        { opacity: 0, transform: 'scale(0.18) rotate(-14deg) translateY(20px)', offset: 0 },
        { opacity: 1, transform: 'scale(1.24) rotate(7deg) translateY(0px)', offset: 0.22 },
        { opacity: 1, transform: 'scale(0.94) rotate(-4deg) translateY(0px)', offset: 0.38 },
        { opacity: 1, transform: 'scale(1.06) rotate(0deg) translateY(0px)', offset: 0.54 },
        { opacity: 1, transform: 'scale(1.00) rotate(0deg) translateY(-4px)', offset: 0.72 },
        { opacity: 0, transform: 'scale(1.28) rotate(4deg) translateY(-54px)', offset: 1 },
      ],
      {
        duration: 950,
        easing: 'cubic-bezier(0.22, 1.35, 0.36, 1)',
        fill: 'forwards',
      }
    );
  } else {
    img.style.opacity = '1';
  }

  window.setTimeout(() => {
    overlay.remove();
  }, 1020);
};

export const spawnMoneyConfirmAnim = (): void => {
  spawnCenterPopIcon('money-confirm.png?v=3', 'rgba(16, 185, 129, 0.6)');
};

export const spawnNoPayConfirmAnim = (): void => {
  spawnCenterPopIcon('no-pay-confirm.png?v=1', 'rgba(239, 68, 68, 0.55)');
};
