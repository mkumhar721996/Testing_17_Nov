import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ApiError } from '../api/client'
import * as documents from '../api/documents'
import { EmployeeDocuments } from './EmployeeDocuments'

vi.mock('../api/documents')
const api = vi.mocked(documents)

const doc = (n: number): documents.EmployeeDocument => ({
  id: `d${n}`,
  documentType: 'Contract',
  fileName: `contract-${n}.pdf`,
  format: 'PDF',
  uploadedAt: '2025-02-02T10:00:00.000Z',
})
const three = [doc(1), doc(2), doc(3)]

const TYPE_ERROR = 'This file type is not allowed. Allowed types: PDF, JPG, PNG.'
const SIZE_ERROR = 'This file is larger than the 10 MB maximum. Choose a file of 10 MB or less.'

beforeEach(() => {
  vi.resetAllMocks()
  api.listDocuments.mockResolvedValue({ documents: three, canUpload: true })
})

const pickFile = (name = 'notes.docx') =>
  fireEvent.change(screen.getByLabelText('File'), { target: { files: [new File(['x'], name)] } })

describe('EmployeeDocuments: HR', () => {
  it('shows loading, then the upload card and every document (AC1, AC2)', async () => {
    render(<EmployeeDocuments employeeId="e1" employeeName="Priya Shah" />)
    expect(document.querySelector('[aria-busy="true"]')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Upload a document' })).toBeInTheDocument()
    expect(screen.getByText('Allowed types: PDF, JPG, PNG. Maximum size 10 MB.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Documents for Priya Shah' })).toBeInTheDocument()
    expect(screen.getByText('contract-2.pdf')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^View / })).toHaveLength(3)
    expect(screen.getByLabelText('File')).toHaveAttribute('accept', '.pdf,.jpg,.jpeg,.png')
  })

  it('shows the empty state when there are no documents', async () => {
    api.listDocuments.mockResolvedValue({ documents: [], canUpload: true })
    render(<EmployeeDocuments employeeId="e1" employeeName="Priya Shah" />)
    expect(await screen.findByText('No documents on this record yet')).toBeInTheDocument()
  })

  it('uploads, confirms with a toast, reloads the list and clears the file (AC1)', async () => {
    api.uploadDocument.mockResolvedValue(doc(4))
    render(<EmployeeDocuments employeeId="e1" employeeName="Priya Shah" />)
    await screen.findByLabelText('File')
    fireEvent.change(screen.getByLabelText('Document type'), { target: { value: 'ID' } })
    pickFile('id.pdf')
    fireEvent.click(screen.getByRole('button', { name: 'Upload document' }))
    await waitFor(() => expect(api.uploadDocument).toHaveBeenCalledWith('e1', 'ID', expect.any(File)))
    expect(await screen.findByText('Document uploaded. It is listed under Documents for Priya Shah.')).toBeInTheDocument()
    expect(api.listDocuments).toHaveBeenCalledTimes(2)
    expect(screen.getByLabelText('File')).toHaveValue('')
  })

  it('names the allowed types when the type is refused (AC8)', async () => {
    api.uploadDocument.mockRejectedValue(new ApiError(422, { fieldErrors: { file: TYPE_ERROR } }))
    render(<EmployeeDocuments employeeId="e1" employeeName="Priya Shah" />)
    await screen.findByLabelText('File')
    pickFile()
    fireEvent.click(screen.getByRole('button', { name: 'Upload document' }))
    expect(await screen.findByText(/Allowed types: PDF, JPG, PNG\./, { selector: '.field-error' })).toBeInTheDocument()
    expect(screen.getByLabelText('File')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent('The document was not uploaded.')
    expect(screen.getByRole('alert')).toHaveTextContent('The file type is not allowed.')
    expect(screen.getByText('contract-1.pdf')).toBeInTheDocument()
  })

  it('names the maximum size when the file is too large (AC10)', async () => {
    api.uploadDocument.mockRejectedValue(new ApiError(413, { fieldErrors: { file: SIZE_ERROR } }))
    render(<EmployeeDocuments employeeId="e1" employeeName="Priya Shah" />)
    await screen.findByLabelText('File')
    pickFile('scan.pdf')
    fireEvent.click(screen.getByRole('button', { name: 'Upload document' }))
    expect(await screen.findByText(/10 MB maximum/)).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('The file is too large.')
  })

  it('asks for a file before calling the API', async () => {
    render(<EmployeeDocuments employeeId="e1" employeeName="Priya Shah" />)
    await screen.findByLabelText('File')
    fireEvent.click(screen.getByRole('button', { name: 'Upload document' }))
    expect(await screen.findByText('Choose a file to upload.')).toBeInTheDocument()
    expect(api.uploadDocument).not.toHaveBeenCalled()
  })

  it('shows "Upload refused" when the API answers 403 to an upload (AC5)', async () => {
    api.uploadDocument.mockRejectedValue(new ApiError(403, {}))
    render(<EmployeeDocuments employeeId="e1" employeeName="Priya Shah" />)
    await screen.findByLabelText('File')
    pickFile('id.pdf')
    fireEvent.click(screen.getByRole('button', { name: 'Upload document' }))
    expect(await screen.findByText('Upload refused')).toBeInTheDocument()
  })

  it('opens a document in a new tab through its blob', async () => {
    api.fetchDocumentContent.mockResolvedValue(new Blob(['%PDF-']))
    const create = vi.fn().mockReturnValue('blob:doc')
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create }))
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    render(<EmployeeDocuments employeeId="e1" employeeName="Priya Shah" />)
    fireEvent.click(await screen.findByRole('button', { name: 'View contract-2.pdf' }))
    await waitFor(() => expect(open).toHaveBeenCalledWith('blob:doc', '_blank', 'noopener'))
    expect(api.fetchDocumentContent).toHaveBeenCalledWith('e1', 'd2')
  })
})

describe('EmployeeDocuments: employee', () => {
  beforeEach(() => api.listDocuments.mockResolvedValue({ documents: three, canUpload: false }))

  it('lists their own documents (AC3)', async () => {
    render(<EmployeeDocuments employeeId="e1" />)
    expect(await screen.findByRole('heading', { name: 'My documents' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^View / })).toHaveLength(3)
  })

  it('offers no upload control (AC4)', async () => {
    render(<EmployeeDocuments employeeId="e1" />)
    await screen.findByRole('heading', { name: 'My documents' })
    expect(screen.queryByLabelText('File')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Upload document' })).not.toBeInTheDocument()
    expect(screen.getByText('Only you and HR can see these documents. To add one, ask HR.')).toBeInTheDocument()
  })
})

describe('EmployeeDocuments: failures', () => {
  it('shows no documents to someone who is not HR or the owner (AC6)', async () => {
    api.listDocuments.mockRejectedValue(new ApiError(403, {}))
    render(<EmployeeDocuments employeeId="e1" />)
    expect(await screen.findByText("You do not have access to this employee's documents")).toBeInTheDocument()
    expect(screen.queryByText(/contract-/)).not.toBeInTheDocument()
  })

  it('shows a load error for other failures', async () => {
    api.listDocuments.mockRejectedValue(new ApiError(500, {}))
    render(<EmployeeDocuments employeeId="e1" />)
    expect(await screen.findByRole('alert')).toHaveTextContent('The documents could not be loaded.Reload the page or try again in a moment.')
  })
})
