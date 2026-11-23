import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { linkUser, seedTopOfOrg } from './db';
import { MAX_DOCUMENT_BYTES } from '../../src/documents/document.validation';

test.skip(!process.env.DATABASE_URL, 'needs a migrated PostgreSQL (DATABASE_URL)');

const tenant = randomUUID();
const hr = { 'x-user-id': 'hr-1', 'x-tenant-id': tenant, 'x-roles': 'hr' };
const staffOwn = { 'x-user-id': 'u-emp', 'x-tenant-id': tenant, 'x-roles': 'employee' };
const staffOther = { 'x-user-id': 'u-other', 'x-tenant-id': tenant, 'x-roles': 'employee' };
const otherHr = { 'x-user-id': 'hr-2', 'x-tenant-id': randomUUID(), 'x-roles': 'hr' };

const pdf = Buffer.from('%PDF-1.7 contract');
const upload = (name: string, buffer: Buffer, documentType = 'Contract') => ({
  documentType,
  file: { name, mimeType: 'application/pdf', buffer },
});

let emp: string;

test.beforeAll(async ({ request }) => {
  const design = (await (await request.post('/departments', { headers: hr, data: { name: 'Design' } })).json()).id;
  emp = await seedTopOfOrg(tenant, design);
  await linkUser(tenant, emp, 'u-emp');
});

test('HR uploads a document and it is listed and viewable', async ({ request }) => {
  const res = await request.post(`/employees/${emp}/documents`, { headers: hr, multipart: upload('contract.pdf', pdf) });
  expect(res.status()).toBe(201);
  const { id } = await res.json();
  const list = await (await request.get(`/employees/${emp}/documents`, { headers: hr })).json();
  expect(list.canUpload).toBe(true);
  expect(list.documents).toContainEqual(expect.objectContaining({ id, documentType: 'Contract', fileName: 'contract.pdf', format: 'PDF' }));
  const content = await request.get(`/employees/${emp}/documents/${id}/content`, { headers: hr });
  expect(content.status()).toBe(200);
  expect(content.headers()['content-type']).toContain('application/pdf');
  expect(content.headers()['x-content-type-options']).toBe('nosniff');
  expect(await content.body()).toEqual(pdf);
});

test('the linked employee reads their documents but cannot upload', async ({ request }) => {
  const list = await (await request.get(`/employees/${emp}/documents`, { headers: staffOwn })).json();
  expect(list.canUpload).toBe(false);
  expect(list.documents.length).toBeGreaterThan(0);
  const refused = await request.post(`/employees/${emp}/documents`, { headers: staffOwn, multipart: upload('id.pdf', pdf, 'ID') });
  expect(refused.status()).toBe(403);
  const after = await (await request.get(`/employees/${emp}/documents`, { headers: hr })).json();
  expect(after.documents.every((d: { fileName: string }) => d.fileName !== 'id.pdf')).toBe(true);
});

test('nobody else can list or view the documents', async ({ request }) => {
  const [{ id }] = (await (await request.get(`/employees/${emp}/documents`, { headers: hr })).json()).documents;
  expect((await request.get(`/employees/${emp}/documents`, { headers: staffOther })).status()).toBe(403);
  expect((await request.get(`/employees/${emp}/documents/${id}/content`, { headers: staffOther })).status()).toBe(403);
  expect((await request.get(`/employees/${emp}/documents`, { headers: otherHr })).status()).toBe(404);
});

test('a file type that is not allowed is refused with the allowed types', async ({ request }) => {
  const res = await request.post(`/employees/${emp}/documents`, {
    headers: hr,
    multipart: { documentType: 'Contract', file: { name: 'notes.docx', mimeType: 'application/pdf', buffer: Buffer.from('PK') } },
  });
  expect(res.status()).toBe(422);
  expect((await res.json()).fieldErrors.file).toContain('Allowed types: PDF, JPG, PNG.');
  const fake = await request.post(`/employees/${emp}/documents`, { headers: hr, multipart: upload('fake.pdf', Buffer.from('not a pdf')) });
  expect(fake.status()).toBe(422);
});

test('a file over the maximum is refused; exactly the maximum is accepted', async ({ request }) => {
  const head = Buffer.from('%PDF-');
  const big = Buffer.concat([head, Buffer.alloc(MAX_DOCUMENT_BYTES - head.length + 1)]);
  const res = await request.post(`/employees/${emp}/documents`, { headers: hr, multipart: upload('big.pdf', big) });
  expect(res.status()).toBe(413);
  expect((await res.json()).fieldErrors.file).toContain('10 MB maximum');
  const edge = Buffer.concat([head, Buffer.alloc(MAX_DOCUMENT_BYTES - head.length)]);
  expect((await request.post(`/employees/${emp}/documents`, { headers: hr, multipart: upload('edge.pdf', edge) })).status()).toBe(201);
});
