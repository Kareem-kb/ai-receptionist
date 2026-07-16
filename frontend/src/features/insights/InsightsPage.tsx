import { useCallback, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { usePollingResource } from '@/shared/hooks/use-polling-resource';
import InsightsView from './components/InsightsView';
import { getInsights } from './insights.api';
import type { InsightChannel } from './insights.types';

interface InsightsPageProps { session: Session; onUpdated: (date: Date) => void }

export default function InsightsPage({ session, onUpdated }: InsightsPageProps) {
  const [days, setDays] = useState(30);
  const [channel, setChannel] = useState<InsightChannel>('all');
  const load = useCallback((bypassCache: boolean) => getInsights(session.access_token, days, channel, bypassCache), [channel, days, session.access_token]);
  const resource = usePollingResource(load, onUpdated);
  return <InsightsView insights={resource.data} loading={resource.loading} days={days} channel={channel} onDaysChange={setDays} onChannelChange={setChannel} />;
}
