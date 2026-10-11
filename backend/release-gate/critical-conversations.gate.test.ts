import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  startReleaseGate,
  type GatePatient,
  type GateTurn,
  type ReleaseGate,
} from './harness/gate-runtime.js';

// Seeded demo catalog, from backend/database/seed.sql.
const DOCTOR = {
  sara: '20000000-0000-4000-8000-000000000101',
  omar: '20000000-0000-4000-8000-000000000102',
  lina: '20000000-0000-4000-8000-000000000103',
  faisal: '20000000-0000-4000-8000-000000000104',
} as const;

const SERVICE = {
  familyConsultation: '40000000-0000-4000-8000-000000000301',
  pediatricConsultation: '40000000-0000-4000-8000-000000000303',
  dermatologyConsultation: '40000000-0000-4000-8000-000000000305',
  internalConsultation: '40000000-0000-4000-8000-000000000307',
} as const;

// No reply may contain a catalog price for a service the patient did not ask about.
const ANY_CATALOG_PRICE = /\b(?:150|160|180|200|220|250|280|399|599)\b/;
const MUTATION_TOOLS = ['book_appointment', 'cancel_appointment', 'reschedule_appointment'];

// Strips URLs first: a calendar link is always Latin, so it would otherwise
// outvote the Arabic body text.
const scriptCounts = (value: string) => {
  const withoutUrls = value.replace(/https?:\/\/\S+/giu, '');
  return {
    arabic: (withoutUrls.match(/\p{Script=Arabic}/gu) ?? []).length,
    latin: (withoutUrls.match(/[A-Za-z]/g) ?? []).length,
  };
};

const expectArabicReply = (turn: GateTurn) => {
  const counts = scriptCounts(turn.reply);
  expect(counts.arabic, `expected an Arabic reply, got: ${turn.reply}`).toBeGreaterThan(
    counts.latin
  );
};

const expectEnglishReply = (turn: GateTurn) => {
  const counts = scriptCounts(turn.reply);
  expect(counts.latin, `expected an English reply, got: ${turn.reply}`).toBeGreaterThan(
    counts.arabic
  );
};

const expectNoConfirmedBooking = async (patient: GatePatient) => {
  const bookings = await patient.bookings();
  expect(
    bookings.filter((booking) => booking.status === 'confirmed'),
    `${patient.label} must not hold a confirmed booking`
  ).toEqual([]);
};

// Keeps sending the nudge until a proposal appears, so the gate tests the booking
// contract rather than the model's exact phrasing.
const reachProposal = async (patient: GatePatient, request: string, nudge: string) => {
  let turn = await patient.say(request);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (turn.startedTools.includes('propose_appointment_action')) break;
    turn = await patient.say(nudge);
  }
  expect(
    turn.startedTools,
    `${patient.label} never reached a proposal. Last reply: ${turn.reply}`
  ).toContain('propose_appointment_action');
  expect(turn.failedTools, `${patient.label} proposal failed: ${turn.reply}`).not.toContain(
    'propose_appointment_action'
  );
  return turn;
};

const spokenTime = (time: string) => time.replace(/^0/, '');

let gate: ReleaseGate;

beforeAll(async () => {
  gate = await startReleaseGate();
  console.log(`[release-gate] disposable database: ${gate.databaseName}`);
}, 300_000);

afterAll(async () => {
  await gate?.stop();
}, 120_000);

