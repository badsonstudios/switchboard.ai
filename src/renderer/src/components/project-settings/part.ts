// What the Project settings window needs of each of its parts (issue 2248).
import type React from 'react';

export interface SettingsPart {
  body: React.ReactNode;
  /** the footer's left-hand note while this part shows */
  note: React.ReactNode;
  /** something here is not saved yet */
  unsaved: boolean;
  /** save what is different; false when something is left that the user has to look at */
  save: () => Promise<boolean>;
}
