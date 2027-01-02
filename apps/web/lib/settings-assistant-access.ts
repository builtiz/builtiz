import type { Assistant, SocialAccount } from '@builtiz/contracts';
import { changeAssistant } from './assistants';
import { settingsPostingChange } from './assistant-account-access';

/** Settings extends the existing reviewed access change with a separate saved-content permission. */
export function saveAssistantAccess(id: string, change: {
  canPost?: boolean;
  canReadSavedContent?: boolean;
  socialAccountIds?: string[];
  expectedAccess: Pick<Assistant, 'canPost' | 'canReadSavedContent' | 'socialAccountIds' | 'address' | 'name'>;
}) {
  return changeAssistant(id, change);
}

/** Editing saved-content access alone must not resend the posting selection. */
export function settingsAccessChange(
  assistant: Assistant,
  choice: Pick<Assistant, 'canPost' | 'socialAccountIds'>,
  accounts: readonly Pick<SocialAccount, 'id' | 'network' | 'state'>[] | null,
  savedContent: boolean,
) {
  const savedContentChanged = assistant.canReadSavedContent !== undefined && savedContent !== assistant.canReadSavedContent;
  const postingEdited = choice.canPost !== assistant.canPost || (choice.canPost &&
    (choice.socialAccountIds.length !== assistant.socialAccountIds.length || choice.socialAccountIds.some(id => !assistant.socialAccountIds.includes(id))));
  if (!postingEdited) return savedContentChanged ? { canReadSavedContent: savedContent } : null;

  const postingChange = settingsPostingChange(choice, accounts);
  return postingChange && { ...postingChange, ...(savedContentChanged ? { canReadSavedContent: savedContent } : {}) };
}
