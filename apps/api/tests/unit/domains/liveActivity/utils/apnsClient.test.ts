/**
 * apnsClient — ES256 provider JWT (verified with WebCrypto), the per-isolate
 * JWT cache, hosts per environment, headers, and the dead-token verdicts that
 * make the service delete a token. `fetch` is always a local stub.
 */
import { beforeAll, describe, expect, it, mock } from 'bun:test';

type Mod =
  typeof import('../../../../../src/domains/liveActivity/utils/apnsClient');
let apns: Mod;
let cfg: import('../../../../../src/domains/liveActivity/utils/apnsClient').ApnsConfig;
let publicKey: CryptoKey;

function b64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(
    atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)),
    c => c.charCodeAt(0)
  );
}

beforeAll(async () => {
  apns = await import(
    '../../../../../src/domains/liveActivity/utils/apnsClient'
  );
  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;
  publicKey = pair.publicKey;
  const der = new Uint8Array(
    await crypto.subtle.exportKey('pkcs8', pair.privateKey)
  );
  const b64 = btoa(String.fromCharCode(...der));
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64.match(/.{1,64}/g)?.join('\n')}\n-----END PRIVATE KEY-----\n`;
  cfg = {
    keyId: 'KEY123',
    teamId: 'TEAM456',
    privateKey: pem,
    bundleId: 'com.example.app',
  };
});

type FetchCall = { url: string; init: RequestInit };
function stubFetch(
  responses: Array<{ status: number; body?: string; headers?: HeadersInit }>
) {
  const calls: FetchCall[] = [];
  const fn = mock(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const r = responses.shift() ?? { status: 200 };
    return new Response(r.body ?? null, {
      status: r.status,
      headers: r.headers,
    });
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

function header(call: FetchCall, name: string): string | null {
  return new Headers(call.init.headers).get(name);
}

describe('loadApnsConfig', () => {
  it('is null when any of key id, team id or key is missing or empty', () => {
    expect(apns.loadApnsConfig({ APNS_BUNDLE_ID: 'b' })).toBeNull();
    expect(
      apns.loadApnsConfig({
        APNS_KEY_ID: 'k',
        APNS_TEAM_ID: '',
        APNS_PRIVATE_KEY: 'p',
        APNS_BUNDLE_ID: 'b',
      })
    ).toBeNull();
  });

  it('returns the config, unescaping literal \\n in the PEM', () => {
    const c = apns.loadApnsConfig({
      APNS_KEY_ID: 'k',
      APNS_TEAM_ID: 't',
      APNS_PRIVATE_KEY: 'line1\\nline2',
      APNS_BUNDLE_ID: 'b',
    });
    expect(c).toEqual({
      keyId: 'k',
      teamId: 't',
      privateKey: 'line1\nline2',
      bundleId: 'b',
    });
  });
});

describe('providerToken', () => {
  it('is an ES256 JWS with kid/iss/iat whose signature verifies', async () => {
    const jwt = await apns.providerToken(cfg, 1_800_000_000);
    const [h, p, s] = jwt.split('.');
    if (!h || !p || !s) throw new Error('not a JWS');
    expect(JSON.parse(new TextDecoder().decode(b64urlDecode(h)))).toEqual({
      alg: 'ES256',
      kid: 'KEY123',
    });
    expect(JSON.parse(new TextDecoder().decode(b64urlDecode(p)))).toEqual({
      iss: 'TEAM456',
      iat: 1_800_000_000,
    });
    const sig = b64urlDecode(s);
    expect(sig.length).toBe(64); // raw r||s, not DER
    const ok = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      sig,
      new TextEncoder().encode(`${h}.${p}`)
    );
    expect(ok).toBe(true);
  });

  it('is cached for 50 minutes, then refreshed', async () => {
    const a = await apns.providerToken(cfg, 1_900_000_000);
    const b = await apns.providerToken(cfg, 1_900_000_000 + 49 * 60);
    const c = await apns.providerToken(cfg, 1_900_000_000 + 51 * 60);
    expect(b).toBe(a);
    expect(c).not.toBe(a);
  });
});

describe('sendToDevice', () => {
  it('posts to the env host with liveactivity headers', async () => {
    const { fn, calls } = stubFetch([{ status: 200 }]);
    const res = await apns.sendToDevice(
      cfg,
      'sandbox',
      'abc123',
      { aps: { event: 'update' } },
      { fetchFn: fn }
    );
    expect(res).toEqual({ ok: true, status: 200, tokenDead: false });
    const call = calls[0];
    if (!call) throw new Error('no call');
    expect(call.url).toBe('https://api.sandbox.push.apple.com/3/device/abc123');
    expect(call.init.method).toBe('POST');
    expect(header(call, 'apns-topic')).toBe(
      'com.example.app.push-type.liveactivity'
    );
    expect(header(call, 'apns-push-type')).toBe('liveactivity');
    expect(header(call, 'apns-priority')).toBe('10');
    expect(header(call, 'authorization')).toMatch(
      /^bearer [\w-]+\.[\w-]+\.[\w-]+$/
    );
    expect(JSON.parse(String(call.init.body))).toEqual({
      aps: { event: 'update' },
    });

    const prod = stubFetch([{ status: 200 }]);
    await apns.sendToDevice(cfg, 'production', 't', {}, { fetchFn: prod.fn });
    expect(prod.calls[0]?.url).toBe('https://api.push.apple.com/3/device/t');
  });

  it('flags 410 and 400 BadDeviceToken/Unregistered as a dead token', async () => {
    for (const [status, reason, dead] of [
      [410, 'Unregistered', true],
      [400, 'BadDeviceToken', true],
      [400, 'Unregistered', true],
      [400, 'BadTopic', false],
      [500, 'InternalServerError', false],
    ] as const) {
      const { fn } = stubFetch([{ status, body: JSON.stringify({ reason }) }]);
      const res = await apns.sendToDevice(
        cfg,
        'production',
        't',
        {},
        {
          fetchFn: fn,
        }
      );
      expect(res).toEqual({ ok: false, status, reason, tokenDead: dead });
    }
  });

  it('never throws on a network error', async () => {
    const fn = (async () => {
      throw new Error('boom');
    }) as unknown as typeof fetch;
    const res = await apns.sendToDevice(
      cfg,
      'production',
      't',
      {},
      {
        fetchFn: fn,
      }
    );
    expect(res).toEqual({
      ok: false,
      status: 0,
      reason: 'boom',
      tokenDead: false,
    });
  });
});

describe('broadcast channels', () => {
  it('creates a channel and returns the apns-channel-id header', async () => {
    const { fn, calls } = stubFetch([
      { status: 201, headers: { 'apns-channel-id': 'chan-1' } },
    ]);
    const id = await apns.createChannel(cfg, 'production', { fetchFn: fn });
    expect(id).toBe('chan-1');
    const call = calls[0];
    if (!call) throw new Error('no call');
    expect(call.url).toBe(
      'https://api-manage-broadcast.push.apple.com:2196/1/apps/com.example.app/channels'
    );
    expect(call.init.method).toBe('POST');
    expect(JSON.parse(String(call.init.body))).toEqual({
      'message-storage-policy': 1,
      'push-type': 'LiveActivity',
    });
  });

  it('uses the sandbox manage host and returns null on failure', async () => {
    const { fn, calls } = stubFetch([{ status: 400 }]);
    expect(
      await apns.createChannel(cfg, 'sandbox', { fetchFn: fn })
    ).toBeNull();
    expect(calls[0]?.url).toBe(
      'https://api-manage-broadcast.sandbox.push.apple.com:2195/1/apps/com.example.app/channels'
    );
  });

  it('deletes a channel with the apns-channel-id header', async () => {
    const { fn, calls } = stubFetch([{ status: 204 }]);
    expect(
      await apns.deleteChannel(cfg, 'production', 'chan-1', { fetchFn: fn })
    ).toBe(true);
    const call = calls[0];
    if (!call) throw new Error('no call');
    expect(call.init.method).toBe('DELETE');
    expect(header(call, 'apns-channel-id')).toBe('chan-1');
  });

  it('broadcasts with channel id, liveactivity type and a non-zero expiration', async () => {
    const { fn, calls } = stubFetch([{ status: 200 }]);
    const res = await apns.broadcast(
      cfg,
      'sandbox',
      'chan-1',
      { aps: { event: 'end' } },
      { fetchFn: fn, nowSec: 1_000 }
    );
    expect(res.ok).toBe(true);
    const call = calls[0];
    if (!call) throw new Error('no call');
    expect(call.url).toBe(
      'https://api-broadcast.sandbox.push.apple.com/4/broadcasts/apps/com.example.app'
    );
    expect(header(call, 'apns-channel-id')).toBe('chan-1');
    expect(header(call, 'apns-push-type')).toBe('liveactivity');
    expect(header(call, 'apns-priority')).toBe('10');
    expect(header(call, 'apns-expiration')).toBe(String(1_000 + 8 * 3600));
  });
});