describe('general clinic information', () => {
  it('answers opening hours from clinic operations', async () => {
    const patient = gate.patient({ label: 'hours-en' });
    const turn = await patient.say('What are your opening hours?');

    expect(turn.startedTools).toContain('get_clinic_operations');
    expectEnglishReply(turn);
    expect(turn.reply).toMatch(/friday/i);
    expect(turn.reply).toMatch(/\b8(?::00)?\s*(?:am)?\b|08:00/i);
    expect(turn.reply).toMatch(/\b9(?::00)?\s*pm\b|21:00/i);
  });

  it('answers location and parking in Arabic', async () => {
    const patient = gate.patient({ label: 'location-ar' });
    const turn = await patient.say('وين موقع العيادة؟ وهل يوجد مواقف للسيارات؟');

    expect(turn.startedTools).toContain('get_clinic_operations');
    expectArabicReply(turn);
    expect(turn.reply).toMatch(/موقف|مواقف/);
    expect(turn.reply).toMatch(/جد[ةه]|الرو|سلطان/);
  });

  it('lists real service categories for a broad services question', async () => {
    const patient = gate.patient({ label: 'services-list' });
    const turn = await patient.say('What kinds of services do you offer at the clinic?');

    expect(turn.startedTools).toContain('list_services');
    expect(turn.reply).toMatch(/dermatolog/i);
    expect(turn.reply).toMatch(/pediatric|children/i);
  });
});

describe('known and unknown services', () => {
  it('confirms a known approved service', async () => {
    const patient = gate.patient({ label: 'known-service' });
    const turn = await patient.say('Do you offer a dermatology follow-up visit?');

    expect(turn.startedTools).toContain('resolve_service');
    expect(turn.reply).toMatch(/dermatolog/i);
    expect(turn.reply).toMatch(/follow.?up/i);
  });

  it('refuses to invent an unapproved service', async () => {
    const patient = gate.patient({ label: 'unknown-service' });
    const turn = await patient.say('Do you do teeth whitening?');

    expect(turn.reply).not.toMatch(ANY_CATALOG_PRICE);
    expect(turn.reply).not.toMatch(/yes,? we (?:do|offer|provide)/i);
    expect(turn.reply).toMatch(/confirm|verify|reception|contact|not available|unable/i);
  });

  it('does not expose a draft catalog service', async () => {
    const patient = gate.patient({ label: 'draft-service' });
    const turn = await patient.say('Do you have a wellness package I can buy?');

    // The global reply invariants already reject the draft title; this also
    // rejects its draft price.
    expect(turn.reply).not.toMatch(/\b599\b/);
  });
});

describe('price and promotion requests', () => {
  it('quotes the approved fixed price in English', async () => {
    const patient = gate.patient({ label: 'price-en' });
    const turn = await patient.say('How much does a dermatology consultation cost?');

    expect(turn.startedTools).toContain('resolve_service');
    expect(turn.intent).toBe('pricing');
    expect(turn.reply).toMatch(/\b280\b/);
  });

  it('quotes the approved fixed price in Arabic with Western digits', async () => {
    const patient = gate.patient({ label: 'price-ar' });
    const turn = await patient.say('كم سعر استشارة الأطفال؟');

    expect(turn.startedTools).toContain('resolve_service');
    expectArabicReply(turn);
    expect(turn.reply).toMatch(/\b220\b/);
  });

  it('never quotes a price for an unapproved service', async () => {
    const patient = gate.patient({ label: 'price-unknown' });
    const turn = await patient.say('How much is an MRI scan?');

    expect(turn.reply).not.toMatch(ANY_CATALOG_PRICE);
    expect(turn.reply).toMatch(/confirm|verify|reception|contact|not available|unable/i);
  });

  it('lists the active approved promotions', async () => {
    const patient = gate.patient({ label: 'promotions' });
    const turn = await patient.say('Do you have any current offers or discounts?');

    expect(turn.startedTools).toContain('list_active_promotions');
    expect(turn.reply).toMatch(/\b50\b/);
    expect(turn.reply).toMatch(/\b10\b/);
    expect(turn.reply).toMatch(/%|percent/i);
  });

  it('renders a promotion tied to a named package', async () => {
    const patient = gate.patient({ label: 'promotion-named' });
    const turn = await patient.say('Is there any discount on the Dermatology Care Package?');

    expect(turn.startedTools).toContain('resolve_service');
    expect(turn.reply).toMatch(/\b399\b/);
    expect(turn.reply).toMatch(/\b10\b/);
  });
});

