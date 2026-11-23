import { ApiError } from '../common/api-error';
import { MAX_DOCUMENT_BYTES, SIZE_ERROR, TYPE_ERROR, validateUpload } from './document.validation';

const PDF = Buffer.from('%PDF-1.7 body');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
const file = (originalname: string, buffer: Buffer) => ({ originalname, size: buffer.length, buffer });

describe('validateUpload', () => {
  it('accepts a PDF and stores the sniffed content type', () => {
    const r = validateUpload({ documentType: 'Contract', file: file('contract.pdf', PDF) });
    expect(r).toMatchObject({ ok: true, value: { documentType: 'Contract', fileName: 'contract.pdf', contentType: 'application/pdf' } });
  });

  it('accepts JPG, JPEG and PNG by extension and magic bytes', () => {
    const type = (name: string, b: Buffer) => {
      const r = validateUpload({ documentType: 'ID', file: file(name, b) });
      return r.ok ? r.value.contentType : null;
    };
    expect(type('id.jpg', JPG)).toBe('image/jpeg');
    expect(type('id.JPEG', JPG)).toBe('image/jpeg');
    expect(type('scan.png', PNG)).toBe('image/png');
  });

  it('refuses a .docx with a 422 naming the allowed types (AC7, AC8)', () => {
    const r = validateUpload({ documentType: 'Contract', file: file('notes.docx', Buffer.from('PK')) });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toBeInstanceOf(ApiError);
    expect(r.error.getStatus()).toBe(422);
    expect(r.error.code).toBe('FILE_TYPE_NOT_ALLOWED');
    expect(r.error.fieldErrors?.file).toBe('This file type is not allowed. Allowed types: PDF, JPG, PNG.');
    expect(r.error.fieldErrors?.file).toBe(TYPE_ERROR);
  });

  it('refuses a .pdf whose bytes are not a PDF, and a .png holding JPEG bytes', () => {
    expect(validateUpload({ documentType: 'ID', file: file('a.pdf', Buffer.from('hello')) }).ok).toBe(false);
    expect(validateUpload({ documentType: 'ID', file: file('a.png', JPG) }).ok).toBe(false);
  });

  it('refuses a file over the maximum with a 413 naming the size (AC9, AC10)', () => {
    const big = file('scan.pdf', Buffer.concat([PDF, Buffer.alloc(MAX_DOCUMENT_BYTES)]));
    const r = validateUpload({ documentType: 'Contract', file: big });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.getStatus()).toBe(413);
    expect(r.error.code).toBe('FILE_TOO_LARGE');
    expect(r.error.fieldErrors?.file).toBe('This file is larger than the 10 MB maximum. Choose a file of 10 MB or less.');
    expect(r.error.fieldErrors?.file).toBe(SIZE_ERROR);
  });

  it('accepts a file of exactly the maximum', () => {
    const exact = Buffer.concat([PDF, Buffer.alloc(MAX_DOCUMENT_BYTES - PDF.length)]);
    expect(validateUpload({ documentType: 'Contract', file: file('a.pdf', exact) }).ok).toBe(true);
  });

  it('requires a file and a known document type', () => {
    const noFile = validateUpload({ documentType: 'Contract' });
    expect(!noFile.ok && noFile.error.getStatus()).toBe(422);
    expect(!noFile.ok && noFile.error.fieldErrors).toHaveProperty('file');
    const badType = validateUpload({ documentType: 'Passport', file: file('a.pdf', PDF) });
    expect(!badType.ok && badType.error.fieldErrors).toHaveProperty('documentType');
  });

  it('strips any path from the file name', () => {
    const r = validateUpload({ documentType: 'ID', file: file('..\\..\\etc/passwd/id.pdf', PDF) });
    expect(r.ok && r.value.fileName).toBe('id.pdf');
  });
});
