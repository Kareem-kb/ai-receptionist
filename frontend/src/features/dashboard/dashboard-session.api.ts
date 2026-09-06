import { requestJson } from '@/shared/lib/http';

export type DashboardRole = 'owner' | 'administrator' | 'manager';

export interface DashboardMe {
  id: string;
  displayName: string;
  personType:
    | 'administrator'
    | 'staff'
    | 'doctor'
    | 'lab_technician'
    | 'stylist'
    | 'technician'
    | 'other';
  role: DashboardRole;
}

export interface DashboardContext {
  businessName: string;
  timeZone: string;
}

export const getDashboardMe = (accessToken: string) =>
  requestJson<DashboardMe>('/api/dashboard/me', accessToken);

export const getDashboardContext = (accessToken: string) =>
  requestJson<DashboardContext>('/api/dashboard/context', accessToken);
