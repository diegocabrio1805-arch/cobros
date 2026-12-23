import { createClient } from '@supabase/supabase-js';

// NUEVO PROYECTO MIGRADO - 2026-02-27
const supabaseUrl = 'https://samgpnczlznynnfhjjff.supabase.co';
const supabaseAnonKey = 'sb_publishable_o54NnhPLx8HJiug8YPGQ9A_HqLnE_GA';

if (!supabaseUrl || !supabaseAnonKey) {
    console.error('[Supabase] Faltan variables de entorno críticas.');
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    realtime: {
        params: {
            eventsPerSecond: 10
        }
    },
    global: {
        fetch: async (url, options) => {
            try {
                return await fetch(url, options);
            } catch (error) {
                console.warn('Network request failed (offline mode):', error);
                // Status 503 (Service Unavailable) is a better fallback for network errors
                // and avoids the RangeError caused by trying to use status 0.
                return new Response(null, { status: 503, statusText: 'Network Error' });
            }
        }
    }
});
