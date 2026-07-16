export type { Channel } from '@/platform/contracts/channel.js';
import type { Channel } from '@/platform/contracts/channel.js';

export interface NormalizedInboundMessage {
  channel: Channel;
  channelAccountId: string;
  externalUserId: string;
  providerMessageId: string;
  text: string;
  receivedAt: Date;
  verifiedByChannel: boolean;
}

export interface SendTextResult {
  providerMessageId?: string;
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
