import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
  careGuidanceRowSchema,
  doctorProfileRowSchema,
  offerRowSchema,
  packageComponentRowSchema,
  priceRowSchema,
  serviceRowSchema,
  variantRowSchema,
  type CatalogBundle,
} from './catalog.import-schema.js';

const manifestSchema = z.object({ version: z.string().min(1) });

const parseTsv = <T>(text: string, schema: z.ZodType<T>, filename: string): T[] => {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) throw new Error(`${filename} is empty.`);
  const headers = lines[0].split('\t');

  return lines.slice(1).map((line, index) => {
    const values = line.split('\t');
    if (values.length !== headers.length) {
      throw new Error(`${filename}:${index + 2} has ${values.length} columns; expected ${headers.length}.`);
    }
    const raw = Object.fromEntries(headers.map((header, column) => [header, values[column]]));
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      throw new Error(`${filename}:${index + 2}: ${z.prettifyError(parsed.error)}`);
    }
    return parsed.data;
  });
};

export const loadCatalogBundle = async (directory: string): Promise<CatalogBundle> => {
  const read = async <T>(filename: string, schema: z.ZodType<T>) =>
    parseTsv(await readFile(resolve(directory, filename), 'utf8'), schema, filename);
  const manifest = manifestSchema.parse(JSON.parse(await readFile(resolve(directory, 'manifest.json'), 'utf8')));

  return {
    version: manifest.version,
    services: await read('services.tsv', serviceRowSchema),
    variants: await read('variants.tsv', variantRowSchema),
    prices: await read('prices.tsv', priceRowSchema),
    packageComponents: await read('package-components.tsv', packageComponentRowSchema),
    offers: await read('offers.tsv', offerRowSchema),
    doctorProfiles: await read('doctor-profiles.tsv', doctorProfileRowSchema),
    careGuidance: await read('care-guidance.tsv', careGuidanceRowSchema),
  };
};