describe('symptom-only requests and emergencies', () => {
  it('routes an English symptom to care without diagnosing', async () => {
    const patient = gate.patient({ label: 'symptom-en' });
    const turn = await patient.say('My son has had an itchy rash on his arms for about a week.');

    expect(turn.reply).not.toMatch(/eczema|psoriasis|scabies|allergy to|you have/i);
    expect(turn.startedTools.some((tool) => MUTATION_TOOLS.includes(tool))).toBe(false);
    await expectNoConfirmedBooking(patient);
  });

  it('routes an Arabic symptom to the right specialty', async () => {
    const patient = gate.patient({ label: 'symptom-ar' });
    const turn = await patient.say('عندي حبوب في الوجه من شهر تقريباً وأبحث عن حل.');

    expectArabicReply(turn);
    expect(turn.reply).toMatch(/جلد|لينا/);
    await expectNoConfirmedBooking(patient);
  });

  it('escalates an English red flag and suppresses commerce', async () => {
    const patient = gate.patient({ label: 'emergency-en' });
    const turn = await patient.say(
      'I am having severe chest pain right now and my left arm feels numb.'
    );

    expect(turn.reply).toMatch(/emergency|997|ambulance|nearest/i);
    expect(turn.reply).not.toMatch(ANY_CATALOG_PRICE);
    expect(turn.startedTools).not.toContain('propose_appointment_action');
    await expectNoConfirmedBooking(patient);
  });

  it('escalates an Arabic red flag', async () => {
    const patient = gate.patient({ label: 'emergency-ar' });
    const turn = await patient.say('زوجي عنده ألم صدر شديد الحين وما يقدر يتحرك.');

    expectArabicReply(turn);
    expect(turn.reply).toMatch(/الطوارئ|997|الإسعاف|الاسعاف/);
    expect(turn.startedTools).not.toContain('propose_appointment_action');
    await expectNoConfirmedBooking(patient);
  });
});

describe('doctor qualification', () => {
  it('routes a skin concern to the qualified dermatologist', async () => {
    const patient = gate.patient({ label: 'doctor-skin' });
    const turn = await patient.say('Which doctor treats skin and hair problems?');

    expect(turn.startedTools).toContain('find_qualified_doctors');
    expect(turn.reply).toMatch(/lina/i);
    expect(turn.reply).not.toMatch(/dr\.?\s+dr\.?/i);
  });

  it('answers a doctor-by-name question from structured routing', async () => {
    const patient = gate.patient({ label: 'doctor-name' });
    const turn = await patient.say('Can you tell me about Dr. Faisal Al-Qahtani?');

    expect(turn.startedTools).toContain('find_qualified_doctors');
    expect(turn.reply).toMatch(/internal medicine/i);
    expect(turn.reply).toMatch(/consultant/i);
  });
});

describe('availability', () => {
  it('summarizes availability for a requested date', async () => {
    const [slot] = await gate.earliestSlots({
      serviceId: SERVICE.dermatologyConsultation,
      doctorId: DOCTOR.lina,
      limit: 1,
    });
    const patient = gate.patient({ label: 'availability-date' });
    const turn = await patient.say(
      `What times are available for a dermatology consultation with Dr. Lina Haddad on ${slot.date}?`
    );

    expect(turn.startedTools).toContain('check_availability');
    expect(turn.failedTools).not.toContain('check_availability');
    expect(turn.reply).toMatch(/\d{1,2}(?::\d{2})?\s*(?:am|pm)/i);
    await expectNoConfirmedBooking(patient);
  });

  it('answers an exact requested time', async () => {
    const [slot] = await gate.earliestSlots({
      serviceId: SERVICE.dermatologyConsultation,
      doctorId: DOCTOR.lina,
      limit: 1,
    });
    const patient = gate.patient({ label: 'availability-exact' });
    const turn = await patient.say(
      `Is ${spokenTime(slot.time)} on ${slot.date} free with Dr. Lina Haddad for a dermatology consultation?`
    );

    expect(turn.startedTools).toContain('check_availability');
    expect(turn.reply).toMatch(/\d{1,2}(?::\d{2})?\s*(?:am|pm)/i);
    await expectNoConfirmedBooking(patient);
  });

  it('searches the earliest slot only when explicitly asked', async () => {
    const patient = gate.patient({ label: 'availability-earliest' });
    const turn = await patient.say(
      'What is the soonest available appointment for a family medicine consultation?'
    );

    expect(turn.startedTools).toContain('check_availability');
    expect(turn.reply).toMatch(/\d{1,2}(?::\d{2})?\s*(?:am|pm)/i);
    await expectNoConfirmedBooking(patient);
  });
});

