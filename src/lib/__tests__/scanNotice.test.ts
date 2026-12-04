/**
 * Tests the scan notices the person sees (Scan Device reliability).
 * Run: npx jest src/lib/__tests__/scanNotice.test.ts
 */
import { SCAN_FAILED_NOTICE, scanFinishedNotice } from '../scanNotice';

describe('scanFinishedNotice', () => {
  it('reports songs added and skipped', () => {
    expect(scanFinishedNotice({ added: 3, skipped: 2, errors: 0 })).toBe('Scan finished: 3 songs added, 2 skipped.');
  });

  it('uses the singular for one song', () => {
    expect(scanFinishedNotice({ added: 1, skipped: 0, errors: 0 })).toBe('Scan finished: 1 song added, 0 skipped.');
  });

  it('mentions files that could not be read', () => {
    expect(scanFinishedNotice({ added: 0, skipped: 1, errors: 2 }))
      .toBe('Scan finished: 0 songs added, 1 skipped. 2 files couldn’t be read.');
  });
});

it('the failure notice tells the person their library is safe', () => {
  expect(SCAN_FAILED_NOTICE).toBe('Scan failed. Your library is safe — try again later.');
});
