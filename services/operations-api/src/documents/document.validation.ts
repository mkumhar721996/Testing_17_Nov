import { ApiError } from '../common/api-error';

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const ALLOWED_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png'] as const;
export const DOCUMENT_TYPES = ['Contract', 'ID', 'Certificate'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const TYPE_ERROR = 'This file type is not allowed. Allowed types: PDF, JPG, PNG.';
export const SIZE_ERROR = 'This file is larger than the 10 MB maximum. Choose a file of 10 MB or less.';

const NOT_UPLOADED = 'The document was not uploaded.';

export const tooLarge = () => new ApiError(413, 'FILE_TOO_LARGE', NOT_UPLOADED, { file: SIZE_ERROR });

const startsWith = (b: Buffer, magic: number[]) => magic.every((byte, i) => b[i] === byte);

/** The format the bytes really are, or null; the extension and the bytes must agree. */
function sniff(extension: string, b: Buffer): { contentType: string } | null {
  if (extension === 'pdf' && startsWith(b, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { contentType: 'application/pdf' };
  if ((extension === 'jpg' || extension === 'jpeg') && startsWith(b, [0xff, 0xd8, 0xff])) return { contentType: 'image/jpeg' };
  if (extension === 'png' && startsWith(b, [0x89, 0x50, 0x4e, 0x47])) return { contentType: 'image/png' };
  return null;
}

export type UploadInput = { documentType: unknown; file?: { originalname: string; size: number; buffer: Buffer } };

export type UploadResult =
  | { ok: true; value: { documentType: DocumentType; fileName: string; contentType: string; content: Buffer } }
  | { ok: false; error: ApiError };

const invalid = (fieldErrors: Record<string, string>): UploadResult => ({
  ok: false,
  error: new ApiError(422, 'VALIDATION_FAILED', NOT_UPLOADED, fieldErrors),
});

export function validateUpload(input: UploadInput): UploadResult {
  const { file } = input;
  if (!DOCUMENT_TYPES.includes(input.documentType as DocumentType)) {
    return invalid({ documentType: 'Choose a document type from the list.' });
  }
  if (!file) return invalid({ file: 'Choose a file to upload.' });
  if (file.size > MAX_DOCUMENT_BYTES) return { ok: false, error: tooLarge() };

  const fileName = file.originalname.split(/[\\/]/).pop()!.trim();
  const extension = fileName.includes('.') ? fileName.split('.').pop()!.toLowerCase() : '';
  const sniffed = (ALLOWED_EXTENSIONS as readonly string[]).includes(extension) ? sniff(extension, file.buffer) : null;
  if (!sniffed) {
    return { ok: false, error: new ApiError(422, 'FILE_TYPE_NOT_ALLOWED', NOT_UPLOADED, { file: TYPE_ERROR }) };
  }
  return { ok: true, value: { documentType: input.documentType as DocumentType, fileName, contentType: sniffed.contentType, content: file.buffer } };
}