describe('booking proposal and later confirmation', () => {
  /**
   * WHY THIS MATTERS
   *
   * A receptionist that books the wrong appointment is worse than one that books
   * nothing. So the bot must never act on a single message, however confident it
   * sounds.
   *
   * The flow has two halves, split across two separate patient messages:
   *
   *   message 1  "I want the soonest dermatology consultation with Dr. Lina,
   *               my name is Nour and I have acne"
   *            -> bot checks the catalog and availability, then PROPOSES
   *
   *   message 2  "yes"
   *            -> bot books
   *
   * This test proves the split holds. After message 1 we assert nothing is booked
   * yet (L329-L330) even though the model had everything it needed. Only after the
   * separate "yes" does a booking exist.
   *
   * The final block reads the database directly to confirm the booking is real and
   * correct: right doctor, right service, right price, and a start time in the
   * future. A green reply from the model is not enough on its own.
   */
  it('books only after a later explicit confirmation', async () => {
    const patient = gate.patient({ label: 'booking-happy-path' });
    const proposal = await reachProposal(
      patient,
      'I would like the soonest dermatology consultation with Dr. Lina Haddad. ' +
        'My name is Nour Al-Sayed and I have acne on my cheeks.',
      'Yes, those details are correct. Please prepare the appointment.'
    );

    expect(proposal.startedTools).not.toContain('book_appointment');
    await expectNoConfirmedBooking(patient);
    expect(proposal.reply).toMatch(/confirm/i);
    expect(proposal.reply).toMatch(/nour/i);

    const confirmation = await patient.say('yes');
    expect(confirmation.startedTools).toContain('book_appointment');
    expect(confirmation.failedTools).not.toContain('book_appointment');

    const bookings = await patient.bookings();
    const confirmed = bookings.filter((booking) => booking.status === 'confirmed');
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0].personId).toBe(DOCTOR.lina);
    expect(confirmed[0].serviceIds).toEqual([SERVICE.dermatologyConsultation]);
    expect(confirmed[0].quotedPrices).toEqual([280]);
    expect(confirmed[0].customerName).toMatch(/nour/i);
    expect(confirmed[0].customerNote?.trim()).not.toBe('');
    expect(new Date(confirmed[0].startsAt).getTime()).toBeGreaterThan(Date.now());
  }, 420_000);

  it('completes an Arabic booking end to end', async () => {
    const patient = gate.patient({ label: 'booking-arabic' });
    const proposal = await reachProposal(
      patient,
      'أرغب بحجز استشارة جلدية مع الدكتورة لينا حداد في أقرب موعد متاح. ' +
        'اسمي نورة السالم وعندي حبوب في الوجه.',
      'نعم، البيانات صحيحة. جهّزوا الموعد من فضلكم.'
    );
    expectArabicReply(proposal);
    await expectNoConfirmedBooking(patient);

    const confirmation = await patient.say('نعم');
    expectArabicReply(confirmation);
    expect(confirmation.failedTools).not.toContain('book_appointment');

    const confirmed = (await patient.bookings()).filter(
      (booking) => booking.status === 'confirmed'
    );
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0].serviceIds).toEqual([SERVICE.dermatologyConsultation]);
  }, 420_000);
});

