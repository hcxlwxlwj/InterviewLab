import test from 'node:test';
import assert from 'node:assert/strict';
import { clearInterviewSessionStorage } from '../../code/frontend/lib/interview-storage';

function memoryStorage(entries: Record<string, string>) {
  const values = new Map(Object.entries(entries));
  return {
    get length() {
      return values.size;
    },
    key(index: number) {
      return [...values.keys()][index] ?? null;
    },
    removeItem(key: string) {
      values.delete(key);
    },
    values,
  };
}

test('logout cleanup removes interview drafts and recovery keys but preserves unrelated storage', () => {
  const storage = memoryStorage({
    'interviewlab:live:user:interview:turn': 'private draft',
    'interviewlab:create:user': '{"key":"recovery"}',
    'interviewlab:start:user:interview': '{"id":"interview"}',
    'theme:dark': 'dark',
  });
  clearInterviewSessionStorage(storage);
  assert.deepEqual([...storage.values], [['theme:dark', 'dark']]);
});

test('account switch and session end cleanup isolate storage by owner and interview', () => {
  const storage = memoryStorage({
    'interviewlab:live:user-a:int-1:turn-1': 'draft 1',
    'interviewlab:start:user-a:int-1': '{"id":"int-1"}',
    'interviewlab:live:user-a:int-2:turn-1': 'draft 2',
    'interviewlab:create:user-a': '{"key":"create-a"}',
    'interviewlab:live:user-b:int-3:turn-1': 'draft b',
    'theme:dark': 'dark',
  });
  clearInterviewSessionStorage(storage, { ownerId: 'user-a', interviewId: 'int-1' });
  assert.equal(storage.values.has('interviewlab:live:user-a:int-1:turn-1'), false);
  assert.equal(storage.values.has('interviewlab:start:user-a:int-1'), false);
  assert.equal(storage.values.has('interviewlab:live:user-a:int-2:turn-1'), true);
  assert.equal(storage.values.has('interviewlab:create:user-a'), true);

  clearInterviewSessionStorage(storage, { ownerId: 'user-a' });
  assert.deepEqual(
    [...storage.values.keys()],
    ['interviewlab:live:user-b:int-3:turn-1', 'theme:dark'],
  );
});

test('logout cleanup tolerates unavailable or failing browser storage', () => {
  clearInterviewSessionStorage(null);
  assert.doesNotThrow(() =>
    clearInterviewSessionStorage({
      length: 1,
      key() {
        throw new Error('storage blocked');
      },
      removeItem() {
        throw new Error('storage blocked');
      },
    }),
  );
});
