/**
 * Minimal APNs client for Live Activities: token-auth JWT, device pushes and
 * iOS 18 broadcast channels. Plain `fetch` — deployed Workers reach APNs over
 * HTTP/2; local workerd cannot, so tests stub `fetchFn`.
 *
 * Nothing here throws on an APNs or network failure: callers get a result.
 *
 * @module domains/liveActivity/utils/apnsClient
 */
import type { ApnsEnv } from '@steadily-nanny/shared-types/schemas/liveActivity.schema';

export interface ApnsConfig {
  keyId: string;
  teamId: string;
  /** PKCS#8 PEM (.p8 text). */
  privateKey: string;
  bundleId: string;
}

export interface ApnsResult {
  ok: boolean;
  status: number;
  reason?: string;
  /** The token is gone for good — delete it. */
  tokenDead: boolean;
}

interface Opts {
  fetchFn?: typeof fetch;
  nowSec?: number;
}

const DEVICE_HOST: Record<ApnsEnv, string> = {
  production: 'https://api.push.apple.com',
  sandbox: 'https://api.sandbox.push.apple.com',
};
const MANAGE_HOST: Record<ApnsEnv, string> = {
  production: 'https://api-manage-broadcast.push.apple.com:2196',
  sandbox: 'https://api-manage-broadcast.sandbox.push.apple.com:2195',
};
const BROADCAST_HOST: Record<ApnsEnv, string> = {
  production: 'https://api-broadcast.push.apple.com',
  sandbox: 'https://api-broadcast.sandbox.push.apple.com',
};

/** Apple rejects provider tokens refreshed more often than every 20 min; they expire at 60. */
const JWT_TTL_SEC = 50 * 60;
/** Broadcasts are stored (policy 1) this long for devices that are offline. */
const BROADCAST_EXPIRY_SEC = 8 * 3600;
const DEAD_REASONS = new Set(['BadDeviceToken', 'Unregistered']);

/** Config from env, or null when any credential is missing (feature off). */
export function loadApnsConfig(source: {
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  APNS_PRIVATE_KEY?: string;
  APNS_BUNDLE_ID?: string;
}): ApnsConfig | null {
  const { APNS_KEY_ID, APNS_TEAM_ID, APNS_PRIVATE_KEY, APNS_BUNDLE_ID } =
    source;
  if (!APNS_KEY_ID || !APNS_TEAM_ID || !APNS_PRIVATE_KEY || !APNS_BUNDLE_ID) {
    return null;
  }
  return {
    keyId: APNS_KEY_ID,
    teamId: APNS_TEAM_ID,
    // A secret pasted on one line often carries literal "\n".
    privateKey: APNS_PRIVATE_KEY.replace(/\\n/g, '\n'),
    bundleId: APNS_BUNDLE_ID,
  };
}

const b64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const b64urlJson = (v: unknown) =>
  b64url(new TextEncoder().encode(JSON.stringify(v)));

let cached: { keyId: string; iat: number; jwt: string } | null = null;

/** ES256 provider token, cached per isolate for 50 minutes. */
export async function providerToken(
  cfg: ApnsConfig,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<string> {
  if (
    cached &&
    cached.keyId === cfg.keyId &&
    nowSec - cached.iat < JWT_TTL_SEC
  ) {
    return cached.jwt;
  }
  const der = Uint8Array.from(
    atob(cfg.privateKey.replace(/-----[^-]+-----|\s/g, '')),
    c => c.charCodeAt(0)
  );
  const key = await crypto.subtle.importKey(
    'pkcs8',
    der,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const input = `${b64urlJson({ alg: 'ES256', kid: cfg.keyId })}.${b64urlJson({ iss: cfg.teamId, iat: nowSec })}`;
  // WebCrypto ECDSA output is already raw r||s — exactly the JWS encoding.
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      new TextEncoder().encode(input)
    )
  );
  const jwt = `${input}.${b64url(sig)}`;
  cached = { keyId: cfg.keyId, iat: nowSec, jwt };
  return jwt;
}

async function call(
  cfg: ApnsConfig,
  url: string,
  init: { method: string; headers: Record<string, string>; body?: unknown },
  opts: Opts
): Promise<{ res: Response | null; error?: string }> {
  try {
    const jwt = await providerToken(cfg, opts.nowSec);
    const res = await (opts.fetchFn ?? fetch)(url, {
      method: init.method,
      headers: { ...init.headers, authorization: `bearer ${jwt}` },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    return { res };
  } catch (error) {
    return {
      res: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function toResult(r: {
  res: Response | null;
  error?: string;
}): Promise<ApnsResult> {
  if (!r.res) {
    return { ok: false, status: 0, reason: r.error, tokenDead: false };
  }
  const { status } = r.res;
  if (r.res.ok) return { ok: true, status, tokenDead: false };
  let reason: string | undefined;
  try {
    reason = ((await r.res.json()) as { reason?: string }).reason;
  } catch {
    reason = undefined;
  }
  const tokenDead =
    status === 410 || (status === 400 && DEAD_REASONS.has(reason ?? ''));
  return { ok: false, status, reason, tokenDead };
}

/** Push to one device token (start, or a per-activity update/end). */
export async function sendToDevice(
  cfg: ApnsConfig,
  env: ApnsEnv,
  token: string,
  payload: unknown,
  opts: Opts & { priority?: 5 | 10 } = {}
): Promise<ApnsResult> {
  return toResult(
    await call(
      cfg,
      `${DEVICE_HOST[env]}/3/device/${token}`,
      {
        method: 'POST',
        headers: {
          'apns-topic': `${cfg.bundleId}.push-type.liveactivity`,
          'apns-push-type': 'liveactivity',
          'apns-priority': String(opts.priority ?? 10),
        },
        body: payload,
      },
      opts
    )
  );
}

/** Create a broadcast channel (iOS 18+). Returns its id, or null on failure. */
export async function createChannel(
  cfg: ApnsConfig,
  env: ApnsEnv,
  opts: Opts = {}
): Promise<string | null> {
  const { res } = await call(
    cfg,
    `${MANAGE_HOST[env]}/1/apps/${cfg.bundleId}/channels`,
    {
      method: 'POST',
      headers: {},
      body: { 'message-storage-policy': 1, 'push-type': 'LiveActivity' },
    },
    opts
  );
  return res?.status === 201 ? res.headers.get('apns-channel-id') : null;
}

export async function deleteChannel(
  cfg: ApnsConfig,
  env: ApnsEnv,
  channelId: string,
  opts: Opts = {}
): Promise<boolean> {
  const { res } = await call(
    cfg,
    `${MANAGE_HOST[env]}/1/apps/${cfg.bundleId}/channels`,
    { method: 'DELETE', headers: { 'apns-channel-id': channelId } },
    opts
  );
  return res?.status === 204;
}

/** Send one update/end to every activity subscribed to a channel. */
export async function broadcast(
  cfg: ApnsConfig,
  env: ApnsEnv,
  channelId: string,
  payload: unknown,
  opts: Opts = {}
): Promise<ApnsResult> {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  return toResult(
    await call(
      cfg,
      `${BROADCAST_HOST[env]}/4/broadcasts/apps/${cfg.bundleId}`,
      {
        method: 'POST',
        headers: {
          'apns-channel-id': channelId,
          'apns-push-type': 'liveactivity',
          'apns-priority': '10',
          'apns-expiration': String(nowSec + BROADCAST_EXPIRY_SEC),
        },
        body: payload,
      },
      opts
    )
  );
}
