-- ==============================================================================
-- PARCHE_SEGURIDAD_CRITICA_V1.sql
-- Sistema Anexo Cobro (Supabase Project: samgpnczlznynnfhjjff)
-- ==============================================================================
-- INSTRUCCIONES:
--   Revisar este archivo antes de ejecutarlo en Supabase SQL Editor.
--   Primero ejecutar las consultas de diagnóstico (Sección 0) para confirmar
--   que no existan filas con branch_id NULL en deleted_items.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- SECCIÓN 0: DIAGNÓSTICO PREVIO (SOLO LECTURA)
-- ------------------------------------------------------------------------------
-- Ejecutar esto primero para verificar nulos antes de activar las políticas RLS:
-- SELECT COUNT(*) AS deleted_items_null_branch FROM public.deleted_items WHERE branch_id IS NULL;
-- SELECT COUNT(*) AS pagos_qr_total FROM public.pagos_qr;
-- SELECT policyname, cmd, qual, with_check FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('deleted_items', 'pagos_qr', 'credenciales_bancard');

-- ------------------------------------------------------------------------------
-- SECCIÓN 0.5: CREAR HELPER public.get_my_branch_id() SI AÚN NO EXISTE
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_branch_id()
RETURNS text
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT COALESCE(
    CASE
      WHEN role IN ('Administrador', 'Gerente') THEN id::text
      WHEN role = 'Cobrador' THEN managed_by::text
      ELSE NULL
    END,
    auth.uid()::text
  )
  FROM public.profiles
  WHERE id::text = auth.uid()::text;
$$;

REVOKE ALL ON FUNCTION public.get_my_branch_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_branch_id() TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- SECCIÓN 1 (H-03): ASEGURAR public.delete_manager_and_cascade(TEXT)
-- ------------------------------------------------------------------------------
-- La versión anterior no validaba rol, no fijaba search_path y borraba audit_logs.
-- NOTA: components/Managers.tsx llama a esta RPC desde la web, por lo tanto se
-- otorga EXECUTE a authenticated y se valida estrictamente role = 'Administrador'.

REVOKE EXECUTE ON FUNCTION public.delete_manager_and_cascade(TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.delete_manager_and_cascade(p_manager_id TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_caller_role TEXT;
    collector_ids TEXT[];
BEGIN
    -- 1. Validar autenticación
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'No autenticado';
    END IF;

    -- 2. Validar estrictamente que el llamante sea Administrador
    SELECT role INTO v_caller_role
    FROM public.profiles
    WHERE id::text = auth.uid()::text;

    IF v_caller_role IS DISTINCT FROM 'Administrador' THEN
        RAISE EXCEPTION 'Acceso denegado: solo Administrador puede ejecutar esta operación';
    END IF;

    -- 3. Impedir auto-eliminación accidental
    IF p_manager_id = auth.uid()::text THEN
        RAISE EXCEPTION 'No puedes eliminar tu propia cuenta de Administrador';
    END IF;

    -- 4. Obtener cobradores del gerente
    SELECT array_agg(id::text) INTO collector_ids
    FROM public.profiles
    WHERE managed_by::text = p_manager_id;

    -- 5. Eliminar datos operativos del gerente (NO borrar public.audit_logs para mantener trazabilidad)
    DELETE FROM public.collection_logs
    WHERE client_id::text IN (
        SELECT id::text FROM public.clients WHERE branch_id::text = p_manager_id
    );

    DELETE FROM public.loans
    WHERE client_id::text IN (
        SELECT id::text FROM public.clients WHERE branch_id::text = p_manager_id
    );

    DELETE FROM public.clients
    WHERE branch_id::text = p_manager_id;

    DELETE FROM public.expenses
    WHERE branch_id::text = p_manager_id
       OR added_by::text = p_manager_id
       OR (collector_ids IS NOT NULL AND added_by::text = ANY(collector_ids));

    DELETE FROM public.isolated_expenses
    WHERE branch_id::text = p_manager_id;

    DELETE FROM public.profiles
    WHERE managed_by::text = p_manager_id OR id::text = p_manager_id;

    -- Nota: si existe FK audit_logs_changed_by_fkey sin ON DELETE SET NULL,
    -- ajustarla antes para conservar trazabilidad al borrar auth.users:
    -- ALTER TABLE public.audit_logs DROP CONSTRAINT IF EXISTS audit_logs_changed_by_fkey;
    -- ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_changed_by_fkey
    --   FOREIGN KEY (changed_by) REFERENCES auth.users(id) ON DELETE SET NULL;

    DELETE FROM auth.users
    WHERE id::text = p_manager_id
       OR (collector_ids IS NOT NULL AND id::text = ANY(collector_ids));
END;
$$;

REVOKE ALL ON FUNCTION public.delete_manager_and_cascade(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_manager_and_cascade(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_manager_and_cascade(TEXT) TO service_role;

-- ------------------------------------------------------------------------------
-- SECCIÓN 2 (H-05): ENDURECER POLÍTICAS RLS EN deleted_items Y pagos_qr
-- ------------------------------------------------------------------------------

-- 2.1 public.deleted_items
-- Elimina TODAS las políticas permisivas existentes en producción (sin importar el nombre exacto)
-- antes de crear la única política estricta de aislamiento por sucursal.
ALTER TABLE public.deleted_items ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'deleted_items'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.deleted_items', r.policyname);
    END LOOP;
END $$;

CREATE POLICY "Aislamiento por sucursal - deleted_items" ON public.deleted_items
FOR ALL TO authenticated
USING (branch_id::text = public.get_my_branch_id())
WITH CHECK (branch_id::text = public.get_my_branch_id());

-- 2.2 public.pagos_qr (omitido automáticamente si la tabla aún no existe)
DO $$
BEGIN
    IF to_regclass('public.pagos_qr') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.pagos_qr ENABLE ROW LEVEL SECURITY';
        EXECUTE 'DROP POLICY IF EXISTS "Permitir lectura de pagos qr a usuarios autenticados" ON public.pagos_qr';
        EXECUTE 'DROP POLICY IF EXISTS "Permitir insercion/edicion a cobradores y gerentes" ON public.pagos_qr';
        EXECUTE 'DROP POLICY IF EXISTS "Aislamiento por sucursal - pagos_qr" ON public.pagos_qr';
        EXECUTE $pol$
            CREATE POLICY "Aislamiento por sucursal - pagos_qr" ON public.pagos_qr
            FOR ALL TO authenticated
            USING (
                collector_id::text = auth.uid()::text
                OR EXISTS (
                    SELECT 1
                    FROM public.loans l
                    WHERE l.id::text = pagos_qr.loan_id::text
                      AND l.branch_id::text = public.get_my_branch_id()
                )
                OR EXISTS (
                    SELECT 1
                    FROM public.profiles p
                    WHERE p.id::text = auth.uid()::text
                      AND p.role = 'Administrador'
                )
            )
            WITH CHECK (
                collector_id::text = auth.uid()::text
                OR EXISTS (
                    SELECT 1
                    FROM public.loans l
                    WHERE l.id::text = pagos_qr.loan_id::text
                      AND l.branch_id::text = public.get_my_branch_id()
                )
            )
        $pol$;
    END IF;
END $$;

-- ------------------------------------------------------------------------------
-- SECCIÓN 3 (H-06): CERRAR ENUMERACIÓN DE USUARIOS EN check_user_exists
-- ------------------------------------------------------------------------------
-- components/Login.tsx ya no llama a check_user_exists antes del login.
REVOKE EXECUTE ON FUNCTION public.check_user_exists(TEXT) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_user_exists(TEXT) TO authenticated;
