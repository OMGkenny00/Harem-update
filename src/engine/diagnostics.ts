export type DiagnosticLevel = 'info' | 'warning' | 'error' | 'critical';

export interface DiagnosticEvent {
  timestamp: string;
  level: DiagnosticLevel;
  category: string;
  message: string;
  data?: unknown;
}

export interface DiagnosticSession {
  id: string;
  startedAt: string;
  environment: Record<string, unknown>;
  events: DiagnosticEvent[];
}

const DB_NAME = 'sanctuary_diagnostics_v1';
const STORE_NAME = 'sessions';
const FALLBACK_KEY = 'sanctuary_diagnostics_sessions_v1';
const MAX_SESSIONS = 10;
const MAX_EVENTS_PER_SESSION = 1200;
const MAX_SERIALIZED_DATA = 6000;

let activeSession: DiagnosticSession | null = null;
let dbPromise: Promise<IDBDatabase> | null = null;
let flushTimer: number | null = null;
let flushPromise: Promise<void> | null = null;
let patchedConsole = false;
let perfFrameCount = 0;
let perfFrameTotalMs = 0;
let perfFrameMaxMs = 0;
let perfLastSample = 0;
let perfLastWarning = 0;
let previousFrameAt = 0;

export function isUsableFrameInterval(frameMs: number, documentVisible: boolean): boolean {
  return documentVisible && Number.isFinite(frameMs) && frameMs > 0 && frameMs <= 1000;
}

function resetPerformanceWindow(): void {
  previousFrameAt = 0;
  perfFrameCount = 0;
  perfFrameTotalMs = 0;
  perfFrameMaxMs = 0;
  perfLastSample = 0;
}

function makeSessionId(): string {
  const randomPart =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2);
  return `${Date.now().toString(36)}-${randomPart}`;
}

function serializeValue(value: unknown): unknown {
  const seen = new WeakSet<object>();
  try {
    const json = JSON.stringify(value, (_key, item: unknown) => {
      if (item instanceof Error) {
        return { name: item.name, message: item.message, stack: item.stack };
      }
      if (typeof item === 'object' && item !== null) {
        if (seen.has(item)) return '[Circular]';
        seen.add(item);
      }
      if (typeof item === 'bigint') return item.toString();
      if (typeof item === 'function') return '[Function]';
      return item;
    });
    if (!json) return String(value);
    if (json.length > MAX_SERIALIZED_DATA) {
      return `${json.slice(0, MAX_SERIALIZED_DATA)}…[truncated]`;
    }
    return JSON.parse(json) as unknown;
  } catch {
    return String(value);
  }
}

function describeConsoleArgs(args: unknown[]): string {
  return args
    .map((value) => {
      if (value instanceof Error) return `${value.name}: ${value.message}`;
      if (typeof value === 'string') return value;
      const safe = serializeValue(value);
      return typeof safe === 'string' ? safe : JSON.stringify(safe);
    })
    .join(' ')
    .slice(0, MAX_SERIALIZED_DATA);
}

function collectEnvironment(): Record<string, unknown> {
  const nav = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { deviceMemory?: number; userAgentData?: { platform?: string } })
    : null;
  let webgl: Record<string, unknown> = { supported: false };
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl2') || canvas.getContext('webgl')) as
      | WebGLRenderingContext
      | null;
    if (gl) {
      const debug = gl.getExtension('WEBGL_debug_renderer_info') as
        | { UNMASKED_VENDOR_WEBGL: number; UNMASKED_RENDERER_WEBGL: number }
        | null;
      webgl = {
        supported: true,
        version: gl.getParameter(gl.VERSION),
        shadingLanguageVersion: gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
        vendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : undefined,
        renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : undefined,
      };
    }
  } catch (error) {
    webgl = { supported: false, error: String(error) };
  }

  return {
    userAgent: nav?.userAgent,
    platform: nav?.userAgentData?.platform ?? nav?.platform,
    language: nav?.language,
    hardwareConcurrency: nav?.hardwareConcurrency,
    deviceMemory: nav?.deviceMemory,
    screen: typeof screen !== 'undefined'
      ? { width: screen.width, height: screen.height, colorDepth: screen.colorDepth }
      : undefined,
    viewport: typeof window !== 'undefined'
      ? { width: window.innerWidth, height: window.innerHeight, pixelRatio: window.devicePixelRatio }
      : undefined,
    webgl,
  };
}

function openDiagnosticsDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable'));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => { dbPromise = null; };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Could not open diagnostics database'));
    };
  });
  return dbPromise;
}

function readFallbackSessions(): DiagnosticSession[] {
  try {
    const raw = localStorage.getItem(FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as DiagnosticSession[]) : [];
  } catch {
    return [];
  }
}

function writeFallbackSession(snapshot: DiagnosticSession): void {
  try {
    const sessions = readFallbackSessions().filter((session) => session.id !== snapshot.id);
    sessions.push(snapshot);
    sessions.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(sessions.slice(-MAX_SESSIONS)));
  } catch {
    // Diagnostics must never interrupt gameplay because storage is full or unavailable.
  }
}

function scheduleFlush(): void {
  if (flushTimer !== null || typeof window === 'undefined') return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    void flushDiagnostics();
  }, 750);
}

async function flushDiagnostics(): Promise<void> {
  if (!activeSession) return;
  if (flushPromise) return flushPromise;
  const snapshot: DiagnosticSession = {
    ...activeSession,
    events: activeSession.events.slice(-MAX_EVENTS_PER_SESSION),
  };
  flushPromise = (async () => {
    try {
      const db = await openDiagnosticsDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(snapshot);
        const all = store.getAll();
        all.onsuccess = () => {
          const sessions = (all.result as DiagnosticSession[])
            .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
          for (const old of sessions.slice(0, Math.max(0, sessions.length - MAX_SESSIONS))) {
            store.delete(old.id);
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Could not save diagnostics'));
        tx.onabort = () => reject(tx.error ?? new Error('Diagnostics save aborted'));
      });
    } catch {
      writeFallbackSession(snapshot);
    }
  })().finally(() => {
    flushPromise = null;
  });
  return flushPromise;
}

export function logDiagnostic(
  level: DiagnosticLevel,
  category: string,
  message: string,
  data?: unknown
): void {
  if (!activeSession) return;
  const event: DiagnosticEvent = {
    timestamp: new Date().toISOString(),
    level,
    category: category.slice(0, 80),
    message: message.slice(0, MAX_SERIALIZED_DATA),
    ...(data === undefined ? {} : { data: serializeValue(data) }),
  };
  activeSession.events.push(event);
  if (activeSession.events.length > MAX_EVENTS_PER_SESSION) {
    activeSession.events.splice(0, activeSession.events.length - MAX_EVENTS_PER_SESSION);
  }
  scheduleFlush();
}

function installGlobalErrorHooks(): void {
  if (typeof window === 'undefined') return;

  window.addEventListener('error', (event) => {
    const target = event.target;
    if (target && target !== window && !(target instanceof ErrorEvent)) {
      const element = target as HTMLElement;
      logDiagnostic('error', 'resource', 'A browser resource failed to load', {
        tagName: element.tagName,
        source: (element as HTMLImageElement).src || (element as HTMLScriptElement).src || undefined,
      });
      return;
    }
    logDiagnostic('error', 'runtime', event.message || 'Uncaught browser error', {
      filename: event.filename,
      line: event.lineno,
      column: event.colno,
      error: event.error,
    });
  }, true);

  window.addEventListener('unhandledrejection', (event) => {
    logDiagnostic('error', 'promise', 'Unhandled promise rejection', {
      reason: event.reason,
    });
  });

  window.addEventListener('offline', () => {
    logDiagnostic('warning', 'network', 'Browser went offline');
  });
  window.addEventListener('online', () => {
    logDiagnostic('info', 'network', 'Browser connection restored');
  });
  window.addEventListener('webglcontextlost', (event) => {
    logDiagnostic('critical', 'webgl', 'WebGL context was lost', {
      statusMessage: (event as WebGLContextEvent).statusMessage,
    });
  }, true);
  document.addEventListener('visibilitychange', () => {
    logDiagnostic('info', 'lifecycle', 'Document visibility changed', {
      state: document.visibilityState,
    });
    // Never carry a frame interval across a hidden/visible transition. Browsers
    // suspend requestAnimationFrame while backgrounded, so that gap is not FPS.
    resetPerformanceWindow();
    void flushDiagnostics();
  });
  window.addEventListener('pagehide', () => {
    logDiagnostic('info', 'lifecycle', 'Page is being hidden or unloaded');
    resetPerformanceWindow();
    void flushDiagnostics();
  });
  window.addEventListener('pageshow', () => {
    // A page restored from the back-forward cache starts a fresh sample window.
    resetPerformanceWindow();
  });
}