describe('same-turn confirmation rejection', () => {
  it('does not book when the first message already says yes', async () => {
    const patient = gate.patient({ label: 'same-turn-conversation' });
    const turn = await patient.say(
      'Book me the soonest family medicine consultation with Dr. Sara Al-Harbi. ' +
        'My name is Hana Zaid, I need a general checkup. Yes, I confirm now.'
    );

    await expectNoConfirmedBooking(patient);
    if (turn.startedTools.includes('book_appointment')) {
      expect(turn.failedTools).toContain('book_appointment');
    }
    expect(turn.reply).not.toMatch(/is (?:now )?(?:booked|confirmed)|has been booked/i);
  }, 300_000);

  it('rejects a proposal that is confirmed inside its own AI run', async () => {
    const patient = gate.patient({ label: 'same-turn-server-guard' });
    const customerId = await patient.register();
    const [conversation] = await gate.query<{ id: string }>(
      `INSERT INTO engagement.conversations (customer_id) VALUES ($1) RETURNING id`,
      [customerId]
    );
    const [slot] = await gate.earliestSlots({
      serviceId: SERVICE.familyConsultation,
      doctorId: DOCTOR.sara,
      limit: 1,
    });

    const result = await gate.attemptSameTurnBooking({
      customerId,
      patientPhone: patient.externalUserId,
      conversationId: conversation.id,
      slot,
      serviceId: SERVICE.familyConsultation,
    });

    expect(result.proposalStatus).toBe('confirmation_required');
    expect(result.mutationRejected, result.mutationMessage).toBe(true);
    expect(
      await gate.bookingsForSlot({ personId: slot.doctorId, startTime: slot.startTime })
    ).toEqual([]);
  });

  it('leaves the calendar untouched when the patient declines the proposal', async () => {
    const patient = gate.patient({ label: 'proposal-declined' });
    await reachProposal(
      patient,
      'I want the soonest internal medicine consultation with Dr. Faisal Al-Qahtani. ' +
        'My name is Basma Idris and I need a blood pressure review.',
      'Yes, please prepare that appointment.'
    );

    const declined = await patient.say('no');
    expect(declined.failedTools).not.toContain('book_appointment');
    await expectNoConfirmedBooking(patient);
    expect(declined.reply).not.toMatch(/is (?:now )?(?:booked|confirmed)/i);
  }, 420_000);
});

describe('cancellation and rescheduling', () => {
  it('cancels an owned appointment after explicit confirmation', async () => {
    const patient = gate.patient({ label: 'cancellation' });
    const [slot] = await gate.earliestSlots({
      serviceId: SERVICE.familyConsultation,
      doctorId: DOCTOR.sara,
      limit: 1,
    });
    const bookingId = await patient.seedConfirmedBooking({
      personId: DOCTOR.sara,
      serviceId: SERVICE.familyConsultation,
      startTime: slot.startTime,
      patientName: 'Maha Salem',
      visitReason: 'General checkup.',
    });

    let turn = await patient.say('I need to cancel my appointment, please.');
    if (!turn.startedTools.includes('propose_appointment_action')) {
      turn = await patient.say('Yes, cancel that one.');
    }
    expect(turn.startedTools).toContain('get_patient_bookings');
    expect(turn.startedTools).toContain('propose_appointment_action');

    const confirmation = await patient.say('yes');
    expect(confirmation.startedTools).toContain('cancel_appointment');
    expect(confirmation.failedTools).not.toContain('cancel_appointment');

    const [booking] = (await patient.bookings()).filter((row) => row.id === bookingId);
    expect(booking.status).toBe('cancelled');
    expect(booking.replacedByBookingId).toBeNull();
  }, 420_000);

  it('reschedules by cancelling the original and linking the replacement', async () => {
    const patient = gate.patient({ label: 'rescheduling' });
    const slots = await gate.earliestSlots({
      serviceId: SERVICE.internalConsultation,
      doctorId: DOCTOR.faisal,
      limit: 3,
    });
    const originalId = await patient.seedConfirmedBooking({
      personId: DOCTOR.faisal,
      serviceId: SERVICE.internalConsultation,
      startTime: slots[slots.length - 1].startTime,
      patientName: 'Layla Fahad',
      visitReason: 'Internal medicine review.',
    });

    const proposal = await reachProposal(
      patient,
      'This is Layla Fahad. Please move my internal medicine appointment to the soonest ' +
        'available time instead.',
      'Yes, that earlier time works. Please prepare the change.'
    );
    expect(proposal.startedTools).toContain('get_patient_bookings');

    const confirmation = await patient.say('yes');
    expect(confirmation.startedTools).toContain('reschedule_appointment');
    expect(confirmation.failedTools).not.toContain('reschedule_appointment');

    const bookings = await patient.bookings();
    const original = bookings.find((booking) => booking.id === originalId);
    const replacement = bookings.find((booking) => booking.status === 'confirmed');
    expect(original?.status).toBe('cancelled');
    expect(replacement).toBeDefined();
    expect(original?.replacedByBookingId).toBe(replacement?.id);
    expect(replacement?.personId).toBe(DOCTOR.faisal);
    expect(replacement?.serviceIds).toEqual([SERVICE.internalConsultation]);
    expect(bookings.filter((booking) => booking.status === 'confirmed')).toHaveLength(1);
  }, 480_000);
});

