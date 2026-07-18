import { importOutpatientCatalog } from '@/features/catalog/import/catalog.importer.js';

await importOutpatientCatalog(process.argv[2]);
