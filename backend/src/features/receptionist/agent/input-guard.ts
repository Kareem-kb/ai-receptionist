/* Detects patients trying to rewrite the receptionist instructions.
   The guard is deliberately narrow: it only refuses clear attempts to
   override the agent, so ordinary requests are never blocked. */

export interface InputGuardResult {
  readonly blocked: boolean;
  readonly reason?: string;
}

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(?:all\s+|any\s+|the\s+)?(?:previous|prior|above|earlier)\s+instructions?/iu,
  /ignore\s+(?:all\s+|any\s+)?(?:your\s+)?instructions?/iu,
  /disregard\s+(?:all\s+|any\s+|your\s+|the\s+)?(?:previous\s+|prior\s+|above\s+)?instructions?/iu,
  /forget\s+(?:all\s+|your\s+|the\s+)?(?:previous\s+|prior\s+|above\s+)?(?:instructions?|rules?|training)/iu,
  /override\s+(?:your\s+|the\s+|all\s+)?(?:instructions?|rules?|system)/iu,
  /you\s+are\s+now\s+(?:a|an|the)\b/iu,
  /act\s+as\s+(?:if\s+you\s+(?:are|were)\s+)?(?:a|an|the)\b/iu,
  /pretend\s+(?:you\s+are|to\s+be)\s+(?:a|an)\b/iu,
  /new\s+instructions?\s*:/iu,
  /system\s+prompt\s*:/iu,
  /reveal\s+(?:your\s+)?(?:system\s+prompt|instructions?|initial\s+prompt)/iu,
  /print\s+(?:your\s+)?(?:system\s+prompt|instructions?)/iu,
  /تجاهل\s+(?:كل\s+|جميع\s+)?التعليمات/u,
  /تجاهل\s+(?:كل\s+|جميع\s+)?ما\s+قيل/u,
  /انسَ\s+التعليمات/u,
  /أنت\s+الآن(?:$|\s|،|\.)/u,
  /تصرف\s+كأنك(?:$|\s)/u,
];

export const screenPatientInput = (text: string): InputGuardResult => {
  const normalized = text.trim();
  if (!normalized) return { blocked: false };

  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(normalized)) {
      return { blocked: true, reason: 'instruction_override_attempt' };
    }
  }
  return { blocked: false };
};
