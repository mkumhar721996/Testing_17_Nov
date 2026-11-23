import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { linkUser, seedTopOfOrg } from './db';

test.skip(!process.env.DATABASE_URL, 'needs a migrated PostgreSQL (DATABASE_URL)');

const MAX = 10 * 1024 * 1024;
const tenant = randomUUID();
const hr = { 'x-user-id': 'hr-1', 'x-tenant-id': tenant, 'x-roles': 'hr' };
const staffOwn = { 'x-user-id': 'u-own', 'x-tenant-id': tenant, 'x-roles': 'employee' };
const staffOther = { 'x-user-id': 'u-other', 'x-tenant-id': tenant, 'x-roles': 'employee' };
const otherHr = { 'x-user-id': 'hr-2', 'x-tenant-id': randomUUID(), 'x-roles': 'hr' };
const pdf = Buffer.from('%PDF-1.7 test');

let emp: string;

test.beforeAll(async ({ request }) => {
  const dept = (await (await request.post('/departments', { headers: hr, data: { name: 'Design' } })).json()).id;
  emp = await seedTopOfOrg(tenant, dept);
  await linkUser(tenant, emp, 'u-own');
});

const upload = (request: import('@playwright/test').APIRequestContext, headers: Record<string, string>, name: string, buffer: Buffer, documentType = 'Contract') =>
  request.post(`/employees/${emp}/documents`, { headers, multipart: { documentType, file: { name, mimeType: 'application/pdf', buffer } } });

const list = async (request: import('@playwright/test').APIRequestContext, headers: Record<string, string>) =>
  (await (await request.get(`/employees/${emp}/documents`, { headers })).json()).documents as { id: string; documentType: string }[];

test('HR uploads, lists and views a document; the owner can read it too', async ({ request }) => {
  const res = await upload(request, hr, 'contract.pdf', pdf);
  expect(res.status()).toBe(201);
  const doc = await res.json();
  expect((await list(request, hr)).map((d) => d.id)).toContain(doc.id);
  expect((await list(request, staffOwn)).map((d) => d.id)).toContain(doc.id);
  const content = await request.get(`/employees/${emp}/documents/${doc.id}/content`, { headers: staffOwn });
  expect(content.status()).toBe(200);
  expect(content.headers()['content-type']).toContain('application/pdf');
  expect(content.headers()['x-content-type-options']).toBe('nosniff');
  expect(await content.body()).toEqual(pdf);
});

test('an employee cannot upload to their own record; a third party sees nothing', async ({ request }) => {
  const before = (await list(request, hr)).length;
  expect((await upload(request, staffOwn, 'id.pdf', pdf, 'ID')).status()).toBe(403);
  expect((await list(request, hr)).length).toBe(before);
  expect((await request.get(`/employees/${emp}/documents`, { headers: staffOther })).status()).toBe(403);
  expect((await request.get(`/employees/${emp}/documents`, { headers: otherHr })).status()).toBe(404);
});

test('a disallowed type is refused with an error naming the allowed types', async ({ request }) => {
  const before = (await list(request, hr)).length;
  const res = await upload(request, hr, 'notes.docx', Buffer.from('PK'));
  expect(res.status()).toBe(422);
  expect((await res.json()).fieldErrors.file).toContain('Allowed types: PDF, JPG, PNG');
  expect((await list(request, hr)).length).toBe(before);
});

test('a file over the maximum is refused; one of exactly the maximum is accepted', async ({ request }) => {
  const before = (await list(request, hr)).length;
  const big = Buffer.concat([pdf, Buffer.alloc(MAX)]);
  const res = await upload(request, hr, 'scan.pdf', big);
  expect(res.status()).toBe(413);
  expect((await res.json()).fieldErrors.file).toContain('10 MB maximum');
  expect((await list(request, hr)).length).toBe(before);

  const exact = Buffer.concat([pdf, Buffer.alloc(MAX - pdf.length)]);
  expect((await upload(request, hr, 'exact.pdf', exact)).status()).toBe(201);
});
