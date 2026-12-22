// The one switch for editing files (E43 step 5). Off unless a development
// build is told otherwise; a packaged one cannot be. Step 6 deletes this file.
import { expect, it } from 'vitest';
import { EDIT_FILES_ENV, editingAllowed } from './edit-files';

it('is off by default, and always off in an installed app', () => {
  expect(editingAllowed({}, false)).toBe(false);
  expect(editingAllowed({ [EDIT_FILES_ENV]: '' }, false)).toBe(false);
  expect(editingAllowed({ [EDIT_FILES_ENV]: '1' }, false)).toBe(true);
  expect(editingAllowed({ [EDIT_FILES_ENV]: '1' }, true)).toBe(false);
});
