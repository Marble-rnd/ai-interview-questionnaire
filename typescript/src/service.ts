import type { AnswersService, ServiceDeps } from './contracts.js';

/**
 * The Answers service. This is what you build.
 *
 * Inputs (see src/contracts.ts):
 *   - client auto-saves and submits, over a network that delays, reorders and retries
 *   - AI extraction callbacks, slow and sometimes repeated
 *   - attorney edits and "send back to the client"
 *   - drafting callbacks, 1-2 minutes after each request, sometimes repeated or out of order
 *
 * Rules of the harness:
 *   - Use deps.clock for time and timers (no Date.now / setTimeout).
 *   - Store state however you like (in memory is fine for this exercise).
 *   - Split this file into modules if it helps.
 */
export function createAnswersService(deps: ServiceDeps): AnswersService {
  void deps;

  const notImplemented = (method: string) => async (): Promise<never> => {
    throw new Error(`AnswersService.${method} is not implemented yet`);
  };

  return {
    handleAutoSave: notImplemented('handleAutoSave'),
    handleSubmit: notImplemented('handleSubmit'),
    handleExtractionCallback: notImplemented('handleExtractionCallback'),
    attorneyEdit: notImplemented('attorneyEdit'),
    sendBack: notImplemented('sendBack'),
    handleDraftCallback: notImplemented('handleDraftCallback'),
    getClientView: notImplemented('getClientView'),
    getAttorneyView: notImplemented('getAttorneyView'),
  };
}
