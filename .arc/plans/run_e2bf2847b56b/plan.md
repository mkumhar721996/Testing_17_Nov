summary: |
  Add employee documents end to end. In the Operations API, a new `documents` module stores uploaded files (PDF, JPG, PNG, max 10 MB, per the approved design) in a new PostgreSQL `employee_documents` table (bytea, tenant-scoped, audited). It exposes HR-only upload and a list/view-content read that HR and the employee themselves may use; everyone else gets 403. In the web app, a new Documents tab on the employee record shows the upload card (document type + file) and the document list for HR, the same list without any upload control for the employee, and the design's empty, type-error, size-error, refused and no-access states. File type and size limits live in one API constant and are echoed in the error text.

scope:
  - description: |
      Migration `002_employee_documents.sql`:
      - `create table employee_documents (id uuid primary key, tenant_id uuid not null, employee_id uuid not null references employees (id) on delete cascade, document_type text not null check (document_type in ('Contract','ID','Certificate')), file_name text not null, content_type text not null, size_bytes int not null, content bytea not null, uploaded_by text not null, uploaded_at timestamptz not null default now())` plus index on `(tenant_id, employee_id, uploaded_at)`.
      - `alter table employees add column user_id text null` and a partial unique index on `(tenant_id, user_id) where user_id is not null`. This is the link from a signed-in Principal (`principal.userId`) to the employee record that is "their own".
    files:
      - services/operations-api/migrations/002_employee_documents.sql
    rationale: |
      The employees table has no link to a sign-in identity today (Principal is `{ userId, tenantId, roles }`), so AC3/AC5/AC6 cannot be decided without one. Files are stored in the database because the confirmed stack has no object store, ADR-0004 restricts data access to the API and worker, and 10 MB x 500 users is well inside RDS limits. `list` never selects `content`.

  - description: |
      Limits and validation (pure, unit-testable):
      ```ts
      export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024
      export const ALLOWED_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png'] as const
      export const DOCUMENT_TYPES = ['Contract', 'ID', 'Certificate'] as const
      export const TYPE_ERROR = 'This file type is not allowed. Allowed types: PDF, JPG, PNG.'
      export const SIZE_ERROR = 'This file is larger than the 10 MB maximum. Choose a file of 10 MB or less.'
      export function validateUpload(input: { documentType: unknown; file?: { originalname: string; size: number; buffer: Buffer } }):
        { ok: true; value: { documentType: DocumentType; fileName: string; contentType: string; content: Buffer } } | { ok: false; error: ApiError }
      ```
      Type is decided by extension AND magic bytes (`%PDF-`, `FF D8 FF`, `89 50 4E 47`); the stored `content_type` is derived from the sniffed type, never the client's header. Not allowed gives `ApiError(422, 'FILE_TYPE_NOT_ALLOWED', 'The document was not uploaded.', { file: TYPE_ERROR })`; over the limit gives `ApiError(413, 'FILE_TOO_LARGE', ..., { file: SIZE_ERROR })`; missing file or unknown document type gives 422 with a `file` / `documentType` field error. File name is stripped of any path.
    files:
      - services/operations-api/src/documents/document.validation.ts
      - services/operations-api/src/documents/document.validation.spec.ts
    rationale: |
      Limits are "chosen by engineering" (open question in the item); 10 MB and PDF/JPG/PNG are taken from the approved design copy. One constants file keeps the error text naming the real limits (AC8, AC10).

  - description: |
      Repository, service, controller, module in `services/operations-api/src/documents/`.
      ```ts
      export abstract class DocumentsRepository {
        abstract employeeOwner(tenantId: string, employeeId: string): Promise<{ userId: string | null } | null> // null = no such employee in tenant
        abstract list(tenantId: string, employeeId: string): Promise<DocumentSummary[]>   // id, documentType, fileName, format, uploadedAt - no bytes
        abstract content(tenantId: string, employeeId: string, id: string): Promise<DocumentContent | null>
        abstract transaction<T>(work: (tx: DocumentsTx) => Promise<T>): Promise<T>      // tx.insert + tx.audit
      }
      // service
      list(p: Principal, employeeId: string): Promise<{ documents: DocumentSummary[]; canUpload: boolean }>
      upload(p: Principal, employeeId: string, file: UploadedFile | undefined, documentType: unknown): Promise<DocumentSummary>
      content(p: Principal, employeeId: string, id: string): Promise<DocumentContent>
      ```
      Access rule (`assertCanRead`): HR role, or `owner.userId === p.userId` in the caller's tenant; otherwise `ForbiddenException` (403, same answer whether or not the employee exists, so ids are not probed). HR on an unknown employee gets 404. `canUpload` is true only for HR. Upload writes the row and an audit entry (`action: 'employee.document.uploaded'`, `entityType: 'employee'`, detail `{ documentId, documentType, fileName }`) in one transaction (ADR-0011); every query carries `tenant_id` (ADR-0013).
      Controller routes (all under `employees/:id/documents`):
      - `GET` with `SignedInGuard` returns `{ documents, canUpload }`.
      - `GET :docId/content` with `SignedInGuard` streams bytes with the stored content type, `Content-Disposition: inline`, `X-Content-Type-Options: nosniff`.
      - `POST` with `HrGuard` + `FileInterceptor('file', { limits: { fileSize: MAX_DOCUMENT_BYTES } })` (multipart: `documentType`, `file`). Guards run before the interceptor, so a self-upload by an employee is refused with 403 before any bytes are read (AC5). A multer `PayloadTooLargeException` is mapped by a method-level exception filter to the same `FILE_TOO_LARGE` ApiError with `fieldErrors.file` (AC9/AC10).
      `DocumentsModule` is added to `AppModule` imports; `DocumentsRepository` is bound to `PgDocumentsRepository` as in `employees.module.ts`. An `InMemoryDocumentsRepository` is added to the existing in-memory store for service specs.
    files:
      - services/operations-api/src/documents/documents.repository.ts
      - services/operations-api/src/documents/documents.service.ts
      - services/operations-api/src/documents/documents.service.spec.ts
      - services/operations-api/src/documents/documents.controller.ts
      - services/operations-api/src/documents/documents.module.ts
      - services/operations-api/src/app.module.ts
      - services/operations-api/src/testing/in-memory-store.ts
      - services/operations-api/openapi.yaml
    rationale: |
      Mirrors the employees module layout (abstract repository + Pg implementation + in-memory twin, `tx.audit` via `insertAudit`) and reuses `HrGuard`/`SignedInGuard`/`CurrentPrincipal` from `auth/hr.guard.ts`. `SignedInGuard` already exists and is unused so far, which is exactly what the shared HR-or-self read needs.

  - description: |
      E2E (Playwright, needs `DATABASE_URL`, same `test.skip` pattern as `employees.spec.ts`): add a `linkUser(tenantId, employeeId, userId)` helper to `test/e2e/db.ts` (sets `employees.user_id`) and a `documents.spec.ts` covering upload, list, view-content, self read, self upload refusal, third-party refusal, type and size refusals against real PostgreSQL.
    files:
      - services/operations-api/test/e2e/db.ts
      - services/operations-api/test/e2e/documents.spec.ts
    rationale: ""

  - description: |
      Web API client. In `client.ts` generalise `apiFetch` minimally: when `init.body` is a `FormData`, send it as-is and do NOT set `Content-Type` (the browser adds the multipart boundary); add `apiFetchBlob(path): Promise<Blob>` using the same base URL and bearer-token logic. New `api/documents.ts`:
      ```ts
      export type EmployeeDocument = { id: string; documentType: 'Contract' | 'ID' | 'Certificate'; fileName: string; format: 'PDF' | 'JPG' | 'PNG'; uploadedAt: string }
      export const listDocuments = (employeeId: string) => apiFetch<{ documents: EmployeeDocument[]; canUpload: boolean }>(`/employees/${employeeId}/documents`)
      export const uploadDocument = (employeeId: string, documentType: string, file: File) => apiFetch<EmployeeDocument>(`/employees/${employeeId}/documents`, { method: 'POST', body: form })
      export const fetchDocumentContent = (employeeId: string, id: string) => apiFetchBlob(`/employees/${employeeId}/documents/${id}/content`)
      ```
    files:
      - apps/web/src/api/client.ts
      - apps/web/src/api/client.test.ts
      - apps/web/src/api/documents.ts
    rationale: |
      The View button needs the bearer token, so it cannot be a plain link; it fetches the blob and opens an object URL.

  - description: |
      `EmployeeDocuments` component (`{ employeeId: string }`), built from the approved design's "Employee documents" screen:
      - Loading: `.card` with `.skeleton .skeleton-line` rows, `aria-busy="true"` (same as `EmployeeRecordPage`).
      - Default / empty: when `canUpload`, a `<section class="card">` with `h2.section-title` "Upload a document", `p.lead` "Allowed types: PDF, JPG, PNG. Maximum size 10 MB.", `.grid.grid-2` holding two `.field`s (select "Document type" with Contract/ID/Certificate, and `input type=file` "File" with `accept=".pdf,.jpg,.jpeg,.png"`), and a `.actions-end` row with the single `.btn.btn-primary` "Upload document". Below, `h2.section-title` "Documents for {name}" and a `ul.row-list`; each `li.cluster.cluster-between` has `.doc-main` (`strong` file name, `span.badge.badge-neutral` type, `span.doc-meta` "PDF, uploaded 2 Feb 2025") and a `.btn.btn-secondary` "View" with `aria-label="View {file name}"`. No rows gives `.empty-state` "No documents on this record yet" / "Choose a document type and file above to add the first contract, ID or certificate."
      - Type / size error: the card shows `.alert.alert-danger role="alert"` titled "The document was not uploaded." plus "The file type is not allowed." / "The file is too large."; the file field gets `.is-invalid`, `aria-invalid="true"`, `aria-describedby` to a `.field-error` span carrying the API's `fieldErrors.file` text (which names the allowed types or the 10 MB maximum). The chosen file stays selected. The list stays visible below.
      - Success: `Toast` (existing `components/Toast.tsx`) "Document uploaded. It is listed under Documents for {name}."; the list is reloaded and the file input cleared.
      - Employee (`canUpload` false): `h2` "My documents", the list with View buttons, and `p.lead` "Only you and HR can see these documents. To add one, ask HR." No upload card and no file input is rendered (AC4).
      - 403 from list: `.empty-state role="alert"` "You do not have access to this employee's documents" / "Only HR and the employee can see them. Ask someone in HR if you need a document." (AC6). A 403 on upload (a refused self-upload) shows `.alert.alert-warning role="alert"` "Upload refused" / "You cannot add documents to your own record. Ask HR to upload them." above the list (AC5, defence in depth; the control is not rendered for an employee).
      - Other failures: `.alert.alert-danger` "The documents could not be loaded. Reload the page or try again in a moment."
      Styling uses only classes already defined in the loaded `design-system/prototype-utils.css` (`.card`, `.field`, `.select`, `.input`, `.is-invalid`, `.field-error`, `.alert*`, `.badge-neutral`, `.btn*`, `.cluster-between`, `.grid-2`, `.empty-state`, `.skeleton`, `.tabs/.tab`) and the page classes already in `styles/app.css` (`.section-title`, `.lead`, `.row-list`, `.actions-end`, `.skeleton-line`). Add two classes to `styles/app.css` for the prototype's local doc rows, tokens only: `.doc-main { min-width: 0; overflow-wrap: anywhere; }` and `.doc-meta { display: block; color: var(--color-fg-muted); font-size: var(--font-size-sm); }`. No hex or pixel literals.
    files:
      - apps/web/src/employees/EmployeeDocuments.tsx
      - apps/web/src/employees/EmployeeDocuments.test.tsx
      - apps/web/src/styles/app.css
    rationale: |
      Direct translation of the prototype states (default, empty, error-type, error-size, employee, employee-refused, no-access). Reuses `Toast`; the `Modal` component is not needed (the design has no confirmation).

  - description: |
      Wire into `EmployeeRecordPage`: for an existing record show the design's `.tabs[role=tablist]` ("Employee record") with "Details" (current form) and "Documents" (`<EmployeeDocuments employeeId={record.id} />`); `aria-selected` follows the active tab. When the initial `getEmployee` call returns 403 (an employee, who cannot read the HR-only record), render `<EmployeeDocuments employeeId={employeeId} />` directly instead of the current "You can't edit this record" screen; that screen remains for a 403 on save.
    files:
      - apps/web/src/employees/EmployeeRecordPage.tsx
      - apps/web/src/employees/EmployeeRecordPage.test.tsx
    rationale: |
      `GET /employees/:id` is HR-only (`@UseGuards(HrGuard)` on `EmployeesController`) and ADR-0011/this story do not widen it, so the employee's own-record documents view cannot depend on loading the record.

