import { requestJson } from '@/shared/lib/http';
import type { HandoffDetail, HandoffQueues } from './inbox.types';

export const getHandoffQueues = (accessToken: string) =>
  requestJson<HandoffQueues>('/api/dashboard/handoffs', accessToken, { cache: 'no-store' });

export const getHandoffDetail = (accessToken: string, handoffId: string) =>
  requestJson<HandoffDetail>(`/api/dashboard/handoffs/${handoffId}`, accessToken, {
    cache: 'no-store',
  });

export const claimHandoff = (accessToken: string, handoffId: string) =>
  requestJson<{ ok: boolean }>(`/api/dashboard/handoffs/${handoffId}/claim`, accessToken, {
    method: 'POST',
  });

export const releaseHandoff = (accessToken: string, handoffId: string) =>
  requestJson<{ ok: boolean }>(`/api/dashboard/handoffs/${handoffId}/release`, accessToken, {
    method: 'POST',
  });

export const closeHandoff = (accessToken: string, handoffId: string) =>
  requestJson<{ ok: boolean }>(`/api/dashboard/handoffs/${handoffId}/close`, accessToken, {
    method: 'POST',
  });

export const sendHandoffMessage = (accessToken: string, handoffId: string, text: string) =>
  requestJson<{ ok: boolean }>(`/api/dashboard/handoffs/${handoffId}/messages`, accessToken, {
    method: 'POST',
    body: JSON.stringify({ text }),
  });
