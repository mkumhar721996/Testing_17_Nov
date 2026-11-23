import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiError } from '../api/client'
import { fetchDocumentContent, listDocuments, uploadDocument, type EmployeeDocument } from '../api/documents'
import { Toast } from '../components/Toast'

const DOCUMENT_TYPES = ['Contract', 'ID', 'Certificate'] as const
const OBJECT_URL_LIFETIME_MS = 60_000

type Load = 'loading' | 'ready' | 'forbidden' | 'error'
type UploadProblem = { kind: 'invalid'; headline: string; fileError: string } | { kind: 'refused' }

const uploadedOn = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

function problemFrom(err: unknown): UploadProblem | null {
  if (!(err instanceof ApiError)) return null
  if (err.status === 403) return { kind: 'refused' }
  const fileError = (err.body as { fieldErrors?: { file?: string } } | undefined)?.fieldErrors?.file
  if (!fileError) return null
  return { kind: 'invalid', headline: err.status === 413 ? 'The file is too large.' : 'The file type is not allowed.', fileError }
}

export function EmployeeDocuments({ employeeId, employeeName }: { employeeId: string; employeeName?: string }) {
  const [load, setLoad] = useState<Load>('loading')
  const [documents, setDocuments] = useState<EmployeeDocument[]>([])
  const [canUpload, setCanUpload] = useState(false)
  const [documentType, setDocumentType] = useState<string>(DOCUMENT_TYPES[0])
  const [fileRequired, setFileRequired] = useState(false)
  const [problem, setProblem] = useState<UploadProblem | null>(null)
  const [uploading, setUploading] = useState(false)
  const [openFailed, setOpenFailed] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const clearToast = useCallback(() => setToast(null), [])
  const fileInput = useRef<HTMLInputElement>(null)

  const reload = useCallback(
    () =>
      listDocuments(employeeId).then(
        (res) => {
          setDocuments(res.documents)
          setCanUpload(res.canUpload)
          setLoad('ready')
        },
        (err) => setLoad(err instanceof ApiError && err.status === 403 ? 'forbidden' : 'error'),
      ),
    [employeeId],
  )

  useEffect(() => {
    setLoad('loading')
    reload()
  }, [reload])

  async function submit(e: FormEvent) {
    e.preventDefault()
    const file = fileInput.current?.files?.[0]
    setProblem(null)
    if (!file) {
      setFileRequired(true)
      return
    }
    setFileRequired(false)
    setUploading(true)
    try {
      await uploadDocument(employeeId, documentType, file)
      if (fileInput.current) fileInput.current.value = ''
      setToast(`Document uploaded. It is listed under Documents for ${employeeName ?? 'this employee'}.`)
      await reload()
    } catch (err) {
      const found = problemFrom(err)
      if (found) setProblem(found)
      else setToast('The document was not uploaded. Try again.')
    } finally {
      setUploading(false)
    }
  }

  async function view(doc: EmployeeDocument) {
    setOpenFailed(false)
    try {
      const url = URL.createObjectURL(await fetchDocumentContent(employeeId, doc.id))
      window.open(url, '_blank', 'noopener')
      setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_LIFETIME_MS)
    } catch {
      setOpenFailed(true)
    }
  }

  if (load === 'loading') {
    return (
      <div className="card" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="skeleton skeleton-line" />
        ))}
      </div>
    )
  }

  if (load === 'forbidden') {
    return (
      <div className="empty-state" role="alert">
        <h3>You do not have access to this employee's documents</h3>
        <p>Only HR and the employee can see them. Ask someone in HR if you need a document.</p>
      </div>
    )
  }

  if (load === 'error') {
    return (
      <div className="alert alert-danger" role="alert">
        <div className="alert-title">The documents could not be loaded.</div>
        Reload the page or try again in a moment.
      </div>
    )
  }

  const fileError = problem?.kind === 'invalid' ? problem.fileError : fileRequired ? 'Choose a file to upload.' : undefined

  return (
    <div className="stack">
      {canUpload && (
        <form className="card stack" onSubmit={submit} noValidate>
          <h2 className="section-title">Upload a document</h2>
          <p className="lead">Allowed types: PDF, JPG, PNG. Maximum size 10 MB.</p>
          {problem?.kind === 'invalid' && (
            <div className="alert alert-danger" role="alert">
              <div className="alert-title">The document was not uploaded.</div>
              {problem.headline}
            </div>
          )}
          {problem?.kind === 'refused' && (
            <div className="alert alert-warning" role="alert">
              <div className="alert-title">Upload refused</div>
              You cannot add documents to your own record. Ask HR to upload them.
            </div>
          )}
          <div className="grid grid-2">
            <div className="field">
              <label htmlFor="document-type">Document type</label>
              <select id="document-type" className="select" value={documentType} onChange={(e) => setDocumentType(e.target.value)}>
                {DOCUMENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="document-file">File</label>
              <input
                id="document-file"
                ref={fileInput}
                type="file"
                accept=".pdf,.jpg,.jpeg,.png"
                className={fileError ? 'input is-invalid' : 'input'}
                {...(fileError ? { 'aria-invalid': true, 'aria-describedby': 'document-file-err' } : {})}
              />
              {fileError && (
                <span className="field-error" id="document-file-err">
                  {fileError}
                </span>
              )}
            </div>
          </div>
          <div className="actions-end">
            <button type="submit" className="btn btn-primary" disabled={uploading}>
              Upload document
            </button>
          </div>
        </form>
      )}

      <section className="stack">
        <h2 className="section-title">{canUpload ? `Documents for ${employeeName ?? 'this employee'}` : 'My documents'}</h2>
        {openFailed && (
          <div className="alert alert-danger" role="alert">
            <div className="alert-title">The document could not be opened.</div>
            Try again in a moment.
          </div>
        )}
        {documents.length === 0 ? (
          <div className="empty-state">
            <h3>No documents on this record yet</h3>
            {canUpload && <p>Choose a document type and file above to add the first contract, ID or certificate.</p>}
          </div>
        ) : (
          <ul className="row-list">
            {documents.map((d) => (
              <li key={d.id} className="cluster cluster-between">
                <div className="doc-main">
                  <strong>{d.fileName}</strong> <span className="badge badge-neutral">{d.documentType}</span>
                  <span className="doc-meta">
                    {d.format}, uploaded {uploadedOn(d.uploadedAt)}
                  </span>
                </div>
                <button type="button" className="btn btn-secondary" aria-label={`View ${d.fileName}`} onClick={() => view(d)}>
                  View
                </button>
              </li>
            ))}
          </ul>
        )}
        {!canUpload && <p className="lead">Only you and HR can see these documents. To add one, ask HR.</p>}
      </section>
      {toast && <Toast message={toast} onDone={clearToast} />}
    </div>
  )
}
