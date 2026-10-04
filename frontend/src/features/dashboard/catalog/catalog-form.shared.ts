/** Shared catalog form helpers. Kept separate from catalog-ui.tsx so that module
 * exports only components and React Fast Refresh stays effective. */

export type RunMutation = (action: () => Promise<unknown>) => Promise<boolean>;

export const controlClass =
  'h-8 w-full rounded-lg border border-input bg-input/30 px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50';

export const optional = (value: string) => value.trim() || null;

export const timeValue = (value: string) => value.slice(0, 5);