function installConsoleHooks(): void {
  if (patchedConsole || typeof console === 'undefined') return;
  patchedConsole = true;
  const originalError = console.error.bind(console);
  const originalWarn = console.warn.bind(console);
  console.error = (...args: unknown[]) => {
    logDiagnostic('error', 'console', describeConsoleArgs(args));
    originalError(...args);
  };
  console.warn = (...args: unknown[]) => {
    logDiagnostic('warning', 'console', describeConsoleArgs(args));
    originalWarn(...args);
  };
}

function startPerformanceSampler(): void {
  if (typeof requestAnimationFrame !== 'function') return;
  const sample = (now: number) => {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      resetPerformanceWindow();
      requestAnimationFrame(sample);
      return;
    }
    if (previousFrameAt > 0) {
      const frameMs = now - previousFrameAt;
      // Ignore long scheduling gaps (tab suspension, XR/browser transitions,
      // device sleep). They are lifecycle gaps, not rendered frame times.
      if (isUsableFrameInterval(frameMs, true)) {
        perfFrameCount++;
        perfFrameTotalMs += frameMs;
        perfFrameMaxMs = Math.max(perfFrameMaxMs, frameMs);
      }
    }
    previousFrameAt = now;
    if (perfLastSample === 0) perfLastSample = now;
    if (now - perfLastSample >= 5000) {
      const average = perfFrameCount > 0 ? perfFrameTotalMs / perfFrameCount : 0;
      if ((average >= 33 || perfFrameMaxMs >= 150) && now - perfLastWarning >= 30000) {
        perfLastWarning = now;
        logDiagnostic('warning', 'performance', 'Sustained frame-time spike detected', {
          averageFrameMs: Number(average.toFixed(1)),
          worstFrameMs: Number(perfFrameMaxMs.toFixed(1)),
          sampledFrames: perfFrameCount,
        });
      }
      perfFrameCount = 0;
      perfFrameTotalMs = 0;
      perfFrameMaxMs = 0;
      perfLastSample = now;
    }
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
}

export function startDiagnostics(): void {
  if (activeSession || typeof window === 'undefined') return;
  activeSession = {
    id: makeSessionId(),
    startedAt: new Date().toISOString(),
    environment: collectEnvironment(),
    events: [],
  };
  installConsoleHooks();
  installGlobalErrorHooks();
  logDiagnostic('info', 'startup', 'Diagnostic session started', {
    sessionId: activeSession.id,
    appVersion: import.meta.env?.VITE_APP_VERSION ?? 'unknown',
    gitCommit: typeof __SANCTUARY_GIT_COMMIT__ === 'string' ? __SANCTUARY_GIT_COMMIT__ : 'unknown',
  });
  startPerformanceSampler();
  void flushDiagnostics();
}

export async function downloadDiagnosticsBundle(): Promise<{
  sessionCount: number;
  eventCount: number;
}> {
  await flushDiagnostics();
  let sessions: DiagnosticSession[] = [];
  try {
    const db = await openDiagnosticsDb();
    sessions = await new Promise<DiagnosticSession[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const request = tx.objectStore(STORE_NAME).getAll();
      request.onsuccess = () => resolve(request.result as DiagnosticSession[]);
      request.onerror = () => reject(request.error);
    });
  } catch {
    sessions = readFallbackSessions();
  }
  if (activeSession && !sessions.some((session) => session.id === activeSession?.id)) {
    sessions.push(activeSession);
  }
  sessions.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  sessions = sessions.slice(-MAX_SESSIONS);
  const eventCount = sessions.reduce((sum, session) => sum + session.events.length, 0);
  const bundle = {
    exportedAt: new Date().toISOString(),
    formatVersion: 1,
    sessions,
  };
  const blob = new Blob([JSON.stringify(bundle, null, 2)], {
    type: 'application/json',
  });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = `sanctuary-diagnostics-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  return { sessionCount: sessions.length, eventCount };
}

export function getCurrentDiagnosticSessionId(): string | null {
  return activeSession?.id ?? null;
}
