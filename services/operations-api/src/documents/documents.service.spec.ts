import type { Principal } from '../auth/principal';
import { InMemoryDocumentsRepository, InMemoryStore } from '../testing/in-memory-store';
import { DocumentsService } from './documents.service';

const hr: Principal = { userId: 'hr-1', tenantId: 't1', roles: ['hr'] };
const otherTenantHr: Principal = { userId: 'hr-2', tenantId: 't2', roles: ['hr'] };
const own: Principal = { userId: 'u-emp-1', tenantId: 't1', roles: ['employee'] };
const other: Principal = { userId: 'u-other', tenantId: 't1', roles: ['employee'] };

const pdfFile = (originalname: string) => {
  const buffer = Buffer.from('%PDF-1.7 body');
  return { originalname, size: buffer.length, buffer };
};

function setup() {
  const store = new InMemoryStore();
  store.seedDepartment('t1', 'design', 'Design');
  const fields = {
    fullName: 'Ana',
    dateOfBirth: null,
    workEmail: null,
    phone: null,
    jobTitle: 'Head',
    departmentId: 'design',
    managerId: null,
    startDate: '2020-01-06',
  };
  store.seedEmployee('t1', 'emp-1', fields, 'u-emp-1');
  store.seedEmployee('t1', 'emp-2', fields);
  const service = new DocumentsService(new InMemoryDocumentsRepository(store));
  return { store, service };
}

describe('DocumentsService.upload and list', () => {
  it('lists an uploaded document and audits it (AC1)', async () => {
    const { store, service } = setup();
    const doc = await service.upload(hr, 'emp-1', pdfFile('contract.pdf'), 'Contract');
    const { documents } = await service.list(hr, 'emp-1');
    expect(documents.map((d) => d.id)).toContain(doc.id);
    expect(documents[0]).toMatchObject({ documentType: 'Contract', fileName: 'contract.pdf', format: 'PDF' });
    expect(store.audit.at(-1)).toMatchObject({
      action: 'employee.document.uploaded',
      entityType: 'employee',
      entityId: 'emp-1',
      actorId: 'hr-1',
      detail: { documentId: doc.id, documentType: 'Contract', fileName: 'contract.pdf' },
    });
  });

  it('lists a document stored on any employee for HR, only within the tenant (AC2)', async () => {
    const { store, service } = setup();
    store.seedDocument('t1', 'emp-2', { fileName: 'id.jpg', documentType: 'ID' });
    expect((await service.list(hr, 'emp-2')).documents).toHaveLength(1);
    await expect(service.list(otherTenantHr, 'emp-2')).rejects.toMatchObject({ status: 404 });
  });

  it('HR gets 404 for an unknown employee', async () => {
    const { service } = setup();
    await expect(service.list(hr, 'nobody')).rejects.toMatchObject({ status: 404 });
  });

  it('lets the linked employee list their own documents without upload (AC3)', async () => {
    const { store, service } = setup();
    for (const n of ['a.pdf', 'b.pdf', 'c.pdf']) store.seedDocument('t1', 'emp-1', { fileName: n, documentType: 'Contract' });
    const res = await service.list(own, 'emp-1');
    expect(res.documents).toHaveLength(3);
    expect(res.canUpload).toBe(false);
    expect((await service.list(hr, 'emp-1')).canUpload).toBe(true);
  });

  it('refuses an employee uploading to their own record (AC5)', async () => {
    const { service } = setup();
    await expect(service.upload(own, 'emp-1', pdfFile('x.pdf'), 'ID')).rejects.toMatchObject({ status: 403 });
    expect((await service.list(hr, 'emp-1')).documents).toHaveLength(0);
  });

  it('refuses a user who is neither HR nor the owner, with the same answer for unknown ids (AC6)', async () => {
    const { store, service } = setup();
    const id = store.seedDocument('t1', 'emp-1', { fileName: 'a.pdf', documentType: 'ID' });
    await expect(service.list(other, 'emp-1')).rejects.toMatchObject({ status: 403 });
    await expect(service.content(other, 'emp-1', id)).rejects.toMatchObject({ status: 403 });
    await expect(service.list(other, 'nobody')).rejects.toMatchObject({ status: 403 });
  });

  it('refuses a disallowed file and stores nothing (AC7)', async () => {
    const { service } = setup();
    const docx = { originalname: 'notes.docx', size: 2, buffer: Buffer.from('PK') };
    await expect(service.upload(hr, 'emp-1', docx, 'Contract')).rejects.toMatchObject({ status: 422 });
    expect((await service.list(hr, 'emp-1')).documents).toHaveLength(0);
  });

  it('returns the bytes and stored content type to the owner', async () => {
    const { service } = setup();
    const doc = await service.upload(hr, 'emp-1', pdfFile('contract.pdf'), 'Contract');
    const content = await service.content(own, 'emp-1', doc.id);
    expect(content).toMatchObject({ contentType: 'application/pdf', fileName: 'contract.pdf' });
    expect(content.content.toString()).toContain('%PDF-');
    await expect(service.content(hr, 'emp-1', 'missing')).rejects.toMatchObject({ status: 404 });
  });
});
