export type { Channel, SendTextResult } from '@/shared/contracts.js';
import type { Channel, SendTextResult } from '@/shared/contracts.js';

export interface NormalizedInboundMessage {
  channel: Channel;
  channelAccountId: string;
  externalUserId: string;
  providerMessageId: string;
  text: string;
  receivedAt: Date;
  verifiedByChannel: boolean;
}

export interface ChannelAdapter {
  readonly channel: Channel;
  sendText(externalUserId: string, text: string): Promise<SendTextResult>;
}

export interface ChannelProcessingContext {
  channel: Channel;
  channelIdentityId: string;
  conversationId: string;
  aiRunId: string;
  customerId?: string;
  patientPhone?: string;
  identityVerified: boolean;
}
