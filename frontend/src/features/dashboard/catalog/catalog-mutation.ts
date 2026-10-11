import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RunMutation } from './catalog-form.shared';

/** Shared mutation runner: saving flag, error banner text, and reload-after-success. */
export function useCatalogMutation(onReload: () => Promise<void>) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const [mutationError, setMutationError] = useState<string | null>(null);

  const run: RunMutation = async (action) => {
    setSaving(true);
    setMutationError(null);
    try {
      await action();
      await onReload();
      return true;
    } catch (cause) {
      setMutationError(
        cause instanceof Error ? cause.message : t("catalogCurrent.saveFailed"),
      );
      return false;
    } finally {
      setSaving(false);
    }
  };

  return { run, saving, mutationError };
}
