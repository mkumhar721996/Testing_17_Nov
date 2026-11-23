import { inlineDisposition } from './content-disposition';

describe('inlineDisposition', () => {
  it('percent-encodes the characters RFC 5987 does not allow in filename*', () => {
    const header = inlineDisposition("it's (a) *file*.pdf");
    expect(header).toBe("inline; filename*=UTF-8''it%27s%20%28a%29%20%2Afile%2A.pdf");
    expect(header.slice('inline; filename*=UTF-8\'\''.length)).not.toMatch(/['()*]/);
  });

  it('encodes non-ASCII names as UTF-8', () => {
    expect(inlineDisposition('résumé.pdf')).toBe("inline; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf");
  });
});
