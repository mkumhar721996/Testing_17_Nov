import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '../api/client'
import { fetchDocumentContent, listDocuments, uploadDocument, type EmployeeDocument } from '../api/documents'
import { Toast } from '../components/Toast'

const DOCUMENT_TYPES = ['Contract', 'ID', 'Certificate'] as const
const ALLOWED_TYPES_HINT = 'Allowed types: PDF, JPG, PNG. Maximum size 10 MB.'
const REVOKE_AFTER_MS = 60_000

type Load = 'loading' | 'ready' | 'forbidden' | 'error'
type UploadProblem = { kind: 'refused' } | { kind: 'invalid'; headline: string; fileError: string }
type Props = { employeeId: string; employeeName?: string }

const uploadedOn = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

function problemFrom(err: unknown): UploadProblem {
  if (err instanceof ApiError && err.status === 403) return { kind: 'refused' }
  const fileError = (err as { body?: { fieldErrors?: { file?: string } } }).body?.fieldErrors?.file
  const tooLarge = err instanceof ApiError && err.status === 413
  return {
    kind: 'invalid',
    headline: tooLarge ? 'The file is too large.' : fileError ? 'The file type is not allowed.' : 'Try again in a moment.',
    fileError: fileError ?? 'The document could not be uploaded.',
  }
}

function DocumentList({ documents, onView }: { documents: EmployeeDocument[]; onView: (doc: EmployeeDocument) => void }) {
  return (
    <ul className="row-list">
      {documents.map((doc) => (
        <li key={doc.id} className="cluster cluster-between">
          <div className="doc-main">
            <strong>{doc.fileName}</strong> <span className="badge badge-neutral">{doc.documentType}</span>
            <span className="doc-meta">
              {doc.format}, uploaded {uploadedOn(doc.uploadedAt)}
            </span>
          </div>
          <button type="button" className="btn btn-secondary" aria-label={`View ${doc.fileName}`} onClick={() => onView(doc)}>
            View
          </button>
        </li>
      ))}
    </ul>
  )
}

/** The Documents tab of an employee record: HR uploads and sees all, the employee sees their own. */
export function EmployeeDocuments({ employeeId, employeeName }: Props) {
  const [load, setLoad] = useState<Load>('loading')
  const [documents, setDocuments] = useState<EmployeeDocument[]>([])
  const [canUpload, setCanUpload] = useState(false)
  const [documentType, setDocumentType] = useState<string>(DOCUMENT_TYPES[0])
  const [problem, setProblem] = useState<UploadProblem | null>(null)
  const [uploading, setUploading] = useState(false)
  const [viewFailed, setViewFailed] = useState(false)
  const [fileKey, setFileKey] = useState(0)
  const [toast, setToast] = useState<string | null>(null)
  const clearToast = useCallback(() => setToast(null), [])
  const fileInput = useRef<HTMLInputElement>(null)

  const reload = useCallback(async () => {
    const res = await listDocuments(employeeId)
    setDocuments(res.documents)
    setCanUpload(res.canUpload)
  }, [employeeId])

  useEffect(() => {
    setLoad('loading')
    reload().then(
      () => setLoad('ready'),
      (err) => setLoad(err instanceof ApiError && err.status === 403 ? 'forbidden' : 'error'),
    )
  }, [reload])

  async function submit() {
    const file = fileInput.current?.files?.[0]
    if (!file) {
      setProblem({ kind: 'invalid', headline: 'No file was chosen.', fileError: 'Choose a file to upload.' })
      return
    }
    setProblem(null)
    setUploading(true)
    try {
      await uploadDocument(employeeId, documentType, file)
      await reload()
      setFileKey((k) => k + 1)
      setToast(`Document uploaded. It is listed under Documents${employeeName ? ` for ${employeeName}` : ''}.`)
    } catch (err) {
      setProblem(problemFrom(err))
    } finally {
      setUploading(false)
    }
  }

  async function view(doc: EmployeeDocument) {
    setViewFailed(false)
    try {
      const url = URL.createObjectURL(await fetchDocumentContent(employeeId, doc.id))
      window.open(url, '_blank', 'noopener')
      setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS)
    } catch {
      setViewFailed(true)
    }
  }

  if (load === 'loading') {
    return (
      <div className="stack" aria-busy="true">
        <div className="card">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton skeleton-line" />
          ))}
        </div>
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

  const invalid = problem?.kind === 'invalid'
  return (
    <div className="stack">
      {problem?.kind === 'refused' && (
        <div className="alert alert-warning" role="alert">
          <div className="alert-title">Upload refused</div>
          You cannot add documents to your own record. Ask HR to upload them.
        </div>
      )}
      {viewFailed && (
        <div className="alert alert-danger" role="alert">
          <div className="alert-title">The document could not be opened.</div>
          Try again in a moment.
        </div>
      )}
      {canUpload && (
        <section className="card">
          <h2 className="section-title">Upload a document</h2>
          {invalid ? (
            <div className="alert alert-danger" role="alert">
              <div className="alert-title">The document was not uploaded.</div>
              {problem.headline}
            </div>
          ) : (
            <p className="lead">{ALLOWED_TYPES_HINT}</p>
          )}
          <div className="grid grid-2" style={{ marginTop: 'var(--space-3)' }}>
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
                key={fileKey}
                ref={fileInput}
                id="document-file"
                type="file"
                accept=".pdf,.jpg,.jpeg,.png"
                className={invalid ? 'input is-invalid' : 'input'}
                {...(invalid ? { 'aria-invalid': true, 'aria-describedby': 'document-file-error' } : {})}
              />
              {invalid && (
                <span className="field-error" id="document-file-error">
                  {problem.fileError}
                </span>
              )}
            </div>
          </div>
          <div className="actions-end" style={{ marginTop: 'var(--space-3)' }}>
            <button type="button" className="btn btn-primary" disabled={uploading} onClick={submit}>
              Upload document
            </button>
          </div>
        </section>
      )}
      <h2 className="section-title">{canUpload ? `Documents for ${employeeName ?? 'this employee'}` : 'My documents'}</h2>
      {documents.length > 0 ? (
        <DocumentList documents={documents} onView={view} />
      ) : (
        <div className="empty-state">
          <h3>No documents on this record yet</h3>
          <p>
            {canUpload
              ? 'Choose a document type and file above to add the first contract, ID or certificate.'
              : 'HR can add your contract, ID or certificates.'}
          </p>
        </div>
      )}
      {!canUpload && <p className="lead">Only you and HR can see these documents. To add one, ask HR.</p>}
      {toast && <Toast message={toast} onDone={clearToast} />}
    </div>
  )
}
