import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { api, onAccessForbidden } from '../api/client';
import {
  canReadFeature, canReadWorkspace, canWriteFeature, nextEntitlementBoundary, parseEntitlement,
  type Entitlement, type Feature, type StaffRole,
} from '../utils/subscription';

interface AccessState { entitlement: Entitlement | null; fresh: boolean; error: boolean }
interface SubscriptionContextValue extends AccessState {
  loading: boolean;
  refresh: (force?: boolean, pauseEdits?: boolean) => Promise<void>;
  canRead: (feature: Feature) => boolean;
  canWrite: (feature: Feature) => boolean;
  canReadWorkspace: (role?: StaffRole) => boolean;
}
const initial: AccessState = { entitlement: null, fresh: false, error: false };
const Context = createContext<SubscriptionContextValue | null>(null);
const REFRESH_THROTTLE_MS = 15_000;
const ACTIVE_POLL_MS = 60_000;

/** Mount only after authentication/activation; keyed by staff identity at the root.
 * Never fetch a previous tenant's state from persistent storage. */
export function SubscriptionProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState(initial);
  const alive = useRef(true);
  const generation = useRef(0);
  const pending = useRef<Promise<void> | null>(null);
  const lastAttempt = useRef(0);
  const refresh = useCallback((force = false, pauseEdits = false): Promise<void> => {
    if (pauseEdits) setState(prev => ({ ...prev, fresh: false }));
    if (pending.current) return pending.current;
    const now = Date.now();
    if (!force && now - lastAttempt.current < REFRESH_THROTTLE_MS) return Promise.resolve();
    lastAttempt.current = now;
    const mine = generation.current;
    const operation = api.get<unknown>('/school/subscription').then(value => {
      const entitlement = parseEntitlement(value);
      if (alive.current && mine === generation.current) setState({ entitlement, fresh: true, error: false });
    }).catch(() => {
      // Last known records remain viewable, but no school data can be mutated
      // until a fresh response confirms access. No optimistic entitlement fallback.
      if (alive.current && mine === generation.current) setState(prev => ({ ...prev, fresh: false, error: true }));
    }).finally(() => {
      if (pending.current === operation) pending.current = null;
    });
    pending.current = operation;
    return operation;
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh(true, true);
    const appState = AppState.addEventListener('change', value => {
      if (value === 'active') void refresh(true, true);
    });
    const interval = setInterval(() => {
      if (AppState.currentState === 'active' || AppState.currentState == null) void refresh();
    }, ACTIVE_POLL_MS);
    const unsubscribe = onAccessForbidden(() => { void refresh(false); });
    return () => {
      alive.current = false;
      generation.current++;
      pending.current = null;
      appState.remove();
      clearInterval(interval);
      unsubscribe();
    };
  }, [refresh]);

  useEffect(() => {
    const boundary = nextEntitlementBoundary(state.entitlement);
    if (boundary == null) return;
    // Timers are clamped to a platform maximum; distant boundaries are revisited
    // by foreground polling anyway. Pause writes as the boundary is reached.
    const wait = boundary - Date.now();
    if (wait > 2_147_000_000) return;
    const timer = setTimeout(() => { void refresh(true, true); }, Math.max(0, wait));
    return () => clearTimeout(timer);
  }, [state.entitlement, refresh]);

  const value: SubscriptionContextValue = {
    ...state,
    loading: !state.entitlement && !state.error,
    refresh,
    canRead: f => canReadFeature(state.entitlement, f),
    canWrite: f => canWriteFeature(state.entitlement, state.fresh, f),
    canReadWorkspace: role => canReadWorkspace(state.entitlement, role),
  };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useSubscription() {
  const ctx = useContext(Context);
  if (!ctx) throw new Error('useSubscription requires SubscriptionProvider');
  return ctx;
}