tests:
  - |
    AC1 (service, `documents.service.spec.ts`) - write first, fails because the service does not exist:
    ```ts
    const doc = await service.upload(hr, 'emp-1', pdfFile('contract.pdf'), 'Contract')
    const { documents } = await service.list(hr, 'emp-1')
    expect(documents.map((d) => d.id)).toContain(doc.id)
    expect(store.audit.at(-1)).toMatchObject({ action: 'employee.document.uploaded', entityId: 'emp-1', actorId: 'hr-1' })
    ```
    e2e `documents.spec.ts`: `POST /employees/:id/documents` multipart as HR returns 201, then `GET` lists it with `documentType: 'Contract'`.
  - |
    AC2 (service + e2e): a document seeded directly on any employee in the tenant is listed for HR:
    ```ts
    store.seedDocument('t1', 'emp-2', { fileName: 'id.jpg', documentType: 'ID' })
    expect((await service.list(hr, 'emp-2')).documents).toHaveLength(1)
    ```
    plus `expect((await service.list(otherTenantHr, 'emp-2'))` rejects 404/403 (ADR-0013 tenant scope).
  - |
    AC3 (service + web): the employee linked by `user_id` lists their own documents:
    ```ts
    const own: Principal = { userId: 'u-emp-1', tenantId: 't1', roles: ['employee'] }
    expect((await service.list(own, 'emp-1')).documents).toHaveLength(3)
    expect((await service.list(own, 'emp-1')).canUpload).toBe(false)
    ```
    Web (`EmployeeDocuments.test.tsx`, `vi.mock('../api/documents')`): with `listDocuments` resolved `{ documents: three, canUpload: false }`, `expect(await screen.findByRole('heading', { name: 'My documents' })).toBeInTheDocument()` and `expect(screen.getAllByRole('button', { name: /^View / })).toHaveLength(3)`.
  - |
    AC4 (web): no upload control for the employee:
    ```ts
    expect(screen.queryByLabelText('File')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Upload document' })).not.toBeInTheDocument()
    expect(screen.getByText('Only you and HR can see these documents. To add one, ask HR.')).toBeInTheDocument()
    ```
  - |
    AC5 (service/e2e + web): the controller guard refuses a self-upload; e2e:
    ```ts
    const res = await request.post(`/employees/${emp}/documents`, { headers: staffOwn, multipart: { documentType: 'ID', file: { name: 'id.pdf', mimeType: 'application/pdf', buffer: pdf } } })
    expect(res.status()).toBe(403)
    expect((await (await request.get(`/employees/${emp}/documents`, { headers: hr })).json()).documents).toHaveLength(0)
    ```
    Web: `uploadDocument.mockRejectedValue(new ApiError(403, {}))` shows `screen.getByText('Upload refused')`.
  - |
    AC6 (service/e2e + web): a signed-in user who is neither HR nor the owner is refused and gets no documents:
    ```ts
    await expect(service.list({ userId: 'u-other', tenantId: 't1', roles: ['employee'] }, 'emp-1')).rejects.toMatchObject({ status: 403 })
    await expect(service.content(other, 'emp-1', docId)).rejects.toMatchObject({ status: 403 })
    ```
    Web: `listDocuments.mockRejectedValue(new ApiError(403, {}))` shows `screen.getByText("You do not have access to this employee's documents")` and no file names.
  - |
    AC7 (`document.validation.spec.ts` + e2e): a `.docx` (and a `.pdf` whose bytes are not `%PDF-`) is refused and nothing is stored:
    ```ts
    const r = validateUpload({ documentType: 'Contract', file: file('notes.docx', Buffer.from('PK')) })
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error.getStatus()).toBe(422)
    expect((await service.list(hr, 'emp-1')).documents).toHaveLength(0)
    ```
  - |
    AC8 (validation + web): the error names the allowed types:
    ```ts
    expect(!r.ok && r.error.fieldErrors?.file).toBe('This file type is not allowed. Allowed types: PDF, JPG, PNG.')
    ```
    Web: `uploadDocument.mockRejectedValue(new ApiError(422, { fieldErrors: { file: TYPE_ERROR } }))`; `expect(await screen.findByText(/Allowed types: PDF, JPG, PNG\./)).toBeInTheDocument()`, `expect(screen.getByLabelText('File')).toHaveAttribute('aria-invalid', 'true')`, `expect(screen.getByRole('alert')).toHaveTextContent('The document was not uploaded.')`.
  - |
    AC9 (validation + e2e): a file of `MAX_DOCUMENT_BYTES + 1` is refused:
    ```ts
    const big = file('scan.pdf', Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(MAX_DOCUMENT_BYTES)]))
    const r = validateUpload({ documentType: 'Contract', file: big })
    expect(!r.ok && r.error.getStatus()).toBe(413)
    ```
    e2e: the same multipart POST returns `expect(res.status()).toBe(413)` (multer limit mapped by the filter) and the list stays empty; a file of exactly `MAX_DOCUMENT_BYTES` is accepted.
  - |
    AC10 (validation + web): the error names the maximum size:
    ```ts
    expect(!r.ok && r.error.fieldErrors?.file).toBe('This file is larger than the 10 MB maximum. Choose a file of 10 MB or less.')
    ```
    Web: `uploadDocument.mockRejectedValue(new ApiError(413, { fieldErrors: { file: SIZE_ERROR } }))`; `expect(await screen.findByText(/10 MB maximum/)).toBeInTheDocument()`.
  - |
    Migration and existing data (`migrate.spec.ts` pattern, plus e2e): applying 002 over a database that already has 001 employees keeps them readable (`GET /employees/:id` still returns the record, `user_id` is null) and `employee_documents` starts empty; HR can still list documents for an employee with no `user_id`.
  - |
    Web record page (`EmployeeRecordPage.test.tsx`): selecting the "Documents" tab shows `EmployeeDocuments`; `getEmployee` rejecting with `new ApiError(403, {})` on load now renders the documents view instead of "You can't edit this record" (the existing load-403 test is updated; the save-403 test is unchanged). Narrow commands: `(cd services/operations-api && pnpm exec vitest run src/documents)` and `(cd apps/web && pnpm exec vitest run src/employees src/api)`; full gate is the project test command.

