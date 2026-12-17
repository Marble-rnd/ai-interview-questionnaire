import type { Clock, TimerHandle } from '../contracts.js';

/**
 * A virtual clock with an event queue. Nothing happens until a test calls
 * `advance(ms)` or `settle()`. Events run in time order (ties: in the order
 * they were scheduled), so every test run is the same.
 *
 * Each event runs to completion before the next one starts, including any real
 * I/O it waits on (a database call, for example). Virtual time stands still
 * meanwhile. So a handler may await I/O, but must not await the virtual clock
 * itself: schedule later work with `setTimeout` instead.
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
  /** Real-time limit for one event, so a handler that waits on the virtual clock fails clearly. */
  eventTimeoutMs = 10_000;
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
      try {
        await this.runToCompletion(event);
      } catch (error) {
        this.errors.push(error);
      }
      await this.flush();
      for (const hook of this.afterEventHooks) {
        await hook(event.label);
      }
      this.throwIfErrors();
    }
  }

  private async runToCompletion(event: ScheduledEvent): Promise<void> {
    const result = event.fn();
    if (!(result instanceof Promise)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new Error(
              `"${event.label}" did not finish within ${this.eventTimeoutMs / 1000}s of real time. ` +
                'A handler may wait on I/O, but not on the virtual clock: schedule later work with ' +
                'clock.setTimeout instead of awaiting it.',
            ),
          ),
        this.eventTimeoutMs,
      );
    });
    try {
      await Promise.race([result, limit]);
    } finally {
      clearTimeout(timer);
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
