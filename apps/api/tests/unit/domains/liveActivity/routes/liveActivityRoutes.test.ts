/**
 * `/live-activities/{start,update}-token` — real express router, validator,
 * token service and errorHandler; only `requireAuth` and the repository are
 * stubbed. Covers validation, the start-token upsert, and update-token's
 * carer-or-active-parent gate (404 for everything else, never 403).
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  mock,
} from 'bun:test';
import type { AddressInfo } from 'node:net';
import type { NextFunction, Request, Response } from 'express';

const ME = 'me-1';
let server: import('node:http').Server;
let baseUrl: string;

const repo = {
  upsertStartToken: mock(async (..._a: unknown[]) => undefined),
  upsertUpdateToken: mock(async (..._a: unknown[]) => undefined),
  findShiftAccess: mock(
    async (
      ..._a: unknown[]
    ): Promise<{ carer_id: string | null; role: string | null } | null> => null
  ),
};

beforeAll(async () => {
  mock.module('../../../../../src/middlewares/auth', () => ({
    requireAuth: (req: Request, _res: Response, next: NextFunction) => {
      req.user = { id: ME } as Request['user'];
      next();
    },
    validateSession: mock((_req: Request, _res: Response, next: NextFunction) =>
      next()
    ),
    resolveSessionUser: mock(async () => null),
  }));
  mock.module(
    '../../../../../src/domains/liveActivity/repositories/liveActivityRepository',
    () => ({ liveActivityRepository: repo })
  );

  const express = (await import('express')).default;
  const routes = (
    await import(
      '../../../../../src/domains/liveActivity/routes/liveActivityRoutes'
    )
  ).default;
  const { requestId } = await import(
    '../../../../../src/middlewares/requestId'
  );
  const { errorHandler } = await import(
    '../../../../../src/middlewares/errorHandler'
  );
  const app = express();
  app.use(requestId);
  app.use(express.json());
  app.use('/live-activities', routes);
  app.use(errorHandler);
  server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server?.close();
});

beforeEach(() => {
  for (const m of Object.values(repo)) m.mockClear();
});

const post = (path: string, body: unknown) =>
  fetch(`${baseUrl}/live-activities/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('POST /live-activities/start-token', () => {
  it('upserts the caller’s token', async () => {
    const body = {
      deviceId: 'dev-1',
      token: 'abc',
      apnsEnv: 'production',
      iosVersion: '18.2',
    };
    const res = await post('start-token', body);
    expect(res.status).toBe(200);
    expect(repo.upsertStartToken).toHaveBeenCalledWith(ME, body);
  });

  it('400s an invalid body without writing', async () => {
    const res = await post('start-token', {
      deviceId: 'dev-1',
      token: 'abc',
      apnsEnv: 'staging',
      iosVersion: '18.2',
    });
    expect(res.status).toBe(400);
    expect(repo.upsertStartToken).not.toHaveBeenCalled();
  });
});

describe('POST /live-activities/update-token', () => {
  const body = {
    deviceId: 'dev-1',
    shiftId: 'shift-1',
    token: 'upd',
    apnsEnv: 'sandbox',
  };

  it('accepts the shift’s carer and an active owner/parent', async () => {
    for (const access of [
      { carer_id: ME, role: 'nanny' },
      { carer_id: 'someone', role: 'owner' },
      { carer_id: 'someone', role: 'parent' },
    ]) {
      repo.findShiftAccess.mockImplementationOnce(async () => access);
      const res = await post('update-token', body);
      expect(res.status).toBe(200);
    }
    expect(repo.upsertUpdateToken).toHaveBeenCalledTimes(3);
    expect(repo.upsertUpdateToken).toHaveBeenCalledWith(ME, body);
  });

  it('404s a missing shift, a non-member, another nanny, and a removed carer alike', async () => {
    for (const access of [
      null,
      { carer_id: 'someone', role: null },
      { carer_id: 'someone', role: 'nanny' },
      { carer_id: ME, role: null },
    ]) {
      repo.findShiftAccess.mockImplementationOnce(async () => access);
      const res = await post('update-token', body);
      expect(res.status).toBe(404);
      const json = (await res.json()) as { error: { code: string } };
      expect(json.error.code).toBe('NOT_FOUND');
    }
    expect(repo.upsertUpdateToken).not.toHaveBeenCalled();
  });
});
