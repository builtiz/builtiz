import { isPostTemplateDelete, isPostTemplateResponse, isPostTemplates, type PostTemplate } from '@builtiz/contracts';
import { ACCOUNT_HEADER, ApiProblem } from './drafts-api';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';
import { currentAccount } from './current-account';
import { refusedForNotSignedIn } from './refused';

export class TemplateProblem extends ApiProblem {
  constructor(status: number, readonly sentence?: string) {
    super(status);
  }
}

async function request<T>(owner: string, path: string, method: 'GET' | 'PUT' | 'DELETE', check: (value: unknown) => value is T, body?: object): Promise<T> {
  if (currentAccount() !== owner) throw new TemplateProblem(401);
  let response: Response;
  try {
    response = await fetch(`/api/post-templates${path}`, {
      method,
      headers: {
        [ACCOUNT_HEADER]: owner,
        ...(method !== 'GET' ? { [CLIENT_HEADER]: CLIENT_HEADER_VALUE } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: 'no-store',
    });
  } catch {
    throw new TemplateProblem(0);
  }
  if (currentAccount() !== owner) throw new TemplateProblem(401);
  if (response.status === 401) refusedForNotSignedIn();
  const value: unknown = await response.json().catch(() => null);
  if (currentAccount() !== owner) throw new TemplateProblem(401);
  if (!response.ok) {
    const message = typeof value === 'object' && value !== null ? (value as { message?: unknown }).message : undefined;
    throw new TemplateProblem(response.status, response.status < 500 && typeof message === 'string' ? message : undefined);
  }
  if (!check(value)) throw new TemplateProblem(502);
  return value;
}

export const listPostTemplates = async (owner: string) =>
  (await request(owner, '', 'GET', isPostTemplates)).templates;

export const putPostTemplate = async (owner: string, template: PostTemplate) =>
  (await request(owner, `/${encodeURIComponent(template.id)}`, 'PUT', isPostTemplateResponse, { name: template.name, text: template.text })).template;

export const removePostTemplate = (owner: string, id: string) =>
  request(owner, `/${encodeURIComponent(id)}`, 'DELETE', isPostTemplateDelete);
