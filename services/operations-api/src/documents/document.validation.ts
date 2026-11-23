import { ApiError } from '../common/api-error';

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_TYPES = ['Contract', 'ID', 'Certificate'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const TYPE_ERROR = 'This file type is not allowed. Allowed types: PDF, JPG, PNG.';
export const SIZE_ERROR = 'This file is larger than the 10 MB maximum. Choose a file of 10 MB or less.';

const MESSAGE = 'The document was not uploaded.';

export const tooLarge = () => new ApiError(413, 'FILE_TOO_LARGE', MESSAGE, { file: SIZE_ERROR });
const notAllowed = () => new ApiError(422, 'FILE_TYPE_NOT_ALLOWED', MESSAGE, { file: TYPE_ERROR });
const invalid = (fieldErrors: Record<string, string>) => new ApiError(422, 'VALIDATION_FAILED', MESSAGE, fieldErrors);

const FORMATS = [
  { extensions: ['pdf'], contentType: 'application/pdf', magic: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  { extensions: ['jpg', 'jpeg'], contentType: 'image/jpeg', magic: [0xff, 0xd8, 0xff] },
  { extensions: ['png'], contentType: 'image/png', magic: [0x89, 0x50, 0x4e, 0x47] },
];

export type UploadInput = { documentType: unknown; file?: { originalname: string; size: number; buffer: Buffer } };

export type ValidUpload = { documentType: DocumentType; fileName: string; contentType: string; content: Buffer };

/** Type is decided by extension and magic bytes together; the client's own content type is never trusted. */
export function validateUpload(input: UploadInput): { ok: true; value: ValidUpload } | { ok: false; error: ApiError } {
  const errors: Record<string, string> = {};
  const documentType = DOCUMENT_TYPES.find((t) => t === input.documentType);
  if (!documentType) errors.documentType = 'Choose a document type from the list.';
  if (!input.file) errors.file = 'Choose a file to upload.';
  if (Object.keys(errors).length || !input.file || !documentType) return { ok: false, error: invalid(errors) };

  const { file } = input;
  if (file.size > MAX_DOCUMENT_BYTES || file.buffer.length > MAX_DOCUMENT_BYTES) return { ok: false, error: tooLarge() };

  const fileName = file.originalname.split(/[\\/]/).pop()!.trim();
  const extension = fileName.includes('.') ? fileName.split('.').pop()!.toLowerCase() : '';
  const format = FORMATS.find((f) => f.extensions.includes(extension));
  if (!format || !format.magic.every((byte, i) => file.buffer[i] === byte)) return { ok: false, error: notAllowed() };

  return { ok: true, value: { documentType, fileName, contentType: format.contentType, content: file.buffer } };
}
