import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rootCertificates } from 'node:tls';
import { connectionSettings } from '@builtiz/db';
import { describe, expect, it } from 'vitest';

const PEM = '-----BEGIN CERTIFICATE-----\nMIIBfake\n-----END CERTIFICATE-----\n';

function caFile(contents = PEM): string {
  const dir = mkdtempSync(join(tmpdir(), 'builtiz-ca-'));
  const file = join(dir, 'ca.crt');
  writeFileSync(file, contents);
  return file;
}

describe('database connection settings', () => {
  it('leaves the address alone and adds no TLS settings when no certificate is set (local, CI, self-host)', () => {
    const url = 'postgresql://postgres:pw@localhost:5432/builtiz';
    expect(connectionSettings(url, undefined)).toEqual({ connectionString: url });
  });

  it('verifies the server against the given certificate and the usual public roots', () => {
    const settings = connectionSettings('postgresql://postgres:pw@db.example.com:5432/postgres', caFile());
    expect(settings.ssl?.rejectUnauthorized).toBe(true);
    expect(settings.ssl?.ca).toContain(PEM);
    expect(settings.ssl?.ca.length).toBe(rootCertificates.length + 1);
  });

  it('drops TLS options written into the address, so they cannot weaken the check', () => {
    const settings = connectionSettings(
      'postgresql://postgres:pw@db.example.com:5432/postgres?sslmode=no-verify&sslrootcert=/tmp/x&application_name=keep',
      caFile(),
    );
    const url = new URL(settings.connectionString);
    expect(url.searchParams.get('sslmode')).toBeNull();
    expect(url.searchParams.get('sslrootcert')).toBeNull();
    expect(url.searchParams.get('application_name')).toBe('keep');
    expect(url.password).toBe('pw');
  });

  it('refuses to start with a certificate file that is missing or is not a certificate', () => {
    expect(() => connectionSettings('postgresql://u:p@h/d', '/nowhere/ca.crt')).toThrow(/could not be read/);
    expect(() => connectionSettings('postgresql://u:p@h/d', caFile('not a certificate'))).toThrow(/no certificate/);
  });
});
