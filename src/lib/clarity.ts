/// <reference types="vite/client" />
import { getConsentState, subscribeToConsent, type ConsentState } from './analyticsConsent';
import { isExcludedAnalyticsRoute } from './analytics';
import { isClientBotUserAgent } from '../utils/clientBotDetection';

interface ClarityQueue {
  (...args: any[]): void;
  q?: any[];
}

declare global {
  interface Window {
    clarity?: ClarityQueue;
  }
}

export const CLARITY_PROJECT_ID = 'ztsulrz327';

const CLARITY_SCRIPT_SRC = `https://www.clarity.ms/tag/${CLARITY_PROJECT_ID}?ref=bwt`;

let isInitialized = false;
let clarityStarted = false;
let clarityScheduled = false;
let currentPathname: string | null = null;
let unsubscribeConsent: (() => void) | null = null;
let scheduleGeneration = 0;

/** Pure consent gate shared by the loader and unit tests. */
export function isClarityConsentGranted(state: ConsentState): boolean {
  return state === 'granted';
}

/** Pure route gate: Clarity is excluded everywhere analytics is excluded. */
export function isExcludedClarityRoute(pathname: string): boolean {
  return isExcludedAnalyticsRoute(pathname);
}

/**
 * Clarity is only allowed in production builds on the canonical production
 * hostname, never during SSR, in development, or for crawler user agents.
 */
export function isClarityAllowed(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    if (import.meta.env?.DEV === true) return false;
    const viteProd = import.meta.env?.PROD === true;
    const nodeProd =
      typeof process !== 'undefined' && process.env?.NODE_ENV === 'production';
    if (!(viteProd || nodeProd)) return false;
    if (window.location.hostname !== 'www.sotoyfilm.my.id') return false;
    if (isClientBotUserAgent()) return false;
    return true;
  } catch {
    return false;
  }
}

function currentLocationPathname(): string {
  try {
    if (typeof window === 'undefined') return '/';
    return window.location.pathname || '/';
  } catch {
    return '/';
  }
}

function canLoadClarity(): boolean {
  if (!isClarityAllowed()) return false;
  if (!isClarityConsentGranted(getConsentState())) return false;
  const pathname = currentPathname ?? currentLocationPathname();
  if (isExcludedClarityRoute(pathname)) return false;
  return true;
}

function ensureClarityStub(): ClarityQueue | null {
  try {
    if (typeof window === 'undefined') return null;
    if (typeof window.clarity === 'function') return window.clarity;
    const queued: ClarityQueue = function () {
      queued.q = queued.q || [];
      queued.q.push(Array.from(arguments));
    };
    queued.q = [];
    window.clarity = queued;
    return queued;
  } catch {
    return null;
  }
}

function appendClarityScript(): boolean {
  try {
    if (typeof document === 'undefined') return false;
    if (document.querySelector(`script[src*="${CLARITY_PROJECT_ID}"]`)) return true;
    const script = document.createElement('script');
    script.async = true;
    script.src = CLARITY_SCRIPT_SRC;
    const target = document.head;
    if (!target) return false;
    target.appendChild(script);
    return true;
  } catch {
    // Never break the UI because Clarity failed to load.
    return false;
  }
}

function startClarity(): void {
  if (clarityStarted) return;
  if (!canLoadClarity()) return;
  if (!ensureClarityStub()) return;
  if (!appendClarityScript()) return;
  clarityStarted = true;
}

function stopClarity(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.clarity === 'function') {
      window.clarity('stop');
    }
  } catch {
    // Ignore unavailable window.
  }
}

function revokeClarityConsent(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.clarity === 'function') {
      window.clarity('consent', false);
    }
  } catch {
    // Ignore unavailable window.
  }
}

/**
 * Loads Clarity once, async, after the app is interactive. The scheduled task
 * re-checks consent, route, and environment before touching the DOM.
 */
function scheduleClarityLoad(): void {
  if (clarityScheduled || clarityStarted) return;
  if (!canLoadClarity()) return;

  clarityScheduled = true;
  const generation = scheduleGeneration;
  const run = () => {
    if (generation !== scheduleGeneration) return;
    clarityScheduled = false;
    if (!canLoadClarity()) return;
    startClarity();
  };

  try {
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(() => run(), { timeout: 2000 });
      return;
    }
    if (
      typeof window !== 'undefined' &&
      typeof window.addEventListener === 'function' &&
      typeof document !== 'undefined' &&
      document.readyState !== 'complete'
    ) {
      window.addEventListener('load', () => run(), { once: true });
      return;
    }
    setTimeout(run, 0);
  } catch {
    clarityScheduled = false;
  }
}

function applyConsentState(state: ConsentState): void {
  if (isClarityConsentGranted(state)) {
    if (isExcludedClarityRoute(currentPathname ?? currentLocationPathname())) {
      stopClarity();
      return;
    }
    scheduleClarityLoad();
    return;
  }

  // Denied, withdrawn, or cleared consent must never load and must revoke any
  // active Clarity session when the API is available.
  revokeClarityConsent();
}

/**
 * Wires the consent subscription. Safe to call once on client mount; further
 * calls are no-ops. Consent changes take effect immediately via the listener.
 */
export function initClarity(): void {
  if (isInitialized) return;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  isInitialized = true;

  currentPathname = currentLocationPathname();
  applyConsentState(getConsentState());
  unsubscribeConsent = subscribeToConsent(state => applyConsentState(state));
}

/**
 * Mirrors the router location into Clarity. Excluded routes never load and
 * stop an active recording; navigating back to a public route can load it.
 */
export function syncClarityRoute(pathname: string): void {
  try {
    currentPathname = pathname || '/';
    if (isExcludedClarityRoute(currentPathname)) {
      stopClarity();
      return;
    }
    if (!isInitialized) return;
    if (isClarityConsentGranted(getConsentState())) {
      scheduleClarityLoad();
    }
  } catch {
    // Fail silently: never break navigation.
  }
}

/** Test-only reset for isolated Node test cases. */
export function resetClarityForTests(): void {
  try {
    unsubscribeConsent?.();
  } catch {
    // Ignore broken unsubscribe.
  }
  unsubscribeConsent = null;
  isInitialized = false;
  clarityStarted = false;
  clarityScheduled = false;
  currentPathname = null;
  scheduleGeneration++;
  try {
    if (typeof window !== 'undefined') {
      delete window.clarity;
    }
  } catch {
    // Ignore unavailable window.
  }
}
