import assert from 'node:assert/strict';

process.env.NODE_ENV = 'production';

const CLARITY_ID = 'ztsulrz327';
const CLARITY_SRC = `https://www.clarity.ms/tag/${CLARITY_ID}?ref=bwt`;

interface EnvOptions {
  consent?: string | null;
  path?: string;
  hostname?: string;
}

interface Env {
  window: any;
  document: any;
  scripts: Array<{ src: string; async: boolean }>;
  idleCallbacks: Array<() => void>;
  flushIdle: () => void;
}

function createEnv(options: EnvOptions = {}): Env {
  const hostname = options.hostname ?? 'www.sotoyfilm.my.id';
  const path = options.path ?? '/';
  const storage = new Map<string, string>();
  if (typeof options.consent === 'string') {
    storage.set('sotoy_cookie_consent', options.consent);
  }

  const localStorage = {
    getItem: (key: string) => (storage.has(key) ? storage.get(key)! : null),
    setItem: (key: string, value: string) => {
      storage.set(key, String(value));
    },
    removeItem: (key: string) => {
      storage.delete(key);
    },
    clear: () => storage.clear(),
  };

  const scripts: Array<{ src: string; async: boolean }> = [];
  const idleCallbacks: Array<() => void> = [];

  const documentMock: any = {
    title: 'Sotoy Film',
    readyState: 'complete',
    head: {
      appendChild: (node: any) => {
        scripts.push(node);
        return node;
      },
    },
    createElement: (tagName: string) => {
      assert.equal(tagName.toLowerCase(), 'script');
      return { tagName: 'SCRIPT', src: '', async: false };
    },
    querySelector: (selector: string) => {
      if (!selector.includes(CLARITY_ID)) return null;
      return scripts.find(script => script.src.includes(CLARITY_ID)) ?? null;
    },
  };

  const location = {
    hostname,
    pathname: path,
    search: '',
    origin: `https://${hostname}`,
    href: `https://${hostname}${path}`,
  };

  const windowMock: any = {
    location,
    localStorage,
    document: documentMock,
    requestIdleCallback: (cb: () => void) => {
      idleCallbacks.push(cb);
      return idleCallbacks.length;
    },
    addEventListener: () => {},
  };

  (globalThis as any).window = windowMock;
  (globalThis as any).document = documentMock;

  return {
    window: windowMock,
    document: documentMock,
    scripts,
    idleCallbacks,
    flushIdle: () => {
      const callbacks = idleCallbacks.splice(0, idleCallbacks.length);
      for (const callback of callbacks) callback();
    },
  };
}

const clarity = await import('../src/lib/clarity');
const consentStore = await import('../src/lib/analyticsConsent');

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean) {
  if (condition) {
    passed++;
    console.log(`✓ ${name}`);
  } else {
    failed++;
    console.error(`✗ ${name}`);
  }
}

function beginCase(options: EnvOptions = {}): Env {
  const env = createEnv(options);
  clarity.resetClarityForTests();
  return env;
}

function scriptCount(env: Env): number {
  return env.scripts.filter(script => script.src.includes(CLARITY_ID)).length;
}

function clarityCalls(env: Env): any[][] {
  const queue = env.window.clarity?.q;
  return Array.isArray(queue) ? queue : [];
}

function hasCall(env: Env, ...expected: any[]): boolean {
  return clarityCalls(env).some(call => expected.every((value, index) => call[index] === value));
}

console.log('=== Running Clarity Tests ===\n');

// Pure consent gate
check('project id is ztsulrz327', clarity.CLARITY_PROJECT_ID === CLARITY_ID);
check('consent granted allows Clarity', clarity.isClarityConsentGranted('granted'));
check('consent unset blocks Clarity', !clarity.isClarityConsentGranted('unset'));
check('consent denied blocks Clarity', !clarity.isClarityConsentGranted('denied'));

