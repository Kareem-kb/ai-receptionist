import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { InfoTooltip } from './InfoTooltip';

describe('InfoTooltip', () => {
  it('explains a label on hover and remains keyboard accessible', async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider>
        <InfoTooltip
          label="General conversation"
          content="A general message that did not require a booking action."
          accessibleLabel="More information about General conversation"
        />
      </TooltipProvider>,
    );

    const trigger = screen.getByRole('button', { name: 'More information about General conversation' });
    await user.hover(trigger);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('did not require a booking action');

    await user.unhover(trigger);
    trigger.focus();
    expect(trigger).toHaveFocus();
  });
});
