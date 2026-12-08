import React, { useEffect, useRef, startTransition, forwardRef, memo } from 'react';
import { flushSync } from 'react-dom';

/**
 * FastInput — Input 100% Nativo No-Controlado ("Zero-Lag") optimizado para Android / Honor MagicOS / SwiftKey / Celia.
 *
 * SOLUCIÓN COMPLETA PARA HONOR MAGIC8 LITE (SwiftKey / Celia / Gboard):
 * 1. Sin `text-transform: uppercase` en Android: en Honor/SwiftKey, CSS `uppercase` desincroniza
 *    el texto visible con el buffer interno del teclado y hace que Backspace (⌫) se trague toques.
 * 2. `autoComplete="off"`, `autoCorrect="off"`, `autoCapitalize="none"`, `spellCheck={false}`:
 *    desactivan la composición predictiva IME en Android WebView / Chrome.
 * 3. `type="number"` en Android → `type="text"` + `inputMode="numeric"` (o `"decimal"` si tiene `step` decimal):
 *    abre el teclado numérico puro sin el bug de Backspace de `<input type="number">` en Android.
 * 4. `onBeforeInput` detectando `inputType.startsWith('delete')` (ya que Android envía `Unidentified`/229
 *    en `onKeyDown` en vez de `'Backspace'`) para posponer cualquier re-render del padre 800ms durante el borrado.
 * 5. `flushActiveOnOutside` solo dispara `flushSync` cuando el usuario toca un botón/enlace/select real,
 *    evitando bloqueos en `touchstart`.
 */
export type FastInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value'> & {
  value?: string | number | readonly string[] | undefined | null;
  onValueChange?: (value: string) => void;
  /** ms de espera tras dejar de escribir antes de actualizar al padre (default: 350ms) */
  delay?: number;
};

const IS_ANDROID = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');

// Un único listener global en fase de captura para volcar el input activo SOLO al tocar un botón/acción real
let activeInputFlush: ((target: EventTarget | null) => void) | null = null;

if (typeof window !== 'undefined') {
  const flushActiveOnOutside = (e: Event) => {
    if (!activeInputFlush) return;
    const target = e.target as HTMLElement | null;
    if (target && typeof target.closest === 'function') {
      const isActionControl = !!target.closest('button, a, [role="button"], select, [type="submit"]');
      if (!isActionControl) return;
    }
    activeInputFlush(e.target);
  };
  window.addEventListener('pointerdown', flushActiveOnOutside, { capture: true, passive: true });
}

