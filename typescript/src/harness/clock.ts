import type { Clock, TimerHandle } from '../contracts.js';

/**
 * A virtual clock with an event queue. Nothing happens until a test calls
 * `advance(ms)` or `settle()`. Events run in time order (ties: in the order
 * they were scheduled), so every test run is the same.
 *
 * Harness code only. The service sees it through the `Clock` interface.
 */

type ScheduledEvent = {
  id: number;
  at: number;
  label: string;
  fn: () => void | Promise<void>;
};

export const STORY_START = Date.parse('2026-09-06T21:00:00.000Z');

export class VirtualClock implements Clock {
  private current: number;
  private nextId = 1;
  private queue: ScheduledEvent[] = [];
  private inFlight: Promise<unknown>[] = [];
  private errors: unknown[] = [];
  private afterEventHooks: Array<(label: string) => Promise<void>> = [];
  readonly log: string[] = [];

  constructor(start: number = STORY_START) {
    this.current = start;
  }

  now(): number {
    return this.current;
  }

  nowIso(): string {
    return new Date(this.current).toISOString();
  }

  /** Seconds since the story started, for readable logs. */
  stamp(): string {
    return `t+${((this.current - STORY_START) / 1000).toFixed(1)}s`;
  }

  setTimeout(fn: () => void | Promise<void>, ms: number): TimerHandle {
    return this.schedule(Math.max(0, ms), 'service timer', fn);
  }

  clearTimeout(handle: TimerHandle): void {
    this.queue = this.queue.filter((e) => e.id !== handle.id);
  }

  /** Harness: run `fn` after `ms` of virtual time. */
  schedule(ms: number, label: string, fn: () => void | Promise<void>): TimerHandle {
    const event: ScheduledEvent = { id: this.nextId++, at: this.current + ms, label, fn };
    this.queue.push(event);
    this.queue.sort((a, b) => a.at - b.at || a.id - b.id);
    return { id: event.id };
  }

  /** Harness: called after every event, e.g. to check invariants. */
  afterEachEvent(hook: (label: string) => Promise<void>): void {
    this.afterEventHooks.push(hook);
  }

  /** Run every event due in the next `ms` of virtual time, then move the clock to that point. */
  async advance(ms: number): Promise<void> {
    const until = this.current + ms;
    await this.runWhile((next) => next.at <= until);
    this.current = Math.max(this.current, until);
  }

  /** Run events until nothing is left (timers, deliveries, callbacks). */
  async settle(maxEvents = 5_000): Promise<void> {
    let count = 0;
    await this.runWhile(() => {
      count += 1;
      if (count > maxEvents) {
        throw new Error(
          `settle(): more than ${maxEvents} events. Is a timer rescheduling itself forever?`,
        );
      }
      return true;
    });
    await Promise.allSettled(this.inFlight);
    this.inFlight = [];
    this.throwIfErrors();
  }

  /** Let pending promise jobs run (no virtual time passes). */
  async flush(): Promise<void> {
    for (let i = 0; i < 3; i += 1) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }

  private async runWhile(shouldRun: (next: ScheduledEvent) => boolean): Promise<void> {
    await this.flush();
    while (this.queue.length > 0 && shouldRun(this.queue[0]!)) {
      const event = this.queue.shift()!;
      this.current = Math.max(this.current, event.at);
      this.log.push(`${this.stamp()} ${event.label}`);
      let result: unknown;
      try {
        result = event.fn();
      } catch (error) {
        this.errors.push(error);
      }
      if (result instanceof Promise) {
        const tracked = result.catch((error: unknown) => {
          this.errors.push(error);
        });
        this.inFlight.push(tracked);
      }
      await this.flush();
      for (const hook of this.afterEventHooks) {
        await hook(event.label);
      }
      this.throwIfErrors();
    }
  }

  private throwIfErrors(): void {
    if (this.errors.length > 0) {
      const [first] = this.errors;
      this.errors = [];
      throw first;
    }
  }
}
