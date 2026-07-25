import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const script = await readFile(new URL('../../../../scripts/chat.ts', import.meta.url), 'utf8');

describe('interactive chat startup contract', () => {
  it('uses collision-resistant persisted thread identifiers', () => {
    expect(script).toContain("import { randomUUID } from 'node:crypto'");
    expect(script).toContain('`cli-user-${randomUUID()}`');
    expect(script).not.toContain('Math.random() * 10000');
  });

  it('validates catalog readiness and disables local tracing unless explicitly enabled', () => {
    expect(script).toContain('assertReceptionistV2CatalogReady()');
    expect(script).toContain("process.env.CLI_LANGSMITH_TRACING !== 'true'");
    expect(script).toContain("process.env.LANGSMITH_TRACING = 'false'");
  });

  it('uses the same care-preflight receptionist pipeline as messaging channels', () => {
    expect(script).toContain("@/features/receptionist/receptionist.service.js");
    expect(script).toContain('streamReceptionistTurn({');
    expect(script).toContain('text: input');
    expect(script).toContain('threadId');
    expect(script).not.toContain('agent.invoke(');
  });
});
