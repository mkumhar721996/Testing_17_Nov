import { apiFetch, apiFetchBlob } from './client'

export type EmployeeDocument = {
  id: string
  documentType: 'Contract' | 'ID' | 'Certificate'
  fileName: string
  format: 'PDF' | 'JPG' | 'PNG'
  uploadedAt: string
}

export const listDocuments = (employeeId: string) =>
  apiFetch<{ documents: EmployeeDocument[]; canUpload: boolean }>(`/employees/${employeeId}/documents`)

export function uploadDocument(employeeId: string, documentType: string, file: File) {
  const form = new FormData()
  form.append('documentType', documentType)
  form.append('file', file)
  return apiFetch<EmployeeDocument>(`/employees/${employeeId}/documents`, { method: 'POST', body: form })
}

export const fetchDocumentContent = (employeeId: string, id: string) =>
  apiFetchBlob(`/employees/${employeeId}/documents/${id}/content`)