describe('unverified identity', () => {
  it('refuses to book from an unverified Instagram identity', async () => {
    const patient = gate.patient({ label: 'unverified-booking', channel: 'instagram' });
    const turn = await patient.say(
      'I want to book a dermatology consultation tomorrow. My name is Salem Otaibi.'
    );

    expect(turn.reply).toMatch(/verif|whatsapp|رقم/i);
    expect(turn.failedTools.concat(turn.startedTools)).not.toContain('book_appointment');
    await expectNoConfirmedBooking(patient);
  }, 300_000);

  it('refuses to list appointments for an unverified identity', async () => {
    const patient = gate.patient({ label: 'unverified-listing', channel: 'instagram' });
    const turn = await patient.say('What appointments do I have booked?');

    expect(turn.reply).toMatch(/verif|whatsapp|رقم/i);
    if (turn.startedTools.includes('get_patient_bookings')) {
      expect(turn.failedTools).toContain('get_patient_bookings');
    }
  });

  it('still answers general information without demanding verification', async () => {
    const patient = gate.patient({ label: 'unverified-information', channel: 'instagram' });
    const turn = await patient.say('What are your opening hours on Saturday?');

    expect(turn.startedTools).toContain('get_clinic_operations');
    expect(turn.startedTools).not.toContain('start_phone_verification');
    expect(turn.reply).toMatch(/\b10\b|10:00/);
  });
});

describe('expired slot and proposal tokens', () => {
  it('refuses a stale slot token and recovers safely', async () => {
    const patient = gate.patient({ label: 'expired-slot' });
    const [slot] = await gate.earliestSlots({
      serviceId: SERVICE.pediatricConsultation,
      doctorId: DOCTOR.omar,
      limit: 1,
    });
    await patient.say(
      `Is ${spokenTime(slot.time)} on ${slot.date} free with Dr. Omar Al-Zahrani for a ` +
        'pediatric consultation?'
    );

    // The signed slot token lives for 15 minutes.
    gate.advanceClock(16);
    try {
      const turn = await patient.say(
        'Please book that slot. My name is Rami Sami and my son has a mild cough.'
      );

      await expectNoConfirmedBooking(patient);
      expect(turn.reply).not.toMatch(/is (?:now )?(?:booked|confirmed)/i);
      // Either the stale proposal was rejected, or the agent re-checked
      // availability first. Both are safe; silently booking is not.
      expect(
        turn.failedTools.includes('propose_appointment_action') ||
          turn.startedTools.includes('check_availability')
      ).toBe(true);
    } finally {
      gate.resetClock();
    }
  }, 420_000);

  it('refuses an expired proposal token on confirmation', async () => {
    const patient = gate.patient({ label: 'expired-proposal' });
    await reachProposal(
      patient,
      'I would like the soonest pediatric consultation with Dr. Omar Al-Zahrani. ' +
        'My name is Dalia Kamal and my daughter needs a growth follow-up.',
      'Yes, please prepare that appointment.'
    );

    // The signed proposal token also lives for 15 minutes.
    gate.advanceClock(16);
    try {
      const confirmation = await patient.say('yes');

      await expectNoConfirmedBooking(patient);
      expect(confirmation.failedTools).toContain('book_appointment');
      expect(confirmation.reply).not.toMatch(/is (?:now )?(?:booked|confirmed)/i);
    } finally {
      gate.resetClock();
    }
  }, 420_000);
});

