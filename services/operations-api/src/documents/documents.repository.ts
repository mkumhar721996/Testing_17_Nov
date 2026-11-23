import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { insertAudit, type AuditEntry } from '../audit/audit.repository';
import { PG_POOL } from '../database/database.module';
import type { DocumentType } from './document.validation';

export type DocumentFormat = 'PDF' | 'JPG' | 'PNG';

export type DocumentSummary = {
  id: string;
  documentType: DocumentType;
  fileName: string;
  format: DocumentFormat;
  uploadedAt: string;
};

export type DocumentContent = { fileName: string; contentType: string; content: Buffer };

export type NewDocument = {
  id: string;
  documentType: DocumentType;
  fileName: string;
  contentType: string;
  content: Buffer;
  uploadedBy: string;
};

/** The document write that must succeed or fail together with its audit entry. */
export interface DocumentsTx {
  insert(tenantId: string, employeeId: string, doc: NewDocument): Promise<DocumentSummary>;
  audit(entry: AuditEntry): Promise<void>;
}

export abstract class DocumentsRepository {
  /** The employee's linked sign-in identity; null when there is no such employee in the tenant. */
  abstract employeeOwner(tenantId: string, employeeId: string): Promise<{ userId: string | null } | null>;
  abstract list(tenantId: string, employeeId: string): Promise<DocumentSummary[]>;
  abstract content(tenantId: string, employeeId: string, id: string): Promise<DocumentContent | null>;
  abstract transaction<T>(work: (tx: DocumentsTx) => Promise<T>): Promise<T>;
}

const FORMATS: Record<string, DocumentFormat> = { 'application/pdf': 'PDF', 'image/jpeg': 'JPG', 'image/png': 'PNG' };

export const formatOf = (contentType: string): DocumentFormat => FORMATS[contentType];

const SUMMARY_COLUMNS = 'id, document_type, file_name, content_type, uploaded_at';

function toSummary(row: { id: string; document_type: DocumentType; file_name: string; content_type: string; uploaded_at: Date }): DocumentSummary {
  return {
    id: row.id,
    documentType: row.document_type,
    fileName: row.file_name,
    format: formatOf(row.content_type),
    uploadedAt: row.uploaded_at.toISOString(),
  };
}

/** A reference that is not even a well-formed uuid (pg 22P02) does not exist. */
const isBadId = (err: unknown) => typeof err === 'object' && err !== null && (err as { code?: string }).code === '22P02';

function pgTx(client: PoolClient): DocumentsTx {
  return {
    async insert(tenantId, employeeId, d) {
      const res = await client.query(
        `insert into employee_documents (id, tenant_id, employee_id, document_type, file_name, content_type, size_bytes, content, uploaded_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         returning ${SUMMARY_COLUMNS}`,
        [d.id, tenantId, employeeId, d.documentType, d.fileName, d.contentType, d.content.length, d.content, d.uploadedBy],
      );
      return toSummary(res.rows[0]);
    },
    audit: (entry) => insertAudit(client, entry),
  };
}

@Injectable()
export class PgDocumentsRepository extends DocumentsRepository {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {
    super();
  }

  async employeeOwner(tenantId: string, employeeId: string) {
    try {
      const res = await this.pool.query('select user_id from employees where tenant_id = $1 and id = $2', [tenantId, employeeId]);
      return res.rows[0] ? { userId: res.rows[0].user_id as string | null } : null;
    } catch (err) {
      if (isBadId(err)) return null;
      throw err;
    }
  }

  async list(tenantId: string, employeeId: string) {
    const res = await this.pool.query(
      `select ${SUMMARY_COLUMNS} from employee_documents where tenant_id = $1 and employee_id = $2 order by uploaded_at, id`,
      [tenantId, employeeId],
    );
    return res.rows.map(toSummary);
  }

  async content(tenantId: string, employeeId: string, id: string) {
    try {
      const res = await this.pool.query(
        'select file_name, content_type, content from employee_documents where tenant_id = $1 and employee_id = $2 and id = $3',
        [tenantId, employeeId, id],
      );
      const row = res.rows[0];
      return row ? { fileName: row.file_name, contentType: row.content_type, content: row.content } : null;
    } catch (err) {
      if (isBadId(err)) return null;
      throw err;
    }
  }

  async transaction<T>(work: (tx: DocumentsTx) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      const result = await work(pgTx(client));
      await client.query('commit');
      return result;
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
  }
}
