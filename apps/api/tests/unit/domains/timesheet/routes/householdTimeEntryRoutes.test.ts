/**
 * `POST /households/:householdId/time-entries` — a parent adds hours for the
 * nanny. Same harness as `householdTimesheetRoutes.test.ts`: the REAL router,
 * `validate()` and `errorHandler` on a real express app driven with fetch;
 * only the auth boundary and the services are stubbed. The stubbed
 * `requireAuth` answers 401 without an Authorization header so the preset's
 * ordering (auth before validation) is visible.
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

const HOUSEHOLD_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CARER_ID = 'bbbbbbbb-bbbb-4bbb-9bbb-bbbbbbbbbbbb';
const AUTH_USER_ID = 'parent-1';
const AUTH = { authorization: 'Bearer t', 'content-type': 'application/json' };

let server: import('node:http').Server;
let baseUrl: string;
let createEntryForCarerMock: ReturnType<typeof mock>;
let listForHouseholdWeekMock: ReturnType<typeof mock>;

beforeAll(async () => {
  createEntryForCarerMock = mock(async (..._args: unknown[]) => ({
    id: 't-added',
  }));
  listForHouseholdWeekMock = mock(async (..._args: unknown[]) => [
    { id: 't1' },
  ]);

  mock.module('../../../../../src/middlewares/auth', () => ({
    requireAuth: (req: any, res: any, next: any) => {
      if (!req.headers.authorization) {
        return res.status(401).json({ success: false });
      }
      req.user = { id: AUTH_USER_ID };
      next();
    },
    validateSession: mock((_req: any, _res: any, next: any) => next()),
    resolveSessionUser: mock(async () => null),
  }));
  mock.module(
    '../../../../../src/domains/timesheet/services/timesheetQueryService',
    () => ({
      timesheetQueryService: {
        listForHouseholdWeek: (...args: unknown[]) =>
          listForHouseholdWeekMock(...args),
      },
    })
  );
  mock.module(
    '../../../../../src/domains/timesheet/services/timesheetCommandService',
    () => ({
      timesheetCommandService: {
        createEntryForCarer: (...args: unknown[]) =>
          createEntryForCarerMock(...args),
      },
    })
  );

  // Dynamic imports AFTER every mock.module() (docs/09-TESTING.md §4).
  const express = (await import('express')).default;
  const householdTimeEntryRoutes = (
    await import(
      '../../../../../src/domains/timesheet/routes/householdTimeEntryRoutes'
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
  app.use('/households/:householdId/time-entries', householdTimeEntryRoutes);
  app.use(errorHandler);

  server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(() => {
  server?.close();
});

beforeEach(() => {
  createEntryForCarerMock.mockClear();
  listForHouseholdWeekMock.mockClear();
});

const body = {
  carer_id: CARER_ID,
  clock_in_at: '2026-08-04T08:00:00.000Z',
  clock_out_at: '2026-08-04T12:00:00.000Z',
};

const post = (payload: unknown, headers: Record<string, string> = AUTH) =>
  fetch(`${baseUrl}/households/${HOUSEHOLD_ID}/time-entries`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

describe('POST /households/:householdId/time-entries', () => {
  it('401 without auth, before anything else runs', async () => {
    const res = await post(body, { 'content-type': 'application/json' });
    expect(res.status).toBe(401);
    expect(createEntryForCarerMock).not.toHaveBeenCalled();
  });

  it('400 on an invalid body (missing carer_id)', async () => {
    const { carer_id: _omit, ...rest } = body;
    const res = await post(rest);
    expect(res.status).toBe(400);
    expect(createEntryForCarerMock).not.toHaveBeenCalled();
  });

  it('a valid body reaches the controller as (user, householdId, body) → 201', async () => {
    const res = await post(body);
    expect(res.status).toBe(201);
    expect(createEntryForCarerMock).toHaveBeenCalledWith(
      AUTH_USER_ID,
      HOUSEHOLD_ID,
      body
    );
    const json = (await res.json()) as { data: unknown };
    expect(json.data).toEqual({ time_entry: { id: 't-added' } });
  });
});

describe('GET /households/:householdId/time-entries', () => {
  it('still lists', async () => {
    const res = await fetch(
      `${baseUrl}/households/${HOUSEHOLD_ID}/time-entries?week_start=2026-08-03`,
      { headers: AUTH }
    );
    expect(res.status).toBe(200);
    expect(listForHouseholdWeekMock).toHaveBeenCalledTimes(1);
  });
});
