import { ServiceUnavailableException, type ArgumentsHost } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { afterEach, expect, it, vi } from 'vitest';
import { ReportingExceptionFilter } from '../src/error-filter.js';

afterEach(() => vi.restoreAllMocks());

it('uses a fresh reference and safe log for a 503 without reporting configured', () => {
  const setHeader = vi.fn();
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(BaseExceptionFilter.prototype, 'catch').mockImplementation(() => undefined);
  const req = { method: 'POST', url: '/private-secret?token=secret', headers: { 'x-builtiz-reference': 'spoofed' }, body: 'secret' };
  const host = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => req, getResponse: () => ({ setHeader }) }) } as unknown as ArgumentsHost;
  const filter = new ReportingExceptionFilter();
  filter.catch(new ServiceUnavailableException('secret'), host);
  filter.catch(new ServiceUnavailableException('secret'), host);
  const [name, first] = setHeader.mock.calls[0]!;
  expect(name).toBe('X-Builtiz-Reference');
  expect(first).toMatch(/^[0-9a-f-]{36}$/);
  expect(first).not.toBe(setHeader.mock.calls[1]![1]);
  expect(log.mock.calls[0]![0]).toEqual(JSON.stringify({ event: 'api_error', reference: first, status: 503, method: 'POST' }));
  Object.assign(req, { route: { path: '/api/plan/checkout' } });
  filter.catch(new ServiceUnavailableException('secret'), host);
  expect(JSON.parse(log.mock.calls[2]![0] as string)).toMatchObject({ operation: 'checkout_start', method: 'POST', status: 503 });
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret|spoofed/);
});

it('uses the real Nest filter without logging exception contents or setting sent headers', () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const reply = vi.fn();
  const end = vi.fn();
  const response = { headersSent: false, setHeader: vi.fn() };
  const adapter = { isHeadersSent: (res: typeof response) => res.headersSent, reply, end };
  const request = { method: 'POST', url: '/secret', headers: { authorization: 'secret' } };
  const host = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }), getArgByIndex: () => response } as unknown as ArgumentsHost;
  const filter = new ReportingExceptionFilter(adapter as never);
  filter.catch(new Error('database secret canary'), host);
  expect(reply).toHaveBeenCalledWith(response, { statusCode: 500, message: 'Internal server error' }, 500);
  expect(JSON.stringify(log.mock.calls)).not.toContain('secret');
  response.headersSent = true;
  response.setHeader.mockClear();
  filter.catch(new Error('database secret canary'), host);
  expect(response.setHeader).not.toHaveBeenCalled();
  expect(end).toHaveBeenCalledWith(response);
  expect(JSON.stringify(log.mock.calls)).not.toContain('secret');
});

it.each([400, 413, 415])('preserves parser status %s without revealing its message', (statusCode) => {
  const reply = vi.fn();
  const response = { headersSent: false, setHeader: vi.fn() };
  const adapter = { isHeadersSent: () => false, reply, end: vi.fn() };
  const host = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ method: 'POST' }), getResponse: () => response }), getArgByIndex: () => response } as unknown as ArgumentsHost;
  const filter = new ReportingExceptionFilter(adapter as never);
  filter.catch(Object.assign(new Error('private request body'), { statusCode }), host);
  expect(reply).toHaveBeenCalledWith(response, expect.objectContaining({ statusCode }), statusCode);
  expect(JSON.stringify(reply.mock.calls)).not.toContain('private request body');
  expect(response.setHeader).not.toHaveBeenCalled();
});
