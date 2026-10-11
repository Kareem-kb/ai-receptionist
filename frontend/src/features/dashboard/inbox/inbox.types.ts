export interface HandoffSummary {
  id: string;
  conversationId: string;
  channel: string;
  status: 'queued' | 'claimed' | 'active';
  createdAt: string;
  lastActivityAt: string;
  customerName: string | null;
  assigneeName: string | null;
  lastMessageText: string | null;
  lastMessageAt: string | null;
}

export interface HandoffQueues {
  queue: HandoffSummary[];
  mine: HandoffSummary[];
}

export interface TranscriptMessage {
  id: string;
  direction: 'inbound' | 'outbound';
  purpose: string;
  status: string;
  contentText: string | null;
  createdAt: string;
}

export interface HandoffDetail {
  handoff: HandoffSummary;
  messages: TranscriptMessage[];
}
