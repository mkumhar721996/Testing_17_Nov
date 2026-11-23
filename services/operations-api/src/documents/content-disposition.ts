/** RFC 5987 attr-char excludes `'()*`, which encodeURIComponent leaves as-is. */
const rfc5987 = (value: string) =>
  encodeURIComponent(value).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export const inlineDisposition = (fileName: string) => `inline; filename*=UTF-8''${rfc5987(fileName)}`;
