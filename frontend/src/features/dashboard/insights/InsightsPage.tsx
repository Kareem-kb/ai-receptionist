import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Session } from '@supabase/supabase-js';
import { usePollingResource } from '@/features/dashboard/usePollingResource';
import InsightsView from './InsightsView';
import { getInsights } from './insights.api';
import type { InsightChannel } from './insights.types';
import ResourceErrorState from '@/features/dashboard/ResourceErrorState';

interface InsightsPageProps {
  session: Session;
  onUpdated: (date: Date) => void;
  timeZone: string;
}

export default function InsightsPage({ session, onUpdated, timeZone }: InsightsPageProps) {
  const { t } = useTranslation();
  const [days, setDays] = useState(30);
  const [channel, setChannel] = useState<InsightChannel>('all');
  const load = useCallback(
    (bypassCache: boolean) =>
      getInsights(session.access_token, days, channel, timeZone, bypassCache),
    [channel, days, session.access_token, timeZone]
  );
  const resource = usePollingResource(load, onUpdated);
  if (!resource.loading && resource.error && !resource.data) {
    return <ResourceErrorState title={t('insights.unavailable')} description={t('insights.unavailableDescription')} onRetry={() => void resource.reload(true, true)} />;
  }
  return <InsightsView insights={resource.data} loading={resource.loading} refreshError={resource.error} days={days} channel={channel} onDaysChange={setDays} onChannelChange={setChannel} />;
}
