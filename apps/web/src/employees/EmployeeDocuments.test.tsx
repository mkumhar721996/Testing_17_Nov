import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ApiError } from '../api/client'
import * as documents from '../api/documents'
import { EmployeeDocuments } from './EmployeeDocuments'

vi.mock('../api/documents')
const api = vi.mocked(documents)

const TYPE_ERROR = 'This file type is not allowed. Allowed types: PDF, JPG, PNG.'
const SIZE_ERROR = 'This file is larger than the 10 MB maximum. Choose a file of 10 MB or less.'

const three: documents.EmployeeDocument[] = [
  { id: 'd1', documentType: 'Contract', fileName: 'Employment contract', format: 'PDF', uploadedAt: '2025-02-02T10:00:00.000Z' },
  { id: 'd2', documentType: 'ID', fileName: 'Passport copy', format: 'JPG', uploadedAt: '2025-02-03T10:00:00.000Z' },
  { id: 'd3', documentType: 'Certificate', fileName: 'First-aid certificate', format: 'PDF', uploadedAt: '2025-03-14T10:00:00.000Z' },
]

beforeEach(() => {
  vi.resetAllMocks()
  api.listDocuments.mockResolvedValue({ documents: three, canUpload: true })
})

const chooseFile = (name: string) =>
  fireEvent.change(screen.getByLabelText('File'), { target: { files: [new File(['x'], name)] } })

describe('EmployeeDocuments: HR', () => {
  it('shows loading, then the upload card and every document (AC2)', async () => {
    render(<EmployeeDocuments employeeId="e1" employeeName="Priya Raman" />)
    expect(document.querySelector('[aria-busy="true"]')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Upload a document' })).toBeInTheDocument()
    expect(screen.getByText('Allowed types: PDF, JPG, PNG. Maximum size 10 MB.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Documents for Priya Raman' })).toBeInTheDocument()
    expect(screen.getByText('PDF, uploaded 2 Feb 2025')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'View Passport copy' })).toBeInTheDocument()
    expect(screen.getByLabelText('File')).toHaveAttribute('accept', '.pdf,.jpg,.jpeg,.png')
  })

  it('invites the first upload when there are no documents', async () => {
    api.listDocuments.mockResolvedValue({ documents: [], canUpload: true })
    render(<EmployeeDocuments employeeId="e1" />)
    expect(await screen.findByText('No documents on this record yet')).toBeInTheDocument()
  })

  it('uploads, reloads the list, confirms and clears the file (AC1)', async () => {
    api.listDocuments.mockResolvedValueOnce({ documents: [], canUpload: true })
    api.uploadDocument.mockResolvedValue(three[0])
    render(<EmployeeDocuments employeeId="e1" employeeName="Priya Raman" />)
    await screen.findByLabelText('File')
    chooseFile('contract.pdf')
    fireEvent.change(screen.getByLabelText('Document type'), { target: { value: 'ID' } })
    api.listDocuments.mockResolvedValue({ documents: three, canUpload: true })
    fireEvent.click(screen.getByRole('button', { name: 'Upload document' }))
    expect(await screen.findByText('Document uploaded. It is listed under Documents for Priya Raman.')).toBeInTheDocument()
    expect(api.uploadDocument).toHaveBeenCalledWith('e1', 'ID', expect.objectContaining({ name: 'contract.pdf' }))
    expect(await screen.findByRole('button', { name: 'View Employment contract' })).toBeInTheDocument()
    expect((screen.getByLabelText('File') as HTMLInputElement).value).toBe('')
  })

  it('asks for a file before uploading', async () => {
    render(<EmployeeDocuments employeeId="e1" />)
    await screen.findByLabelText('File')
    fireEvent.click(screen.getByRole('button', { name: 'Upload document' }))
    expect(api.uploadDocument).not.toHaveBeenCalled()
    expect(screen.getByLabelText('File')).toHaveAttribute('aria-invalid', 'true')
  })

  it('names the allowed types when the type is refused (AC8)', async () => {
    api.uploadDocument.mockRejectedValue(new ApiError(422, { fieldErrors: { file: TYPE_ERROR } }))
    render(<EmployeeDocuments employeeId="e1" />)
    await screen.findByLabelText('File')
    chooseFile('notes.docx')
    fireEvent.click(screen.getByRole('button', { name: 'Upload document' }))
    expect(await screen.findByText(TYPE_ERROR)).toBeInTheDocument()
    expect(screen.getByText(/Allowed types: PDF, JPG, PNG\./)).toHaveClass('field-error')
    expect(screen.getByLabelText('File')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent('The document was not uploaded.')
    expect(screen.getByRole('alert')).toHaveTextContent('The file type is not allowed.')
    expect(screen.getByRole('button', { name: 'View Passport copy' })).toBeInTheDocument()
  })

  it('names the maximum size when the file is too large (AC10)', async () => {
    api.uploadDocument.mockRejectedValue(new ApiError(413, { fieldErrors: { file: SIZE_ERROR } }))
    render(<EmployeeDocuments employeeId="e1" />)
    await screen.findByLabelText('File')
    chooseFile('scan.pdf')
    fireEvent.click(screen.getByRole('button', { name: 'Upload document' }))
    expect(await screen.findByText(/10 MB maximum/)).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('The file is too large.')
  })

  it('opens a document through its fetched content', async () => {
    api.fetchDocumentContent.mockResolvedValue(new Blob(['%PDF-']))
    const create = vi.fn().mockReturnValue('blob:doc')
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() }))
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    render(<EmployeeDocuments employeeId="e1" />)
    fireEvent.click(await screen.findByRole('button', { name: 'View Passport copy' }))
    await waitFor(() => expect(open).toHaveBeenCalledWith('blob:doc', '_blank', 'noopener'))
    expect(api.fetchDocumentContent).toHaveBeenCalledWith('e1', 'd2')
  })
})

