import type { Link, LinkLog } from './link';

// A sync that loses its connection (the phone dozed off, Wi-Fi hiccuped, the app was in the background) is picked up
// again instead of being thrown away. Nothing needs saving for this: pictures that already arrived are stored one by
// one, and a new sync only asks for what is still missing, so starting again IS resuming.

export const MAX_RESUMES = 5;
export const RECONNECT_WAIT_MS = 90 * 1000;

/** Problems that trying again cannot fix. */
const FATAL = /different sync version|did not accept the code|already using this code|out of step|cancelled|not a pairing code/i;

export function canResume(error: unknown): boolean {
  return !FATAL.test(error instanceof Error ? error.message : String(error));
}

export interface ResumeOptions<T> {
  /** Opens a connection; the second argument says how long to wait for the other device. */
  open(waitMs: number | undefined, attempt: number): Promise<Link>;
  run(link: Link): Promise<T>;
  log?: LinkLog;
  signal?: AbortSignal;
  lingerMs: number;
  retries?: number;
  /** Seconds-long pauses between attempts; replaceable so tests need not wait. */
  sleep?: (ms: number) => Promise<void>;
  onResume?(attempt: number, error: Error): void;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Opens a connection and runs `run` on it, and when the connection drops half way, opens it again (the same code
 * still works) and runs again. Gives up after `retries` drops, on a problem trying again cannot fix, or on cancel.
 */
export async function runWithResume<T>({ open, run, log, signal, lingerMs, retries = MAX_RESUMES, sleep = wait, onResume }: ResumeOptions<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    let link: Link | null = null;
    let finished = false;
    try {
      link = await open(attempt === 0 ? undefined : RECONNECT_WAIT_MS, attempt);
      const result = await run(link);
      finished = true;
      return result;
    } catch (error) {
      const problem = error as Error;
      if (signal?.aborted || attempt >= retries || !canResume(problem)) throw problem;
      // Never got connected at all (after a full wait): that is for the person to decide, not another round.
      if (!link) throw problem;
      const pause = Math.min(8000, 1000 * 2 ** attempt);
      log?.(`Connection lost (${problem.message.split('.')[0]}). Trying again in ${Math.round(pause / 1000)} s, ${attempt + 1} of ${retries}`, 'warn');
      onResume?.(attempt + 1, problem);
      await sleep(pause);
      if (signal?.aborted) throw new Error('Cancelled');
    } finally {
      await link?.close(finished ? lingerMs : 0);
    }
  }
}
