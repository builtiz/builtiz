import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { E2E } from '../ports.mjs';
import { expect, test } from './traffic.ts';

// Only seed metadata in the browser suite's disposable database. No file is uploaded.
function sql(query: string) {
  const database = process.env.E2E_DATABASE_URL ?? '';
  if (!database.endsWith('/' + E2E.database)) throw new Error('Requires the dedicated browser database.');
  return execFileSync('psql', ['-X', database, '-At', '-v', 'ON_ERROR_STOP=1', '-c', query]).toString().trim();
}

test('a phone can reuse media after a temporary error without losing the source or its description', async ({ page, traffic }) => {
  const source = randomUUID();
  const target = randomUUID();
  const media = randomUUID();
  const account = '(select id from accounts order by created_at limit 1)';
  const files = () => sql(`select draft_id, description from draft_media where media_id = '${media}' order by draft_id`);
  sql(`begin;
    insert into drafts (id, account_id, title) values
      ('${source}', ${account}, 'Sketch walk'), ('${target}', ${account}, 'Our next workshop');
    insert into draft_texts (draft_id, text) values ('${source}', 'Meet at the park.'), ('${target}', 'Saturday morning.');
    insert into media (id, account_id, kind, content_type, bytes, width, height, storage_key, etag, received_at, uploaded_at)
      values ('${media}', ${account}, 'image', 'image/jpeg', 200000, 1080, 1920, 'e2e/${media}.jpg', 'e2e', now(), now());
    insert into draft_media (draft_id, media_id, position, description) values ('${source}', '${media}', 0, 'Sketch of a park');
    commit;`);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/drafts/' + target);
    const reuse = page.getByRole('button', { name: 'Reuse media' });
    const dialog = page.getByRole('dialog', { name: 'Reuse media' });
    const open = async () => {
      await reuse.click();
      const select = dialog.getByRole('combobox');
      await expect(select.locator(`option[value="${source}"]`)).toHaveCount(1);
      await expect(select.locator(`option[value="${target}"]`)).toHaveCount(0);
      if (await select.inputValue() !== source) await select.selectOption(source);
    };
    await open();
    const add = dialog.getByRole('button', { name: 'Add Sketch of a park' });
    await page.route('/api/media/' + media, route => route.fulfill({ status: 503, json: {} }), { times: 1 });
    await add.click();
    await expect(dialog.getByText(/couldn.t find that file/)).toBeVisible();
    expect(files()).toEqual(source + '|Sketch of a park');
    await add.click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(files).toEqual([source, target].sort().map(id => id + '|Sketch of a park').join('\n'));
    await page.reload();
    await open();
    await expect(dialog.getByRole('button', { name: 'Sketch of a park already on this draft' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('textbox', { name: 'Text', exact: true })).toHaveText('Saturday morning.');
    expect(traffic.sent.filter(item => item.method === 'POST' && /^\/api\/(media|posts)(\/|$)/.test(new URL(item.url).pathname))).toHaveLength(0);
  } finally {
    sql(`delete from drafts where id in ('${source}', '${target}'); delete from media where id = '${media}'`);
  }
});
