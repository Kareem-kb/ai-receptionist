import { pool } from '@/platform/database/pool.js';
import type { Language } from './catalog-runtime.js';

const emergencyPattern =
  /\b(?:chest pain|cannot breathe|unconscious|severe bleeding|stroke)\b|ألم\s+صدر|لا\s+يستطيع\s+التنفس|فاقد\s+الوعي|نزيف\s+شديد/iu;
const urgentPattern =
  /\b(?:high fever|severe pain|persistent vomiting)\b|حرارة\s+مرتفعة|ألم\s+شديد|قيء\s+مستمر/iu;

export const getCareGuidance = async (input: {
  patientMessage: string;
  language: Language;
}) => {
  if (emergencyPattern.test(input.patientMessage)) {
    return {
      ok: true,
      urgency: 'emergency',
      guidance: input.language === 'ar'
        ? 'اتصل بخدمات الطوارئ الآن.'
        : 'Contact emergency services now.',
      rules: [],
    };
  }
  const result = await pool.query(
    `SELECT rule_id, service_id, rule_type, rule_text, rule_data
       FROM clinical.approved_service_rules_v
      WHERE rule_type IN ('warning', 'restriction', 'preparation', 'aftercare')
        AND (
          lower(COALESCE(rule_text, '')) LIKE '%' || lower($1) || '%'
          OR lower($1) LIKE '%' || lower(COALESCE(rule_text, '')) || '%'
        )
      ORDER BY rule_type, rule_id
      LIMIT 20`,
    [input.patientMessage.trim()],
  );
  return {
    ok: true,
    urgency: urgentPattern.test(input.patientMessage) ? 'urgent' : 'routine',
    rules: result.rows,
  };
};
