import type { Principal } from '../auth/principal';
import { InMemoryDocumentsRepository, InMemoryStore } from '../testing/in-memory-store';
import { DocumentsService } from './documents.service';

const hr: Principal = { userId: 'hr-1', tenantId: 't1', roles: ['hr'] };
const otherTenantHr: Principal = { userId: 'hr-2', tenantId: 't2', roles: ['hr'] };
const own: Principal = { userId: 'u-emp-1', tenantId: 't1', roles: ['employee'] };
const other: Principal = { userId: 'u-other', tenantId: 't1', roles: ['employee'] };

const pdfFile = (name: string) => ({ originalname: name, size: 12, buffer: Buffer.from('%PDF-1.7 data') });

function setup() {
  const store = new InMemoryStore();
  const fields = {
    fullName: 'Priya Shah',
    dateOfBirth: null,
    workEmail: null,
    phone: null,
    jobTitle: 'Designer',
    departmentId: 'design',
    managerId: null,
    startDate: '2026-03-02',
  };
  store.seedEmployee('t1', 'emp-1', fields, 'u-emp-1');
  store.seedEmployee('t1', 'emp-2', fields);
  const service = new DocumentsService(new InMemoryDocumentsRepository(store));
  return { store, service };
}

describe('DocumentsService', () => {
  it('lists an uploaded document and audits the upload (AC1)', async () => {
    const { store, service } = setup();
    const doc = await service.upload(hr, 'emp-1', pdfFile('contract.pdf'), 'Contract');
    const { documents, canUpload } = await service.list(hr, 'emp-1');
    expect(documents.map((d) => d.id)).toContain(doc.id);
    expect(canUpload).toBe(true);
    expect(store.audit.at(-1)).toMatchObject({
      action: 'employee.document.uploaded',
      entityType: 'employee',
      entityId: 'emp-1',
      actorId: 'hr-1',
      tenantId: 't1',
      detail: { documentId: doc.id, documentType: 'Contract', fileName: 'contract.pdf' },
    });
  });

  it('lists a document on any employee for HR, even one with no linked user (AC2)', async () => {
    const { store, service } = setup();
    store.seedDocument('t1', 'emp-2', { fileName: 'id.jpg', documentType: 'ID' });
    expect((await service.list(hr, 'emp-2')).documents).toHaveLength(1);
  });

  it('does not reach across tenants (ADR-0013)', async () => {
    const { store, service } = setup();
    store.seedDocument('t1', 'emp-2', { fileName: 'id.jpg', documentType: 'ID' });
    await expect(service.list(otherTenantHr, 'emp-2')).rejects.toMatchObject({ status: 404 });
  });

  it('lists the employee their own documents but offers no upload (AC3)', async () => {
    const { store, service } = setup();
    for (const n of ['a', 'b', 'c']) store.seedDocument('t1', 'emp-1', { fileName: `${n}.pdf`, documentType: 'Certificate' });
    const res = await service.list(own, 'emp-1');
    expect(res.documents).toHaveLength(3);
    expect(res.canUpload).toBe(false);
  });

  it('lets the owner read the content of their document', async () => {
    const { store, service } = setup();
    const d = store.seedDocument('t1', 'emp-1', { fileName: 'a.pdf', documentType: 'ID' });
    await expect(service.content(own, 'emp-1', d.id)).resolves.toMatchObject({ contentType: 'application/pdf', fileName: 'a.pdf' });
  });

  it('refuses the employee an upload to their own record (AC5)', async () => {
    const { service } = setup();
    await expect(service.upload(own, 'emp-1', pdfFile('a.pdf'), 'ID')).rejects.toMatchObject({ status: 403 });
    expect((await service.list(hr, 'emp-1')).documents).toHaveLength(0);
  });

  it('refuses a signed-in user who is neither HR nor the owner, whether or not the employee exists (AC6)', async () => {
    const { store, service } = setup();
    const d = store.seedDocument('t1', 'emp-1', { fileName: 'a.pdf', documentType: 'ID' });
    await expect(service.list(other, 'emp-1')).rejects.toMatchObject({ status: 403 });
    await expect(service.content(other, 'emp-1', d.id)).rejects.toMatchObject({ status: 403 });
    await expect(service.list(other, 'no-such')).rejects.toMatchObject({ status: 403 });
    await expect(service.list(own, 'emp-2')).rejects.toMatchObject({ status: 403 });
  });

  it('answers 404 to HR for an unknown employee or document', async () => {
    const { service } = setup();
    await expect(service.list(hr, 'no-such')).rejects.toMatchObject({ status: 404 });
    await expect(service.content(hr, 'emp-1', 'no-doc')).rejects.toMatchObject({ status: 404 });
  });

  it('stores nothing when the file type is not allowed (AC7)', async () => {
    const { service } = setup();
    const docx = { originalname: 'notes.docx', size: 2, buffer: Buffer.from('PK') };
    await expect(service.upload(hr, 'emp-1', docx, 'Contract')).rejects.toMatchObject({ status: 422 });
    expect((await service.list(hr, 'emp-1')).documents).toHaveLength(0);
  });
});
