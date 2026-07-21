import type { PoolClient } from 'pg';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/database/pool.js', () => ({ pool: {} }));

import {
  blockingImportIssues,
  defaultCatalogDirectory,
  importPrices,
  prepareCatalogSnapshot,
  resolveCatalogDoctor,
  syncCatalogDepartments,
} from './catalog.importer.js';
import type { CatalogBundle, PriceRow } from './catalog.import-schema.js';

const compactSql = (value: unknown): string => String(value).replace(/\s+/g, ' ').trim();

describe('catalog snapshot ownership', () => {
  it('resolves the default bundle from backend/catalog', async () => {
    const manifest = JSON.parse(
      await readFile(resolve(defaultCatalogDirectory, 'manifest.json'), 'utf8')
    );

    expect(defaultCatalogDirectory).toMatch(/backend\/catalog\/outpatient-v1\/?$/);
    expect(manifest.version).toBe('outpatient-v1.0.4');
  });

  it('treats natural offer expiry as nonblocking at both importer validation gates', () => {
    expect(
      blockingImportIssues([
        { code: 'expired_active_offer', entity: 'OLD' },
        { code: 'active_service_missing_price', entity: 'BROKEN' },
      ])
    ).toEqual([{ code: 'active_service_missing_price', entity: 'BROKEN' }]);
    expect(
      blockingImportIssues([
        { error_code: 'expired_active_offer', entity_code: 'OLD' },
        { error_code: 'overlapping_current_prices', entity_code: 'BROKEN' },
      ])
    ).toEqual([{ error_code: 'overlapping_current_prices', entity_code: 'BROKEN' }]);
  });
  it('retires import-owned prices before variants and preserves dashboard-owned rows', async () => {
    const query = vi.fn().mockResolvedValue({ rowCount: 0, rows: [] });
    const client = { query } as unknown as PoolClient;

    await prepareCatalogSnapshot(client);

    const statements = query.mock.calls.map(([sql]) => compactSql(sql));
    expect(statements).toHaveLength(7);
    expect(statements[0]).toContain('UPDATE private.catalog_services');
    expect(statements[1]).toContain('UPDATE private.service_price_versions');
    expect(statements[2]).toContain('UPDATE private.service_variants');

    for (const statement of statements.slice(0, 3)) {
      expect(statement).toContain("metadata ? 'catalog_version'");
      expect(statement).toContain("metadata->>'managed_by' IS DISTINCT FROM 'dashboard'");
    }
    for (const statement of statements.slice(3, 6)) {
      expect(statement).toContain("source <> 'dashboard'");
    }
    expect(statements[6]).toContain('DELETE FROM private.package_components');
    expect(statements[6]).toContain("package_component.managed_by = 'catalog_import'");
    expect(statements[6]).toContain('package.metadata');
    expect(statements[6]).toContain("package.metadata->>'managed_by' IS DISTINCT FROM 'dashboard'");
  });

  it('skips file prices for dashboard-owned groups and dashboard-owned versions', async () => {
    const price = (serviceCode: string, version = 1): PriceRow => ({
      service_code: serviceCode,
      version,
      price_type: 'fixed',
      amount_min: 100,
      amount_max: 100,
      insurance_note_en: '',
      insurance_note_ar: '',
      inclusions_en: '',
      inclusions_ar: '',
      exclusions_en: '',
      exclusions_ar: '',
      required_consumables_en: '',
      required_consumables_ar: '',
      effective_from: '2026-01-01',
      source_kind: 'clinic',
      source: 'catalog.tsv',
      source_links: '',
      approval_status: 'approved',
      approver: 'Catalog reviewer',
      review_date: '2027-01-01',
    });
    const catalog = {
      prices: [price('DASHBOARD_GROUP'), price('DASHBOARD_VERSION', 4), price('IMPORT_GROUP')],
    } as unknown as CatalogBundle;
    const query = vi.fn().mockImplementation(async (sql: unknown) => {
      if (compactSql(sql).startsWith('SELECT service_id::text')) {
        return {
          rowCount: 2,
          rows: [
            {
              service_id: 'service-dashboard-group',
              variant_id: null,
              version: 2,
              approval_status: 'approved',
            },
            {
              service_id: 'service-dashboard-version',
              variant_id: null,
              version: 4,
              approval_status: 'retired',
            },
          ],
        };
      }
      return { rowCount: 1, rows: [{ id: 'imported-price' }] };
    });
    const client = { query } as unknown as PoolClient;

    await importPrices(
      client,
      catalog,
      new Map([
        ['DASHBOARD_GROUP', 'service-dashboard-group'],
        ['DASHBOARD_VERSION', 'service-dashboard-version'],
        ['IMPORT_GROUP', 'service-import-group'],
      ]),
      new Map()
    );

    expect(query).toHaveBeenCalledTimes(2);
    expect(compactSql(query.mock.calls[1][0])).toContain(
      'INSERT INTO private.service_price_versions'
    );
    expect(query.mock.calls[1][1]?.[0]).toBe('service-import-group');
  });

  it('skips every file price owned by a tombstoned service', async () => {
    const catalog = {
      prices: [
        {
          service_code: 'REMOVED.SERVICE',
          version: 1,
          price_type: 'fixed',
          amount_min: 100,
          amount_max: 100,
          insurance_note_en: '',
          insurance_note_ar: '',
          inclusions_en: '',
          inclusions_ar: '',
          exclusions_en: '',
          exclusions_ar: '',
          required_consumables_en: '',
          required_consumables_ar: '',
          effective_from: '2026-01-01',
          source_kind: 'clinic',
          source: 'catalog.tsv',
          source_links: '',
          approval_status: 'approved',
          approver: 'Catalog reviewer',
          review_date: '2027-01-01',
        },
      ],
    } as unknown as CatalogBundle;
    const query = vi.fn().mockResolvedValue({
      rowCount: 0,
      rows: [],
    });

    await importPrices(
      { query } as unknown as PoolClient,
      catalog,
      new Map([['REMOVED.SERVICE', 'removed-service-id']]),
      new Map(),
      new Set(['REMOVED.SERVICE'])
    );

    expect(query).toHaveBeenCalledOnce();
    expect(compactSql(query.mock.calls[0][0])).toContain('SELECT service_id::text');
  });

  it('resolves an imported doctor through the stable key before the editable directory name', async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rowCount: 1,
      rows: [{ doctor_id: 'doctor-id' }],
    });

    await expect(
      resolveCatalogDoctor({ query } as unknown as PoolClient, 'Original Name')
    ).resolves.toBe('doctor-id');
    expect(query).toHaveBeenCalledOnce();
    expect(compactSql(query.mock.calls[0][0])).toContain('catalog_doctor_import_keys');
    expect(query.mock.calls[0][1]).toEqual(['original name']);
  });

  it('never remaps an import key that another doctor reserved concurrently', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rowCount: 0, rows: [] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 'directory-doctor' }] })
      .mockResolvedValueOnce({ rowCount: 0, rows: [] });

    await expect(
      resolveCatalogDoctor({ query } as unknown as PoolClient, 'Original Name')
    ).rejects.toThrow('already reserved');

    expect(compactSql(query.mock.calls[2][0])).toContain(
      'WHERE catalog_doctor_import_keys.doctor_id=EXCLUDED.doctor_id'
    );
    expect(compactSql(query.mock.calls[2][0])).toContain('RETURNING doctor_id');
    expect(query.mock.calls[2][1]).toEqual(['original name', 'directory-doctor']);
  });

  it('synchronizes distinct department names supplied by file imports', async () => {
    const query = vi.fn().mockResolvedValue({ rowCount: 0, rows: [] });
    const catalog = {
      services: [{ department: 'Neurology' }],
      variants: [{ department: 'Neurology' }],
      offers: [{ department: 'Cardiology' }],
      careGuidance: [{ recommended_department: 'Cardiology' }],
    } as unknown as CatalogBundle;

    await syncCatalogDepartments({ query } as unknown as PoolClient, catalog);

    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls.map(([, values]) => values?.[0]).sort()).toEqual([
      'Cardiology',
      'Neurology',
    ]);
  });
});
