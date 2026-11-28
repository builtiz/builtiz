import { describe, expect, it } from 'vitest';
import { refuseTransactionPooler } from '../src/startup.js';

// The worker needs a session connection: pg-boss holds one open and listens on it. Through Supabase's
// transaction pooler (port 6543) posts can run late under load, the reverse of what the load test proved.
// On 20 Nov the hosted worker and API were found with each other's addresses, so the worker now refuses it.
describe('the worker refuses the transaction pooler', () => {
  it('stops on port 6543, with a sentence that says what to change', () => {
    for (const url of [
      'postgresql://postgres.ref:secret@aws-0-us-west-2.pooler.supabase.com:6543/postgres',
      'postgres://postgres:secret@db.ref.supabase.co:6543/postgres?sslmode=require',
    ]) {
      expect(() => refuseTransactionPooler(url)).toThrow(/DATABASE_URL.*5432/);
    }
  });

  it('never prints the password', () => {
    const url = 'postgres://postgres:hunter2-secret@db.ref.supabase.co:6543/postgres';
    expect(() => refuseTransactionPooler(url)).toThrow(/DATABASE_URL/);
    expect(() => refuseTransactionPooler(url)).not.toThrow(/hunter2-secret/);
  });

  it('starts on a direct or local connection', () => {
    for (const url of [
      'postgres://postgres:secret@db.ref.supabase.co:5432/postgres',
      'postgres://postgres:postgres@localhost/builtiz_test',
      'postgres://postgres:postgres@127.0.0.1:55432/builtiz',
    ]) {
      expect(() => refuseTransactionPooler(url)).not.toThrow();
    }
  });
});
