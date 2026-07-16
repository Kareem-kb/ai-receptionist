import { importOutpatientCatalog } from '@/features/catalog/catalog.importer.js';

await importOutpatientCatalog(process.argv[2]);