describe('EmployeeDocuments: employee', () => {
  it('lists their own documents with no upload control (AC3, AC4)', async () => {
    api.listDocuments.mockResolvedValue({ documents: three, canUpload: false })
    render(<EmployeeDocuments employeeId="e1" />)
    expect(await screen.findByRole('heading', { name: 'My documents' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^View / })).toHaveLength(3)
    expect(screen.queryByLabelText('File')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Upload document' })).not.toBeInTheDocument()
    expect(screen.getByText('Only you and HR can see these documents. To add one, ask HR.')).toBeInTheDocument()
  })

  it('says the upload was refused when the API answers 403 (AC5)', async () => {
    api.uploadDocument.mockRejectedValue(new ApiError(403, {}))
    render(<EmployeeDocuments employeeId="e1" />)
    await screen.findByLabelText('File')
    chooseFile('id.pdf')
    fireEvent.click(screen.getByRole('button', { name: 'Upload document' }))
    expect(await screen.findByText('Upload refused')).toBeInTheDocument()
    expect(screen.getByText('You cannot add documents to your own record. Ask HR to upload them.')).toBeInTheDocument()
  })
})

describe('EmployeeDocuments: refused and failing loads', () => {
  it('shows no documents to someone who is neither HR nor the employee (AC6)', async () => {
    api.listDocuments.mockRejectedValue(new ApiError(403, {}))
    render(<EmployeeDocuments employeeId="e1" />)
    expect(await screen.findByText("You do not have access to this employee's documents")).toBeInTheDocument()
    expect(screen.queryByText('Passport copy')).not.toBeInTheDocument()
  })

  it('shows a retryable error for other failures', async () => {
    api.listDocuments.mockRejectedValue(new ApiError(500, {}))
    render(<EmployeeDocuments employeeId="e1" />)
    expect(await screen.findByText('The documents could not be loaded.')).toBeInTheDocument()
  })
})
