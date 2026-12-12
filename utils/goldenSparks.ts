import type React from 'react';

/**
 * Lanza chispas y destellos dorados estilo varita mágica por los cuatro costados del botón pulsado
 * y ejecuta opcionalmente la navegación tras pintar el inicio del destello (~200 ms).
 */
export function spawnGoldenSparks(
  e: React.MouseEvent<HTMLElement>,
  onAfterSpark?: () => void,
  delayMs = 200
): void {
  if (typeof document === 'undefined') {
    onAfterSpark?.();
    return;
  }

  const rect = e.currentTarget.getBoundingClientRect();
  const container = document.createElement('div');
  container.className = 'gold-sparks-layer';

  // Destellos suaves en las cuatro esquinas/bordes del botón
  const edgePoints: Array<[number, number]> = [
    [rect.left + rect.width / 2, rect.top],
    [rect.right, rect.top + rect.height / 2],
    [rect.left + rect.width / 2, rect.bottom],
    [rect.left, rect.top + rect.height / 2],
  ];
  for (const [fx, fy] of edgePoints) {
    const flash = document.createElement('span');
    flash.className = 'gold-wand-flash';
    flash.style.left = `${fx}px`;
    flash.style.top = `${fy}px`;
    container.appendChild(flash);
  }

  // Chispas y estrellitas doradas saliendo hacia afuera por los 4 costados (triple densidad)
  const count = 84;
  for (let i = 0; i < count; i++) {
    const side = i % 4; // 0: arriba, 1: derecha, 2: abajo, 3: izquierda
    const isStar = i % 3 === 0;
    const spark = document.createElement('span');
    spark.className = isStar ? 'gold-spark gold-spark-star' : 'gold-spark';
    if (isStar) spark.textContent = '✦';

    let originX = rect.left;
    let originY = rect.top;
    let tx = 0;
    let ty = 0;

    if (side === 0) {
      originX = rect.left + rect.width * (0.08 + Math.random() * 0.84);
      originY = rect.top;
      tx = (Math.random() - 0.5) * 44;
      ty = -(18 + Math.random() * 40);
    } else if (side === 1) {
      originX = rect.right;
      originY = rect.top + rect.height * (0.1 + Math.random() * 0.8);
      tx = 20 + Math.random() * 52;
      ty = (Math.random() - 0.5) * 38;
    } else if (side === 2) {
      originX = rect.left + rect.width * (0.08 + Math.random() * 0.84);
      originY = rect.bottom;
      tx = (Math.random() - 0.5) * 44;
      ty = 18 + Math.random() * 40;
    } else {
      originX = rect.left;
      originY = rect.top + rect.height * (0.1 + Math.random() * 0.8);
      tx = -(20 + Math.random() * 52);
      ty = (Math.random() - 0.5) * 38;
    }

    const size = isStar ? 9 + Math.random() * 7 : 2.5 + Math.random() * 4.5;
    const duration = 500 + Math.random() * 380;
    const delay = Math.random() * 140;

    spark.style.left = `${originX}px`;
    spark.style.top = `${originY}px`;
    if (isStar) {
      spark.style.fontSize = `${size.toFixed(1)}px`;
    } else {
      spark.style.width = `${size.toFixed(1)}px`;
      spark.style.height = `${size.toFixed(1)}px`;
    }
    spark.style.setProperty('--tx', `${tx.toFixed(1)}px`);
    spark.style.setProperty('--ty', `${ty.toFixed(1)}px`);
    spark.style.setProperty('--rot', `${((Math.random() - 0.5) * 180).toFixed(0)}deg`);
    spark.style.animationDuration = `${duration.toFixed(0)}ms`;
    spark.style.animationDelay = `${delay.toFixed(0)}ms`;
    container.appendChild(spark);
  }

  document.body.appendChild(container);
  // Forzar reflow para que la animación arranque antes de cambiar de pestaña
  void container.offsetWidth;

  if (onAfterSpark) {
    window.setTimeout(() => {
      onAfterSpark();
    }, delayMs);
  }

  window.setTimeout(() => {
    container.remove();
  }, 1150);
}