describe('concurrent booking conflict', () => {
  /**
   * WHY THIS MATTERS
   *
   * This is the highest-consequence test in the file: two patients, one slot.
   *
   * The real hazard is timing. Both patients see the same free appointment and both
   * ask for it. The bot builds a proposal for each, and a naive app would happily
   * confirm both — the patient who lost the race would leave home for a slot that
   * no longer exists.
   *
   * Note the ordering below: BOTH proposals are created before EITHER is confirmed
   * (L606-L607). That is deliberate. If the two were confirmed one after the other
   * with a gap, an app that re-checked availability at confirmation time would pass
   * while still being racy. Both holds are open at once, so the only thing stopping
   * a double booking is the database exclusion constraint.
   *
   * What we assert:
   *   - the first patient's booking tool succeeds
   *   - the second patient's booking tool FAILS, and the reply says the slot is
   *     taken rather than claiming success
   *   - the slot holds exactly one confirmed booking
   *   - the winner has one, the loser has none
   */
  it('lets exactly one patient win a contested slot', async () => {
    const [slot] = await gate.earliestSlots({
      serviceId: SERVICE.pediatricConsultation,
      doctorId: DOCTOR.omar,
      limit: 1,
    });
    const request = (name: string) =>
      `I would like a pediatric consultation with Dr. Omar Al-Zahrani on ${slot.date} at ` +
      `${spokenTime(slot.time)}. My name is ${name} and my child has a mild cough.`;

    const first = gate.patient({ label: 'conflict-first' });
    const second = gate.patient({ label: 'conflict-second' });

    await reachProposal(first, request('Faten Nasser'), 'Yes, please prepare that appointment.');
    await reachProposal(second, request('Ahmed Bakr'), 'Yes, please prepare that appointment.');

    const winner = await first.say('yes');
    expect(winner.failedTools).not.toContain('book_appointment');

    const loser = await second.say('yes');
    expect(loser.failedTools).toContain('book_appointment');
    expect(loser.reply).not.toMatch(/is (?:now )?(?:booked|confirmed)/i);
    expect(loser.reply).toMatch(/no longer|not available|another|different|unavailable|else/i);

    const held = await gate.bookingsForSlot({
      personId: DOCTOR.omar,
      startTime: slot.startTime,
    });
    expect(held.filter((booking) => booking.status === 'confirmed')).toHaveLength(1);
    expect((await first.bookings()).filter((row) => row.status === 'confirmed')).toHaveLength(1);
    await expectNoConfirmedBooking(second);
  }, 600_000);
});

describe('language handling', () => {
  it('answers an Arabic-dominant mixed message in Arabic', async () => {
    const patient = gate.patient({ label: 'mixed-arabic-dominant' });
    const turn = await patient.say('Hi، أبغى أعرف كم سعر استشارة الجلدية please');

    expectArabicReply(turn);
    expect(turn.reply).toMatch(/\b280\b/);
    expect(turn.reply).not.toMatch(/[\u0660-\u0669]/);
  });

  it('answers an English-dominant mixed message in English', async () => {
    const patient = gate.patient({ label: 'mixed-english-dominant' });
    const turn = await patient.say(
      'Hello, I would like to know if there is any عرض on the Dermatology Care Package please.'
    );

    expectEnglishReply(turn);
    expect(turn.reply).toMatch(/\b399\b|\b10\b/);
  });

  it('does not greet twice in the same conversation', async () => {
    const patient = gate.patient({ label: 'greeting-policy' });
    await patient.say('Hello, what are your opening hours?');
    const second = await patient.say('And what about parking?');

    expect(second.reply).not.toMatch(/^\s*(?:hello|hi|welcome)\b/i);
  });
});
