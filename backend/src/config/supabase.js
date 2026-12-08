import { createClient } from '@supabase/supabase-js';
import { config } from './env.js';

let client = null;

function createTimeoutFetch(timeoutMs) {
  return (url, init = {}) => {
    const timeoutSignal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(timeoutMs)
      : null;

    let signal = init.signal;
    if (timeoutSignal) {
      if (init.signal && typeof AbortSignal.any === 'function') {
        signal = AbortSignal.any([init.signal, timeoutSignal]);
      } else if (!init.signal) {
        signal = timeoutSignal;
      }
    }

    return fetch(url, {
      ...init,
      ...(signal ? { signal } : {})
    });
  };
}

export function createSupabaseClient({
  url = config.supabaseUrl,
  serviceRoleKey = config.supabaseServiceRoleKey,
  timeoutMs = config.supabaseTimeoutMs
} = {}) {
  return createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    },
    global: {
      fetch: createTimeoutFetch(timeoutMs)
    }
  });
}

export function getSupabaseClient() {
  if (!client) {
    client = createSupabaseClient();
  }
  return client;
}