// Pure route exclusion
for (const path of [
  '/admin',
  '/admin/',
  '/admin/users',
  '/admin/cms',
  '/cms',
  '/cms/articles',
  '/tulis-artikel',
  '/tulis-artikel/draft-1',
  '/write-article',
  '/writer',
  '/writer/dashboard',
  '/penulis',
  '/dashboard',
  '/onboarding',
]) {
  check(`${path} is excluded from Clarity`, clarity.isExcludedClarityRoute(path));
}
for (const path of ['/', '/film-database', '/artikel/contoh', '/tentang-kami', '/kebijakan-privasi']) {
  check(`${path} is allowed for Clarity`, !clarity.isExcludedClarityRoute(path));
}

// unset: does not load
{
  const env = beginCase();
  clarity.initClarity();
  env.flushIdle();
  check('unset: script is not appended', scriptCount(env) === 0);
  check('unset: clarity global is not created', env.window.clarity === undefined);
}

// denied: does not load
{
  const env = beginCase({ consent: 'denied' });
  clarity.initClarity();
  env.flushIdle();
  check('denied: script is not appended', scriptCount(env) === 0);
  check('denied: clarity global is not created', env.window.clarity === undefined);
}

// granted on public route: loads once, async, after idle
{
  const env = beginCase({ consent: 'granted', path: '/' });
  clarity.initClarity();
  check('granted public: waits for idle before loading', scriptCount(env) === 0);
  env.flushIdle();
  check('granted public: script appended once after idle', scriptCount(env) === 1);
  check('granted public: script uses official src', env.scripts[0].src === CLARITY_SRC);
  check('granted public: script is async', env.scripts[0].async === true);
  clarity.initClarity();
  env.flushIdle();
  check('granted public: re-init does not duplicate script', scriptCount(env) === 1);
}

// granted on excluded route: never loads
{
  const env = beginCase({ consent: 'granted', path: '/admin/users' });
  clarity.initClarity();
  env.flushIdle();
  check('granted admin: script is not appended', scriptCount(env) === 0);
  check('granted admin: clarity global is not created', env.window.clarity === undefined);
}

// navigating from public into an editor route stops recording
{
  const env = beginCase({ consent: 'granted', path: '/' });
  clarity.initClarity();
  env.flushIdle();
  check('public to editor: script loaded on public page', scriptCount(env) === 1);
  clarity.syncClarityRoute('/tulis-artikel');
  check('public to editor: clarity stop is called', hasCall(env, 'stop'));
}

// excluded route -> public route can load later
{
  const env = beginCase({ consent: 'granted', path: '/cms' });
  clarity.initClarity();
  env.flushIdle();
  check('cms to public: script not loaded on cms', scriptCount(env) === 0);
  clarity.syncClarityRoute('/film-database');
  env.flushIdle();
  check('cms to public: script loads after returning to public route', scriptCount(env) === 1);
}

// withdrawal after grant revokes consent and stops further loading
{
  const env = beginCase({ consent: 'granted', path: '/' });
  clarity.initClarity();
  env.flushIdle();
  consentStore.setConsentState('denied');
  check('withdrawal: clarity consent false is called', hasCall(env, 'consent', false));
  env.flushIdle();
  check('withdrawal: script is not duplicated', scriptCount(env) === 1);
}

// withdrawal before the idle callback prevents loading
{
  const env = beginCase({ consent: 'granted', path: '/' });
  clarity.initClarity();
  consentStore.setConsentState('denied');
  env.flushIdle();
  check('withdrawal before idle: script is not appended', scriptCount(env) === 0);
}

// non-production hostname does not load
{
  const env = beginCase({ consent: 'granted', path: '/', hostname: 'localhost' });
  clarity.initClarity();
  env.flushIdle();
  check('non-canonical hostname: script is not appended', scriptCount(env) === 0);
}

// SSR safety
{
  const env = beginCase({ consent: 'granted', path: '/' });
  const savedWindow = (globalThis as any).window;
  const savedDocument = (globalThis as any).document;
  delete (globalThis as any).window;
  delete (globalThis as any).document;
  clarity.resetClarityForTests();
  let threw = false;
  try {
    clarity.initClarity();
  } catch {
    threw = true;
  }
  check('SSR: initClarity is a no-op without window/document', !threw);
  check('SSR: no script is appended', scriptCount(env) === 0);
  (globalThis as any).window = savedWindow;
  (globalThis as any).document = savedDocument;
}

console.log(`\nResults: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
