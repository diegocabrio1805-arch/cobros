import React, { useEffect, useRef, startTransition, forwardRef, memo } from 'react';
import { flushSync } from 'react-dom';

/**
 * FastInput — Input 100% Nativo No-Controlado ("Zero-Lag") optimizado para Android / Honor MagicOS / SwiftKey / Celia.
 *
 * POR QUÉ FALLABA EL BORRADO (BACKSPACE ⌫) EN HONOR MAGIC LITE:
 * 1. Teclados Honor (Celia / SwiftKey / Gboard) abren una sesión de composición IME predictiva
 *    cuando el <input> no desactiva explícitamente autoCorrect / spellCheck / autoComplete / autoCapitalize.
 *    Si React re-renderiza el padre mientras el usuario borra, el WebView reinicia el InputConnection
 *    y se traga las pulsaciones de ⌫ (obligando a apretar 6-8 veces).
 * 2. En Android Chromium/WebView, `<input type="number">` tiene un bug conocido de Backspace con teclados
 *    Honor/Huawei. Usar `type="text"` con `inputMode="decimal"` en Android muestra el mismo teclado numérico
 *    pero permite borrar cada dígito al primer toque sin trabas.
 * 3. Ráfagas de Backspace disparaban re-renders del componente padre (Clients/Loans) a los 350ms,
 *    congelando el teclado mientras el usuario seguía borrando.
 */
export type FastInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value'> & {
  value?: string | number | readonly string[] | undefined | null;
  onValueChange?: (value: string) => void;
  /** ms de espera tras dejar de escribir antes de actualizar al padre (default: 350ms) */
  delay?: number;
};

const IS_ANDROID = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');

// Un único listener global en fase de captura para volcar el input activo antes de cualquier click en botones
let activeInputFlush: ((target: EventTarget | null) => void) | null = null;

if (typeof window !== 'undefined') {
  const flushActiveOnOutside = (e: Event) => {
    if (activeInputFlush) {
      activeInputFlush(e.target);
    }
  };
  window.addEventListener('touchstart', flushActiveOnOutside, { capture: true, passive: true });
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
  onCompositionStart,
  onCompositionEnd,
  type,
  inputMode,
  autoComplete,
  autoCorrect,
  autoCapitalize,
  spellCheck,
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
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onValueChangeRef = useRef(onValueChange);
  onValueChangeRef.current = onValueChange;

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Mínimo 350ms al escribir; 650ms durante ráfagas de borrado (⌫) para no interrumpir el IME en Honor/Android
  const effectiveDelay = Math.max(delay, 350);

  // En Android, reemplazar type="number" por type="text" + inputMode="decimal" evita el bug de Backspace en Honor/SwiftKey
  const isAndroidNumber = IS_ANDROID && type === 'number';
  const resolvedType = isAndroidNumber ? 'text' : type;
  const resolvedInputMode = inputMode ?? (isAndroidNumber ? 'decimal' : undefined);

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

    const waitMs = isDeleting ? Math.max(effectiveDelay, 650) : effectiveDelay;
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
      type={resolvedType}
      inputMode={resolvedInputMode}
      autoComplete={autoComplete ?? 'off'}
      autoCorrect={autoCorrect ?? 'off'}
      autoCapitalize={autoCapitalize ?? 'off'}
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
      onChange={e => {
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
          // Si sigue apretando Backspace, posponer el debounce para no congelar el borrado
          clearTimeout(timer.current);
          timer.current = setTimeout(() => {
            timer.current = null;
            if (inputRef.current && !isComposing.current) {
              startTransition(() => fireCallbacks(inputRef.current!.value));
            }
          }, Math.max(effectiveDelay, 650));
        }
        onKeyDown?.(e);
      }}
    />
  );
});

FastInputInner.displayName = 'FastInput';

const FastInput = memo(FastInputInner);

export default FastInput;
