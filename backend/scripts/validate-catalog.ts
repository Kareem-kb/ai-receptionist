import { loadCatalogBundle } from '@/features/catalog/import/catalog.loader.js';
import { validateCatalog } from '@/features/catalog/import/catalog.validation.js';

const directory = process.argv[2] ?? new URL('../catalog/outpatient-v1', import.meta.url).pathname;
const catalog = await loadCatalogBundle(directory);
const issues = validateCatalog(catalog);

if (issues.length) {
  console.error(issues.map((issue) => `${issue.code} ${issue.entity}: ${issue.detail}`).join('\n'));
  process.exitCode = 1;
} else {
  console.log(JSON.stringify({
    status: 'valid',
    version: catalog.version,
    services: catalog.services.length,
    variants: catalog.variants.length,
    prices: catalog.prices.length,
    offers: catalog.offers.length,
    doctorProfiles: catalog.doctorProfiles.length,
    careGuidance: catalog.careGuidance.length,
  }, null, 2));
}
