import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const client = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock('@/platform/database/transaction.js', () => ({
  withTransaction: (action: (databaseClient: typeof client) => unknown) => action(client),
}));
const poolQuery = vi.hoisted(() => vi.fn());
vi.mock('@/platform/database/pool.js', () => ({
  pool: { query: poolQuery },
}));

import { catalogDashboardRouter } from './catalog.routes.js';

const actorRole = { current: 'administrator' as 'owner' | 'administrator' | 'manager' };

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  Object.assign(req, {
    dashboardPerson: {
      id: '11111111-1111-4111-8111-111111111111',
      authUserId: 'auth-user',
      personType: 'staff',
      dashboardRole: actorRole.current,
      displayName: 'Staff User',
    },
  });
  next();
});
app.use(catalogDashboardRouter);

describe('current catalog write contracts', () => {
  beforeEach(() => {
    client.query.mockReset();
  });

  it('replaces opening hours with one set-based insert', async () => {
    client.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ day_of_week: 0, start_local: '09:00:00', end_local: '17:00:00' }],
      });

    const response = await request(app)
      .put('/catalog/opening-hours')
      .send({ openingHours: [{ dayOfWeek: 0, startLocal: '09:00', endLocal: '17:00' }] });

    expect(response.status).toBe(200);
    expect(response.body.openingHours).toHaveLength(1);
    expect(client.query).toHaveBeenCalledTimes(3);
    expect(client.query.mock.calls[1][0]).toContain('unnest');
  });

  it('rejects duplicate or reversed opening hours', async () => {
    const duplicate = { dayOfWeek: 0, startLocal: '17:00', endLocal: '09:00' };
    const response = await request(app)
      .put('/catalog/opening-hours')
      .send({ openingHours: [duplicate, duplicate] });

    expect(response.status).toBe(400);
    expect(client.query).not.toHaveBeenCalled();
  });

  it('replaces closure dates with one set-based insert', async () => {
    client.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ closed_on: '2026-09-23', reason: 'Holiday', created_at: 'now' }],
      });

    const response = await request(app)
      .put('/catalog/closures')
      .send({ closures: [{ closedOn: '2026-09-23', reason: 'Holiday' }] });

    expect(response.status).toBe(200);
    expect(response.body.closures[0].closed_on).toBe('2026-09-23');
    expect(client.query.mock.calls[1][0]).toContain('unnest');
    expect(client.query.mock.calls[2][0]).toContain("to_char(closed_on, 'YYYY-MM-DD')");
  });

  it('rejects unsupported professional data fields', async () => {
    const response = await request(app)
      .post('/catalog/people')
      .send({
        personType: 'doctor',
        displayName: 'Doctor One',
        spokenLanguages: ['English'],
        isBookable: true,
        serviceIds: [],
        professionalData: {
          department: 'General Care',
          ageGroups: ['adult'],
        },
      });

    expect(response.status).toBe(400);
    expect(client.query).not.toHaveBeenCalled();
  });

  it('accepts the RFC UUID format used by seeded catalog records', async () => {
    client.query.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const response = await request(app).delete(
      '/catalog/categories/30000000-0000-4000-8000-000000000201'
    );

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: 'Category not found' });
    expect(client.query).toHaveBeenCalledTimes(1);
  });

  it('rejects a manager attempting a catalog mutation', async () => {
    actorRole.current = 'manager';
    try {
      const response = await request(app).post('/catalog/categories').send({ name: 'Dermatology' });

      expect(response.status).toBe(403);
    } finally {
      actorRole.current = 'administrator';
    }
  });

  it('lets an administrator past the catalog guard', async () => {
    const response = await request(app).post('/catalog/categories').send({ name: 'Dermatology' });

    // The route body is unmocked here, so only the authorization outcome is
    // asserted: a manager gets a clean 403, an administrator does not.
    expect(response.status).not.toBe(403);
  });
});

interface CatalogRoute {
  method: string;
  path: string;
}

