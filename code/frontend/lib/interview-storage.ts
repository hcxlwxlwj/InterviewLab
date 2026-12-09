interface SessionStorageLike {
  readonly length: number;
  key(index: number): string | null;
  removeItem(key: string): void;
}

export interface InterviewStorageScope {
  ownerId?: string;
  interviewId?: string;
}

function browserSessionStorage(): SessionStorageLike | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

function matchesScope(key: string, scope?: InterviewStorageScope) {
  if (!key.startsWith('interviewlab:')) return false;
  if (!scope?.ownerId && !scope?.interviewId) return true;
  if (scope.ownerId && scope.interviewId) {
    return (
      key.startsWith(`interviewlab:live:${scope.ownerId}:${scope.interviewId}:`) ||
      key === `interviewlab:start:${scope.ownerId}:${scope.interviewId}`
    );
  }
  if (scope.ownerId) {
    return (
      key.startsWith(`interviewlab:live:${scope.ownerId}:`) ||
      key.startsWith(`interviewlab:start:${scope.ownerId}:`) ||
      key === `interviewlab:create:${scope.ownerId}`
    );
  }
  return (
    (key.startsWith('interviewlab:live:') && key.includes(`:${scope.interviewId}:`)) ||
    (key.startsWith('interviewlab:start:') && key.endsWith(`:${scope.interviewId}`))
  );
}

export function clearInterviewSessionStorage(
  storage: SessionStorageLike | null = browserSessionStorage(),
  scope?: InterviewStorageScope,
) {
  if (!storage) return;
  try {
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key && matchesScope(key, scope)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {}
}
