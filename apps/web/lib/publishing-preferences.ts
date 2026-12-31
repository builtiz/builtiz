import { isPublishingPreferences, type PublishingPreferences } from '@builtiz/contracts';
import { ACCOUNT_HEADER, ApiProblem } from './drafts-api';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';
import { currentAccount } from './current-account';
import { refusedForNotSignedIn } from './refused';

export type { PostingSlot, PublishingSetup, PublishingPreferences } from '@builtiz/contracts';

async function request(owner: string, data?: PublishingPreferences): Promise<PublishingPreferences> {
  if (currentAccount() !== owner) throw new ApiProblem(401);
  const response = await fetch('/api/publishing-preferences', {
    method: data ? 'PUT' : 'GET',
    headers: {
      [ACCOUNT_HEADER]: owner,
      ...(data ? { [CLIENT_HEADER]: CLIENT_HEADER_VALUE, 'content-type': 'application/json' } : {}),
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
    // A slow preferences read must not leave scheduling unavailable indefinitely.
    ...(!data ? { signal: AbortSignal.timeout(8_000) } : {}),
    cache: 'no-store',
  });
  if (currentAccount() !== owner) throw new ApiProblem(401);
  if (response.status === 401) refusedForNotSignedIn();
  if (!response.ok) throw new ApiProblem(response.status);
  const value: unknown = await response.json();
  if (currentAccount() !== owner) throw new ApiProblem(401);
  if (!isPublishingPreferences(value)) throw new ApiProblem(502);
  return value;
}

export const readPublishingPreferences = (owner: string) => request(owner);
export const savePublishingPreferences = (owner: string, preferences: PublishingPreferences) => request(owner, preferences);