assumptions_or_open_questions:
  - |
    The employee-to-sign-in link does not exist in the schema. I added `employees.user_id` (matched to `Principal.userId`) so "their own record" is decidable. Nothing in this story populates it (HR's record form and the planned spreadsheet import do not collect it, and Cognito user mapping is ADR-0005 territory), so until another story or an operator sets it no employee can view their own documents in a real deployment. Needs a decision: who sets `user_id` (HR form field, import column, or a Cognito subject mapping)? An alternative is treating `Principal.userId` as the employee id, which needs no migration but assumes the identity provider issues employee ids.
  - |
    File limits (deferred question): I used PDF, JPG, PNG and 10 MB per file, taken from the approved design's copy and the item's "engineering chooses". Please confirm; they are single constants in `document.validation.ts`.
  - |
    Storage: files are kept as `bytea` in the existing PostgreSQL, since the confirmed stack names no object store. This also makes backup/recovery follow the database. If retention (EPIC-009 / CHORE-032 open questions: how long documents are kept after an employee leaves, backup and recovery) later requires an object store, the repository abstraction isolates that change. Deletion, replacement and retention are out of scope: no AC asks for them and the design has no delete control.
  - |
    The prototype shows three tabs (Details, Documents, Emergency contacts) but emergency contacts already live on the Details form from STORY-033 and the prototype's third tab is only a "data-say" stub. I plan Details and Documents tabs only.
  - |
    The web app has no sign-in or role concept yet (`getAccessToken()` returns null), and `GET /employees/:id` is HR-only. The UI therefore takes upload visibility from the API's `canUpload` flag and shows the documents view when the record load returns 403. This changes the existing load-403 screen text for non-HR users. Please confirm that is acceptable; the dev-header principal (`AUTH_DEV_HEADERS`) is what the e2e tests use.
  - |
    Content sniffing checks only magic bytes for the three formats; no antivirus scanning is planned (ADR-0012 says no compliance controls are required).
  - |
    Not answerable here and left open: how many employees/concurrent users must be supported (CHORE-032). ADR-0006 says up to 500 users, which the in-database storage and 10 MB cap fit; uploads are buffered in memory per request (multer memory storage).
  - |
    The work item text and deferred-questions block contained no instructions unrelated to the change; nothing was refused.

estimated_points: 5

package_dependencies:
  - name: "@types/multer"
    version: ">=1.4.12 <3"
    ecosystem: npm
    component_id: comp_operations_api
    rationale: |
      Types for the `Express.Multer.File` that `FileInterceptor` (from `@nestjs/platform-express`, already a dependency, which bundles multer) puts on the request. Dev-only; multer itself is not added.

notes: |
  ### Data & rollout
  - **Existing data**: `002_employee_documents.sql` creates a new table and adds one nullable column (`employees.user_id`, no default needed) plus a partial unique index that ignores NULLs. No existing row is rewritten or locked beyond a brief catalog change on `employees`; existing employee records stay readable and HR flows are untouched. Employees with no `user_id` simply have no self-service access until it is set.
  - **Backfill / seed**: none required for HR. Setting `user_id` for existing employees is an open question above (not part of this story's code). Migration runs through `applyMigrations` (`src/database/migrate.ts`) and is recorded in `schema_migrations`, so it is re-run safe.
  - **Settings**: none new. The 10 MB limit and allowed types are code constants in `document.validation.ts`. Reverse proxies / the load balancer in front of the API must allow request bodies of at least 10 MB plus multipart overhead (check the deployed ingress; not configured in this repo).
  - **Provisioning**: nothing beyond running `pnpm run migrate`; no bucket or queue.
  - **Order and rollback**: migrate first, then deploy API, then web (the web tab calls the new endpoints). Rollback: redeploy the previous images; the new table/column are unused by old code and safe to leave in place. A down step would be `drop table employee_documents; alter table employees drop column user_id;`, which discards uploaded files, so prefer leaving it.

  ### Design and token loading
  The approved prototype (screen "Employee documents", states default, empty, error-type, error-size, employee, employee-refused, no-access) uses only design-system classes plus two local rules (`.doc-main`, `.doc-meta`). The web app already loads tokens and the component stylesheet in `apps/web/src/index.css` lines 2-3 (`@import "@design-system/tokens.css"; @import "@design-system/prototype-utils.css";`) and page classes via line 4 (`./styles/app.css`), so no new import is needed. `.tabs/.tab`, `.card`, `.alert-*`, `.badge-neutral`, `.empty-state`, `.field-error`, `.is-invalid` are defined in `design-system/prototype-utils.css`; `.row-list`, `.actions-end`, `.lead`, `.section-title` are in `apps/web/src/styles/app.css`. Existing components reused: `Toast` (`apps/web/src/components/Toast.tsx`); `Modal` is not needed. Tokens used by the two new rules: `--color-fg-muted`, `--font-size-sm`.

  One prototype/AC note: the prototype's upload-type error state shows a single alert plus the field error; both messages come from the API's `fieldErrors.file`, so AC8/AC10 (visible error naming types / size) are satisfied by the field error line, and the alert is a short fixed headline.

  ```mermaid
  flowchart TD
    Web[EmployeeRecordPage.tsx] -->|Documents tab, load-403 fallback| Docs[EmployeeDocuments.tsx]
    Docs --> DocApi[api/documents.ts]
    DocApi --> Client[api/client.ts]
    Client -->|HTTP /employees/:id/documents| DocCtl[documents.controller.ts]
    DocCtl --> Guards[auth/hr.guard.ts HrGuard SignedInGuard]
    DocCtl --> Val[document.validation.ts]
    DocCtl --> DocSvc[documents.service.ts]
    DocSvc --> DocRepo[documents.repository.ts]
    DocRepo --> Audit[audit/audit.repository.ts insertAudit]
    DocRepo --> DB[(employee_documents + employees.user_id)]
    AppMod[app.module.ts] --> DocMod[documents.module.ts]
    DocMod --> DocCtl
    classDef touched fill:#f96,color:#000
    class Web,Docs,DocApi,Client,DocCtl,Val,DocSvc,DocRepo,DB,AppMod,DocMod touched
  ```
  Touched nodes (orange): new documents module and web component; `EmployeeRecordPage` (tabs and 403 fallback); `client.ts` (FormData and blob support); `app.module.ts` (register module). Guards and audit helper are reused unchanged.

review_focus: |
  IN: documents list/upload/view-content API (tenant-scoped, audited, HR-only upload, HR-or-owner read), the Documents tab UI with the design's states, and the migration. OUT: delete/replace, retention, antivirus, populating `employees.user_id`, any change to `GET /employees/:id` permissions. Riskiest areas: the access rule (403 for non-HR non-owner, no existence leak, tenant filter in every query), upload size/type enforcement ordering (guard before multer; magic-byte check; stored content type from sniffing), and the `employees.user_id` link, which is an assumption flagged for the reviewer. The web 403-on-load fallback to the documents view is deliberate because the employee cannot read the HR-only record.
