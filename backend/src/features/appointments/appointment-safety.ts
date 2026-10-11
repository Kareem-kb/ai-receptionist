import crypto from "crypto";

const actionSecret = (): string => {
  const secret = process.env.APPOINTMENT_ACTION_SECRET ?? process.env.CALENDAR_SIGNING_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') throw new Error('APPOINTMENT_ACTION_SECRET is required.');
  return 'development-only-appointment-action-secret';
};

interface SlotTokenPayload {
  doctorId: string;
  startTime: string;
  durationMinutes: number;
  serviceId?: string;
  expiresAt: number;
}

export interface AppointmentActionTokenPayload {
  actionType: 'book' | 'cancel' | 'reschedule';
  conversationId: string;
  customerId: string;
  proposedAiRunId: string;
  payload: Record<string, unknown>;
  expiresAt: number;
}

const signPayload = (encoded: string): string =>
  crypto.createHmac('sha256', actionSecret()).update(encoded).digest('base64url');

export const createSlotToken = (payload: Omit<SlotTokenPayload, 'expiresAt'>): string => {
  const complete: SlotTokenPayload = { ...payload, expiresAt: Date.now() + 15 * 60_000 };
  const encoded = Buffer.from(JSON.stringify(complete)).toString('base64url');
  return `${encoded}.${signPayload(encoded)}`;
};

export const verifySlotToken = (token: string): SlotTokenPayload => {
  const [encoded, signature] = token.split('.');
  if (!encoded || !signature) throw new Error('The selected slot token is invalid. Check availability again.');
  const expected = signPayload(encoded);
  const suppliedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (suppliedBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(suppliedBuffer, expectedBuffer)) {
    throw new Error('The selected slot token is invalid. Check availability again.');
  }
  const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SlotTokenPayload;
  if (!payload.doctorId || !payload.startTime || !payload.durationMinutes || payload.expiresAt <= Date.now()) {
    throw new Error('The selected slot has expired. Check availability again.');
  }
  return payload;
};

export const createAppointmentActionToken = (
  payload: Omit<AppointmentActionTokenPayload, 'expiresAt'>
): string => {
  const complete: AppointmentActionTokenPayload = {
    ...payload,
    expiresAt: Date.now() + 15 * 60_000,
  };
  const encoded = Buffer.from(JSON.stringify(complete)).toString('base64url');
  return `${encoded}.${signPayload(encoded)}`;
};

export const verifyAppointmentActionToken = (
  token: string
): AppointmentActionTokenPayload => {
  const [encoded, signature] = token.split('.');
  if (!encoded || !signature) {
    throw new Error('The appointment proposal is invalid. Create a new proposal.');
  }
  const expected = signPayload(encoded);
  const suppliedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (
    suppliedBuffer.length !== expectedBuffer.length
    || !crypto.timingSafeEqual(suppliedBuffer, expectedBuffer)
  ) {
    throw new Error('The appointment proposal is invalid. Create a new proposal.');
  }
  const payload = JSON.parse(
    Buffer.from(encoded, 'base64url').toString('utf8')
  ) as AppointmentActionTokenPayload;
  if (
    !payload.actionType
    || !payload.conversationId
    || !payload.customerId
    || !payload.proposedAiRunId
    || !payload.payload
    || payload.expiresAt <= Date.now()
  ) {
    throw new Error('The appointment proposal has expired. Create a new proposal.');
  }
  return payload;
};

export const isExplicitConfirmation = (value: string): boolean => {
  const normalized = value.trim().toLocaleLowerCase().replace(/[.!?،,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalized || /\b(?:no|not|don't|do not|cancel|stop)\b|(?:^|\s)(?:لا|مو|مش|الغ)(?:$|\s)/u.test(normalized)) return false;
  return /^(?:yes|confirm|confirmed|go ahead|proceed|book it|نعم|ايوه|أيوه|اكد|أكد|تأكيد|موافق|تمام ثبت|ثبت الموعد)$/u.test(normalized);
};
