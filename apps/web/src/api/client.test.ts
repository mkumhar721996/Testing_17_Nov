import { apiFetch, apiFetchBlob, ApiError } from './client'

afterEach(() => vi.unstubAllGlobals())

function stubFetch(status: number, body: unknown) {
  const fn = vi.fn().mockResolvedValue({
    ok: status < 400,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

describe('apiFetch', () => {
  it('prefixes /api, sends JSON and returns the parsed body', async () => {
    const fn = stubFetch(200, { ok: true })
    const out = await apiFetch('/departments', { method: 'POST', body: { name: 'Legal' } })
    expect(out).toEqual({ ok: true })
    const [url, init] = fn.mock.calls[0]
    expect(url).toBe('/api/departments')
    expect(init.method).toBe('POST')
    expect(init.body).toBe(JSON.stringify({ name: 'Legal' }))
    expect(init.headers['Content-Type']).toBe('application/json')
  })

  it('sends FormData as-is without a JSON Content-Type', async () => {
    const fn = stubFetch(201, { id: 'd1' })
    const form = new FormData()
    form.append('documentType', 'ID')
    await apiFetch('/employees/1/documents', { method: 'POST', body: form })
    const [, init] = fn.mock.calls[0]
    expect(init.body).toBe(form)
    expect(init.headers['Content-Type']).toBeUndefined()
  })

  it('returns undefined for an empty response', async () => {
    stubFetch(204, undefined)
    expect(await apiFetch('/departments/1', { method: 'DELETE' })).toBeUndefined()
  })

  it('throws ApiError with status and body on failure', async () => {
    stubFetch(422, { fieldErrors: { jobTitle: 'Required.' } })
    await expect(apiFetch('/employees', { method: 'POST', body: {} })).rejects.toMatchObject({
      status: 422,
      body: { fieldErrors: { jobTitle: 'Required.' } },
    })
    stubFetch(403, {})
    await expect(apiFetch('/employees/1')).rejects.toBeInstanceOf(ApiError)
  })
})

describe('apiFetchBlob', () => {
  it('returns the response body as a Blob', async () => {
    const blob = new Blob(['%PDF-'], { type: 'application/pdf' })
    const fn = vi.fn().mockResolvedValue({ ok: true, status: 200, blob: async () => blob })
    vi.stubGlobal('fetch', fn)
    expect(await apiFetchBlob('/employees/1/documents/2/content')).toBe(blob)
    expect(fn.mock.calls[0][0]).toBe('/api/employees/1/documents/2/content')
  })

  it('throws ApiError on a non-2xx answer', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403, blob: async () => new Blob() }))
    await expect(apiFetchBlob('/x')).rejects.toMatchObject({ status: 403 })
  })
})
