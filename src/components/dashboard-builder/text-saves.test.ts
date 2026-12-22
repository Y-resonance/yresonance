import { expect, test } from 'vitest';
import { finishTextSave, unsavedText } from './text-saves';

test.each([
  { saved: true, base: 'one' },
  { saved: false, base: 'original' },
])('an older save resolving to $saved leaves the newer draft pending', ({ saved, base }) => {
  const older = { markdown: 'one', base: 'original', failed: false };
  const newer = { markdown: 'one two', base: 'original', failed: false };
  unsavedText.set('notes', newer);
  finishTextSave('notes', older, saved);
  expect(unsavedText.get('notes')).toEqual({ markdown: 'one two', base, failed: false });
  finishTextSave('notes', newer, true);
  expect(unsavedText.has('notes')).toBe(false);
});

test('a failed save stays available for retry until the retry succeeds', () => {
  const draft = { markdown: 'new text', base: 'old', failed: false };
  unsavedText.set('notes', draft);
  finishTextSave('notes', draft, false);
  expect(unsavedText.get('notes')).toEqual({ markdown: 'new text', base: 'old', failed: true });
  finishTextSave('notes', draft, true);
  expect(unsavedText.has('notes')).toBe(false);
});
