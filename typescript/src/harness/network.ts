import type { VirtualClock } from './clock.js';

/**
 * Fake mobile network between the client app and the Answers service.
 *
 * Every request gets a delivery plan: a list of delays (ms after sending).
 *   [40]        delivered once, after 40 ms (the default)
 *   [900]       delivered once, slowly; a later request can overtake it
 *   [40, 3000]  delivered twice: the app timed out and retried the same request
 *
 * Tests set plans with `plan()`. Requests without a plan use `[defaultLatencyMs]`.
 * Each delivery gets its own copy of the body, as it would on the wire.
 */
export class FakeNetwork {
  defaultLatencyMs = 40;
  readonly sent: Array<{ kind: string; body: unknown; plan: number[] }> = [];
  private plans: number[][] = [];

  constructor(private readonly clock: VirtualClock) {}

  /** Delivery plans for the next requests, in send order. */
  plan(...plans: number[][]): void {
    this.plans.push(...plans);
  }

  send<Req, Res>(kind: string, body: Req, handler: (request: Req) => Promise<Res>): Promise<Res[]> {
    const plan = this.plans.shift() ?? [this.defaultLatencyMs];
    this.sent.push({ kind, body: structuredClone(body), plan });
    const deliveries = plan.map(
      (delay, attempt) =>
        new Promise<Res>((resolve) => {
          const label = `network: ${kind} ${describe(body)}${attempt > 0 ? ` (retry ${attempt})` : ''}`;
          // If the handler throws, the clock reports the error to the test and this
          // delivery never resolves (the app never sees a response).
          this.clock.schedule(delay, label, async () => {
            resolve(await handler(structuredClone(body)));
          });
        }),
    );
    return Promise.all(deliveries);
  }
}

function describe(body: unknown): string {
  if (body && typeof body === 'object' && 'questionId' in body) {
    const { questionId, value } = body as { questionId: unknown; value: unknown };
    return `${String(questionId)}=${JSON.stringify(value)}`;
  }
  return '';
}