const CATALOG_ID = '30000000-0000-4000-8000-000000000201';

/* Derived from the router itself rather than a hand-written list, so a new
   mutation route is covered the moment it is added. */
const mutationRoutes = (): CatalogRoute[] => {
  const stack = (
    catalogDashboardRouter as unknown as {
      stack: Array<{ route?: { path: string; methods: Record<string, boolean> } }>;
    }
  ).stack;

  return stack.flatMap((layer) => {
    const route = layer.route;
    if (!route) return [];
    return Object.keys(route.methods)
      .filter((method) => route.methods[method])
      .filter((method) => !['get', 'head', 'options'].includes(method))
      .map((method) => ({ method: method.toLowerCase(), path: route.path }));
  });
};

const send = (method: string, path: string) => {
  switch (method) {
    case 'post':
      return request(app).post(path).send({});
    case 'put':
      return request(app).put(path).send({});
    case 'patch':
      return request(app).patch(path).send({});
    case 'delete':
      return request(app).delete(path);
    default:
      throw new Error('unexpected method: ' + method);
  }
};

const fill = (routePath: string) => routePath.replace(':id', CATALOG_ID);

describe('the catalog write surface is closed to managers', () => {
  beforeEach(() => {
    client.query.mockReset();
    poolQuery.mockReset();
  });

  it('still guards the same eighteen mutation routes', () => {
    const routes = mutationRoutes();
    const labels = routes.map((route) => route.method + ' ' + route.path);

    expect(routes).toHaveLength(18);
    expect(labels).toContain('post /catalog/categories');
    expect(labels).toContain('delete /catalog/services/:id');
    expect(labels).toContain('put /catalog/packages/:id/components');
    expect(labels).toContain('post /catalog/clinical-rules');
    expect(labels.every((label) => label.includes('/catalog'))).toBe(true);
  });

  it('returns 403 for a manager on every single mutation route', async () => {
    actorRole.current = 'manager';
    try {
      for (const route of mutationRoutes()) {
        const response = await send(route.method, fill(route.path));

        expect(response.status, route.method + ' ' + route.path).toBe(403);
      }
      // The guard fires before the handler, so no statement is ever issued.
      expect(client.query).not.toHaveBeenCalled();
      expect(poolQuery).not.toHaveBeenCalled();
    } finally {
      actorRole.current = 'administrator';
    }
  });

  it('lets an owner and an administrator past the guard on every mutation route', async () => {
    for (const role of ['owner', 'administrator'] as const) {
      actorRole.current = role;
      client.query.mockResolvedValue({ rows: [], rowCount: 0 });
      poolQuery.mockResolvedValue({ rows: [], rowCount: 0 });

      for (const route of mutationRoutes()) {
        const response = await send(route.method, fill(route.path));

        expect(response.status, role + ': ' + route.method + ' ' + route.path).not.toBe(403);
      }
    }
    actorRole.current = 'administrator';
    client.query.mockReset();
    poolQuery.mockReset();
  });

  it('still lets a manager read the catalog', async () => {
    actorRole.current = 'manager';
    try {
      client.query.mockResolvedValue({ rows: [], rowCount: 0 });
      poolQuery.mockResolvedValue({ rows: [], rowCount: 0 });

      const response = await request(app).get('/catalog');

      // requireCatalogAccess covers reads; only writes need requireAdmin.
      expect(response.status).not.toBe(403);
    } finally {
      actorRole.current = 'administrator';
      client.query.mockReset();
    }
  });

  it('refuses a manager before any validation can run', async () => {
    actorRole.current = 'manager';
    try {
      // A malformed body would normally produce 400. The authorization guard
      // must short-circuit first, so the manager still sees 403.
      const response = await request(app)
        .put('/catalog/opening-hours')
        .send({ openingHours: 'this is not an array' });

      expect(response.status).toBe(403);
      expect(client.query).not.toHaveBeenCalled();
    } finally {
      actorRole.current = 'administrator';
    }
  });
});
