import type { LocalWorkflowGenerator } from './workflowTypes';

interface GeneratorWaiter {
  resolve: (generator: LocalWorkflowGenerator) => void;
  reject: (error: Error) => void;
  signal?: AbortSignal;
  abort?: () => void;
}

let generator: LocalWorkflowGenerator | null = null;
let failure: string | null = null;
const waiters = new Set<GeneratorWaiter>();

export function registerWorkflowVisionGenerator(
  next: LocalWorkflowGenerator | null,
  error: string | null = null,
): void {
  generator = next;
  failure = error;
  if (next) {
    for (const waiter of waiters) {
      waiter.signal?.removeEventListener('abort', waiter.abort!);
      waiter.resolve(next);
    }
    waiters.clear();
  } else if (error) {
    for (const waiter of waiters) {
      waiter.signal?.removeEventListener('abort', waiter.abort!);
      waiter.reject(new Error(error));
    }
    waiters.clear();
  }
}

export function waitForWorkflowVisionGenerator(
  signal?: AbortSignal,
): Promise<LocalWorkflowGenerator> {
  if (generator) return Promise.resolve(generator);
  if (failure) return Promise.reject(new Error(failure));
  if (signal?.aborted) return Promise.reject(new Error('Workflow run stopped.'));

  return new Promise((resolve, reject) => {
    const waiter: GeneratorWaiter = { resolve, reject, signal };
    waiter.abort = () => {
      waiters.delete(waiter);
      reject(new Error('Workflow run stopped.'));
    };
    signal?.addEventListener('abort', waiter.abort, { once: true });
    waiters.add(waiter);
  });
}
