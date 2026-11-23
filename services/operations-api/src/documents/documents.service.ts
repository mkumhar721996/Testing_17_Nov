import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { HR_ROLE, type Principal } from '../auth/principal';
import { notFound } from '../common/api-error';
import { validateUpload, type UploadInput } from './document.validation';
import { DocumentsRepository, type DocumentContent, type DocumentSummary } from './documents.repository';

const isHr = (p: Principal) => p.roles.includes(HR_ROLE);

/** A malformed id (pg 22P02) names nothing in the tenant. */
const isMalformedId = (err: unknown) => typeof err === 'object' && err !== null && (err as { code?: string }).code === '22P02';

@Injectable()
export class DocumentsService {
  constructor(@Inject(DocumentsRepository) private readonly repo: DocumentsRepository) {}

  async list(p: Principal, employeeId: string): Promise<{ documents: DocumentSummary[]; canUpload: boolean }> {
    await this.assertCanRead(p, employeeId);
    return { documents: await this.repo.list(p.tenantId, employeeId), canUpload: isHr(p) };
  }

  async content(p: Principal, employeeId: string, id: string): Promise<DocumentContent> {
    await this.assertCanRead(p, employeeId);
    const doc = await this.repo.content(p.tenantId, employeeId, id).catch((err) => {
      if (isMalformedId(err)) return null;
      throw err;
    });
    if (!doc) throw notFound('Document');
    return doc;
  }

  async upload(p: Principal, employeeId: string, file: UploadInput['file'], documentType: unknown): Promise<DocumentSummary> {
    if (!isHr(p)) throw new ForbiddenException();
    await this.assertCanRead(p, employeeId);
    const r = validateUpload({ documentType, file });
    if (!r.ok) throw r.error;
    return this.repo.transaction(async (tx) => {
      const id = randomUUID();
      const doc = await tx.insert(p.tenantId, employeeId, id, r.value, p.userId);
      await tx.audit({
        tenantId: p.tenantId,
        actorId: p.userId,
        action: 'employee.document.uploaded',
        entityType: 'employee',
        entityId: employeeId,
        detail: { documentId: id, documentType: r.value.documentType, fileName: r.value.fileName },
      });
      return doc;
    });
  }

  /**
   * HR, or the employee the record is linked to. Anyone else gets the same 403 whether or not the
   * employee exists, so ids cannot be probed; HR on an unknown employee gets 404.
   */
  private async assertCanRead(p: Principal, employeeId: string): Promise<void> {
    const owner = await this.repo.employeeOwner(p.tenantId, employeeId).catch((err) => {
      if (isMalformedId(err)) return null;
      throw err;
    });
    if (isHr(p)) {
      if (!owner) throw notFound('Employee');
      return;
    }
    if (!owner || owner.userId !== p.userId) throw new ForbiddenException();
  }
}
