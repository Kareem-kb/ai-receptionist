import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { TooltipProvider } from '@/shared/ui/tooltip';
import InsightsView from './InsightsView';
import type { DashboardInsights } from './insights.types';

const emptyInsights = {
  range: { from: '2026-06-22', to: '2026-07-21', channel: 'all' },
  ai: {
    conversations: 0,
    inbound_messages: 0,
    ai_runs: 0,
    successful_runs: 0,
    failed_runs: 0,
    successful_actions: 0,
    total_actions: 0,
    input_tokens: 0,
    output_tokens: 0,
    actual_cost_microusd: 0,
    billable_cost_microusd: 0,
    resolved_rate: 0,
    action_success_rate: 0,
  },
  funnel: {
    booking_intent_conversations: 0,
    availability_checks: 0,
    booking_attempts: 0,
    booked_conversations: undefined,
    booking_conversion_rate: 0,
  },
  cost: {
    actual_cost_microusd: 0,
    markup_microusd: 0,
    billable_cost_microusd: 0,
    cost_per_conversation_microusd: 0,
    cost_per_successful_booking_microusd: 0,
  },
  appointments: {
    total: 0,
    scheduled: 0,
    cancelled: 0,
    rescheduled: 0,
    completed: 0,
    no_show: 0,
    unique_patients: 0,
    repeat_patients: 0,
    repeat_patient_share: 0,
    reminders_delivered: 0,
    reminders_sent: 0,
    reminder_delivery_rate: 0,
  },
  daily_activity: [],
  channel_breakdown: [],
  intent_breakdown: [],
  tool_breakdown: [],
  department_activity: [],
  health: {
    knowledge_chunks: 1,
    last_knowledge_ingestion: null,
    stuck_runs: 0,
    failed_messages_24h: 0,
    database_bytes: 0,
  },
} as unknown as DashboardInsights;

describe('InsightsView', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('renders an invalid or missing AI booking count as a numeric zero ratio in Arabic', async () => {
    await i18n.changeLanguage('ar');

    render(
      <TooltipProvider>
        <InsightsView
          insights={emptyInsights}
          loading={false}
          days={30}
          channel="all"
          onDaysChange={() => undefined}
          onChannelChange={() => undefined}
        />
      </TooltipProvider>,
    );

    expect(screen.getByText('0/0')).toBeInTheDocument();
    expect(screen.queryByText(/ليس رقمًا/)).not.toBeInTheDocument();
  });
});
