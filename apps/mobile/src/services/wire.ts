import { toWireResponse, type EventEnvelope, type EventResponse } from '@smriti/lesson-core';

/**
 * Shapes the API accepts that lesson-core and the onboarding answers do not produce directly.
 * Each one is reported under "Contract changes": once lesson-core emits the contract's form,
 * these become no-ops.
 */

/**
 * Envelope payloads as the API takes them: `answer_submitted.response` flattened by lesson-core's
 * `toWireResponse` (the option ids, number or text key of sync.md).
 */
export function toWireEnvelope(env: EventEnvelope): EventEnvelope {
  if (env.type !== 'answer_submitted') return env;
  const p = env.payload as { response: EventResponse };
  return { ...env, payload: { ...p, response: toWireResponse(p.response) } } as EventEnvelope;
}

/** ONB-02 goals for `onboarding_answer` step `goal`: exam profile ids, or "curious" (School sends `class`). */
export function goalAnswer(goals: string[]): string[] | 'curious' | null {
  const exams = goals.filter((g) => g !== 'school' && g !== 'curious');
  if (exams.length) return exams;
  return goals.includes('curious') ? 'curious' : null;
}
