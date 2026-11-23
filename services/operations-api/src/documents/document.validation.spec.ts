import { ApiError } from '../common/api-error';
import { MAX_DOCUMENT_BYTES, SIZE_ERROR, TYPE_ERROR, validateUpload } from './document.validation';

const file = (originalname: string, buffer: Buffer) => ({ originalname, size: buffer.length, buffer });
const pdf = Buffer.from('%PDF-1.7 body');
const failure = (r: ReturnType<typeof validateUpload>) => (r.ok ? null : (r.error as ApiError));

describe('validateUpload', () => {
  it('accepts a PDF and derives the content type from the bytes (AC1)', () => {
    const r = validateUpload({ documentType: 'Contract', file: file('C:\\docs\\contract.pdf', pdf) });
    expect(r).toMatchObject({ ok: true, value: { documentType: 'Contract', fileName: 'contract.pdf', contentType: 'application/pdf' } });
  });

  it('accepts JPG and PNG by magic bytes', () => {
    const jpg = validateUpload({ documentType: 'ID', file: file('id.JPEG', Buffer.from([0xff, 0xd8, 0xff, 0xe0])) });
    const png = validateUpload({ documentType: 'ID', file: file('id.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d])) });
    expect(jpg).toMatchObject({ ok: true, value: { contentType: 'image/jpeg' } });
    expect(png).toMatchObject({ ok: true, value: { contentType: 'image/png' } });
  });

  it('refuses a .docx with 422 (AC7)', () => {
    const e = failure(validateUpload({ documentType: 'Contract', file: file('notes.docx', Buffer.from('PK')) }));
    expect(e?.getStatus()).toBe(422);
    expect(e?.code).toBe('FILE_TYPE_NOT_ALLOWED');
  });

  it('refuses a .pdf whose bytes are not a PDF (AC7)', () => {
    const e = failure(validateUpload({ documentType: 'Contract', file: file('fake.pdf', Buffer.from('MZ not a pdf')) }));
    expect(e?.getStatus()).toBe(422);
  });

  it('refuses a PDF body named .png', () => {
    expect(validateUpload({ documentType: 'Contract', file: file('x.png', pdf) }).ok).toBe(false);
  });

  it('names the allowed types (AC8)', () => {
    const e = failure(validateUpload({ documentType: 'Contract', file: file('notes.docx', Buffer.from('PK')) }));
    expect(e?.fieldErrors?.file).toBe('This file type is not allowed. Allowed types: PDF, JPG, PNG.');
    expect(TYPE_ERROR).toBe(e?.fieldErrors?.file);
  });

  it('refuses a file over the maximum with 413 (AC9)', () => {
    const big = file('scan.pdf', Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(MAX_DOCUMENT_BYTES)]));
    expect(failure(validateUpload({ documentType: 'Contract', file: big }))?.getStatus()).toBe(413);
  });

  it('accepts a file of exactly the maximum', () => {
    const edge = file('scan.pdf', Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(MAX_DOCUMENT_BYTES - 5)]));
    expect(validateUpload({ documentType: 'Contract', file: edge }).ok).toBe(true);
  });

  it('names the maximum size (AC10)', () => {
    const big = file('scan.pdf', Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(MAX_DOCUMENT_BYTES)]));
    expect(failure(validateUpload({ documentType: 'Contract', file: big }))?.fieldErrors?.file).toBe(SIZE_ERROR);
    expect(SIZE_ERROR).toBe('This file is larger than the 10 MB maximum. Choose a file of 10 MB or less.');
  });

  it('requires a file and a known document type', () => {
    expect(failure(validateUpload({ documentType: 'Contract' }))).toMatchObject({ fieldErrors: { file: expect.any(String) } });
    const e = failure(validateUpload({ documentType: 'Lunch', file: file('a.pdf', pdf) }));
    expect(e?.getStatus()).toBe(422);
    expect(e?.fieldErrors).toHaveProperty('documentType');
  });
});
