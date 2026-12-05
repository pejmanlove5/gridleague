const DEV_SESSION_SECRET = 'dev-only-session-secret-change-me-0000000000';
const DEV_PUZZLE_SECRET = 'dev-only-puzzle-secret-change-me-00000000000';

const bool = (v, d = false) => (v === undefined || v === '' ? d : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase()));
const int = (v, d) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : d;
};

export const SUPPORTED_LANGS = ['en', 'fa', 'ar', 'es', 'id', 'tr', 'vi'];

/** Reads and validates configuration. Throws with a readable message when production is misconfigured. */
export function loadConfig(env = process.env) {
  const prod = env.NODE_ENV === 'production';
  const mock = bool(env.MOCK_PI);
  if (mock && prod) {
    throw new Error('MOCK_PI=1 accepts fake Pi tokens and must never run with NODE_ENV=production.');
  }
  const cfg = {
    prod,
    mock,
    port: int(env.PORT, 8080),
    host: env.HOST || '0.0.0.0',
    appName: (env.APP_NAME || 'GridLeague').slice(0, 40),
    designer: (env.DESIGNER_NAME || 'Pejman').slice(0, 60),
    contact: (env.CONTACT_EMAIL || '').trim().slice(0, 120),
    sandbox: bool(env.PI_SANDBOX, !prod),
    piApiKey: env.PI_API_KEY || (mock ? 'mock-api-key' : ''),
    piApiBase: env.PI_API_BASE || 'https://api.minepi.com/v2',
    validationKey: (env.PI_VALIDATION_KEY || '').trim(),
    publicUrl: (env.PUBLIC_APP_URL || '').replace(/\/+$/, ''),
    sessionSecret: env.SESSION_SECRET || '',
    puzzleSecret: env.PUZZLE_SECRET || '',
    dbPath: env.DB_PATH || './data/gridleague.db',
    trustProxy: bool(env.TRUST_PROXY),
    enableNotifications: bool(env.ENABLE_NOTIFICATIONS),
    notifyHourUtc: Math.min(23, Math.max(0, int(env.NOTIFY_HOUR_UTC, 7))),
    cspMode: env.CSP_MODE === 'off' ? 'off' : 'balanced',
    frameAncestors: (env.CSP_FRAME_ANCESTORS || '').trim(),
    warnings: [],
  };

  const problems = [];
  if (prod) {
    if (!cfg.piApiKey) problems.push('PI_API_KEY is required in production');
    if (cfg.sessionSecret.length < 32) problems.push('SESSION_SECRET must be at least 32 characters (openssl rand -hex 32)');
    if (cfg.puzzleSecret.length < 32) problems.push('PUZZLE_SECRET must be at least 32 characters (openssl rand -hex 32)');
    if (!cfg.validationKey) cfg.warnings.push('PI_VALIDATION_KEY is empty: /validation-key.txt will 404 and Pi cannot verify your domain');
    if (cfg.sandbox) cfg.warnings.push('PI_SANDBOX=true in production: the Pi SDK will run in sandbox mode');
  } else {
    if (!cfg.sessionSecret) cfg.sessionSecret = DEV_SESSION_SECRET;
    if (!cfg.puzzleSecret) cfg.puzzleSecret = DEV_PUZZLE_SECRET;
    if (!mock && !cfg.piApiKey) cfg.warnings.push('PI_API_KEY is empty: sign-in and payments will fail against the real Pi API');
  }
  if (problems.length) throw new Error(`Invalid configuration:\n - ${problems.join('\n - ')}`);
  return cfg;
}