const FastInputInner = forwardRef<HTMLInputElement, FastInputProps>(({
  value,
  onValueChange,
  onChange,
  delay = 350,
  onBlur,
  onFocus,
  onKeyDown,
  onBeforeInput,
  onCompositionStart,
  onCompositionEnd,
  type,
  inputMode,
  autoComplete,
  autoCorrect,
  autoCapitalize,
  spellCheck,
  className,
  style,
  step,
  ...rest
}, externalRef) => {
  const external = value === undefined || value === null ? '' : String(value);
  const initialValue = useRef(external);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const focused = useRef(false);
  const dirty = useRef(false);
  const isComposing = useRef(false);
  const pendingAfterComposition = useRef<string | null>(null);
  const lastRawValue = useRef(external);
  const lastCommitted = useRef(external);
  const lastInputStamp = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onValueChangeRef = useRef(onValueChange);
  onValueChangeRef.current = onValueChange;

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Mínimo 350ms al escribir; 800ms durante ráfagas de borrado (⌫) para no interrumpir el IME en Honor/Android
  const effectiveDelay = Math.max(delay, 350);
  const deleteDelay = Math.max(effectiveDelay, 800);

  // En Android, reemplazar type="number" por type="text" + inputMode numérico puro evita el bug de Backspace en Honor/SwiftKey
  const isAndroidNumber = IS_ANDROID && type === 'number';
  const hasDecimalStep = step !== undefined && String(step).includes('.');
  const resolvedType = isAndroidNumber ? 'text' : type;
  const resolvedInputMode = inputMode ?? (isAndroidNumber ? (hasDecimalStep ? 'decimal' : 'numeric') : undefined);

  // En Android, evitar text-transform: uppercase en <input> para no desincronizar SwiftKey / Celia al borrar
  const resolvedClassName = IS_ANDROID && className
    ? className.replace(/\buppercase\b/g, '').trim()
    : className;
  const resolvedStyle = IS_ANDROID
    ? { ...style, textTransform: 'none' as const }
    : style;

  const setRefs = (node: HTMLInputElement | null) => {
    inputRef.current = node;
    if (typeof externalRef === 'function') {
      externalRef(node);
    } else if (externalRef) {
      (externalRef as React.MutableRefObject<HTMLInputElement | null>).current = node;
    }
  };

  const fireCallbacks = (v: string) => {
    lastCommitted.current = v;
    dirty.current = false;
    if (onValueChangeRef.current) {
      onValueChangeRef.current(v);
    }
    if (onChangeRef.current) {
      const el = inputRef.current;
      const numericCandidate = v.replace(',', '.');
      const syntheticTarget = {
        value: v,
        name: el?.name ?? '',
        id: el?.id ?? '',
        type: type ?? el?.type ?? 'text',
        checked: el?.checked ?? false,
        valueAsNumber: v === '' ? NaN : Number(numericCandidate),
      };
      onChangeRef.current({
        target: syntheticTarget,
        currentTarget: syntheticTarget,
        preventDefault: () => {},
        stopPropagation: () => {},
      } as unknown as React.ChangeEvent<HTMLInputElement>);
    }
  };

  const scheduleDelayedCommit = (v: string, waitMs: number) => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      if (isComposing.current) {
        pendingAfterComposition.current = inputRef.current ? inputRef.current.value : v;
        return;
      }
      const latestVal = inputRef.current ? inputRef.current.value : v;
      startTransition(() => {
        fireCallbacks(latestVal);
      });
    }, waitMs);
  };

  const commit = (v: string, immediate = false, isDeleting = false) => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (immediate) {
      pendingAfterComposition.current = null;
      if (dirty.current || v !== lastCommitted.current) {
        try {
          flushSync(() => fireCallbacks(v));
        } catch {
          fireCallbacks(v);
        }
      }
      return;
    }

    dirty.current = true;

    // Nunca disparar re-renders del padre mientras el teclado Honor/SwiftKey está en composición IME
    if (isComposing.current) {
      pendingAfterComposition.current = v;
      return;
    }

    scheduleDelayedCommit(v, isDeleting ? deleteDelay : effectiveDelay);
  };

  // Sincronizar cambios externos (ej. abrir otro cliente o botón "X" de limpiar)
  // NUNCA tocar `el.value` mientras el usuario tiene el foco escribiendo/borrando,
  // salvo que el padre limpie explícitamente el campo a '' desde afuera.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    if (!focused.current) {
      if (el.value !== external) {
        el.value = external;
      }
      lastRawValue.current = external;
      lastCommitted.current = external;
      dirty.current = false;
    } else if (!dirty.current && !isComposing.current && external === '' && lastCommitted.current !== '') {
      el.value = '';
      lastRawValue.current = '';
      lastCommitted.current = '';
    }
  }, [external]);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  return (
    <input
      {...rest}
      step={step}
      className={resolvedClassName}
      style={resolvedStyle}
      type={resolvedType}
      inputMode={resolvedInputMode}
      autoComplete={autoComplete ?? 'off'}
      autoCorrect={autoCorrect ?? 'off'}
      autoCapitalize={autoCapitalize ?? 'none'}
      spellCheck={spellCheck ?? false}
      data-gramm="false"
      ref={setRefs}
      defaultValue={initialValue.current}
      onCompositionStart={e => {
        isComposing.current = true;
        onCompositionStart?.(e);
      }}
      onCompositionEnd={e => {
        isComposing.current = false;
        const val = e.currentTarget.value;
        const isDeleting = val.length < lastRawValue.current.length;
        lastRawValue.current = val;
        if (pendingAfterComposition.current !== null || dirty.current) {
          pendingAfterComposition.current = null;
          commit(val, false, isDeleting);
        }
        onCompositionEnd?.(e);
      }}
      onBeforeInput={(e: any) => {
        const inputType = String(e?.nativeEvent?.inputType || e?.inputType || '');
        if (inputType.startsWith('delete')) {
          if (timer.current) {
            const curVal = inputRef.current ? inputRef.current.value : lastRawValue.current;
            scheduleDelayedCommit(curVal, deleteDelay);
          }
          // RESCATE HONOR / SWIFTKEY / CELIA:
          // Al iniciar el borrado de una palabra, SwiftKey en Honor MagicOS suele tragarse los primeros
          // 3-4 toques de Backspace sin modificar `el.value`. Si 35ms después de `deleteContentBackward`
          // el navegador no cambió `el.value` ni disparó `onChange`, borramos 1 carácter al instante
          // y destrabamos la composición IME desde el primer toque.
          if (IS_ANDROID && inputType === 'deleteContentBackward' && inputRef.current) {
            const el = inputRef.current;
            const prevVal = el.value;
            const stampAtEvent = lastInputStamp.current;
            const selStart = el.selectionStart;
            const selEnd = el.selectionEnd;
            if (prevVal.length > 0) {
              setTimeout(() => {
                if (!inputRef.current || inputRef.current !== el) return;
                if (lastInputStamp.current !== stampAtEvent) return; // El navegador sí procesó el input
                if (el.value !== prevVal) return; // El navegador sí borró

                const start = typeof selStart === 'number' ? selStart : prevVal.length;
                const end = typeof selEnd === 'number' ? selEnd : prevVal.length;
                if (start === 0 && end === 0) return;

                let nextVal: string;
                let nextPos: number;
                if (start !== end) {
                  nextVal = prevVal.slice(0, start) + prevVal.slice(end);
                  nextPos = start;
                } else {
                  nextVal = prevVal.slice(0, start - 1) + prevVal.slice(start);
                  nextPos = start - 1;
                }

                isComposing.current = false;
                el.value = nextVal;
                try {
                  el.setSelectionRange(nextPos, nextPos);
                } catch {
                  // Ignorar si el input no soporta selectionRange
                }
                lastRawValue.current = nextVal;
                lastInputStamp.current = Date.now();
                commit(nextVal, false, true);
              }, 35);
            }
          }
        }
        onBeforeInput?.(e);
      }}
      onChange={e => {
        lastInputStamp.current = Date.now();
        const val = e.currentTarget.value;
        const isDeleting = val.length < lastRawValue.current.length;
        lastRawValue.current = val;
        commit(val, false, isDeleting);
      }}
      onFocus={e => {
        focused.current = true;
        lastRawValue.current = e.currentTarget.value;
        activeInputFlush = (target: EventTarget | null) => {
          const el = inputRef.current;
          if (!el || !dirty.current) return;
          if (target !== el && (!target || !el.contains(target as Node))) {
            isComposing.current = false;
            commit(el.value, true);
          }
        };
        onFocus?.(e);
      }}
      onBlur={e => {
        focused.current = false;
        isComposing.current = false;
        if (activeInputFlush) activeInputFlush = null;
        commit(e.currentTarget.value, true);
        onBlur?.(e);
      }}
      onKeyDown={e => {
        if (e.key === 'Enter' && inputRef.current) {
          isComposing.current = false;
          commit(inputRef.current.value, true);
        } else if (e.key === 'Backspace' && timer.current) {
          scheduleDelayedCommit(inputRef.current ? inputRef.current.value : lastRawValue.current, deleteDelay);
        }
        onKeyDown?.(e);
      }}
    />
  );
});

FastInputInner.displayName = 'FastInput';

const FastInput = memo(FastInputInner);

export default FastInput;
