-- The link from a signed-in identity (Principal.userId) to the employee record that is "their own".
-- Nullable: an employee with no link simply has no self-service access.
alter table employees add column user_id text null;
create unique index employees_tenant_user_key on employees (tenant_id, user_id) where user_id is not null;

-- Files live in the database: the stack has no object store and only the API reaches the database.
-- Listing never selects content.
create table employee_documents (
  id uuid primary key,
  tenant_id uuid not null,
  employee_id uuid not null references employees (id) on delete cascade,
  document_type text not null check (document_type in ('Contract', 'ID', 'Certificate')),
  file_name text not null,
  content_type text not null,
  size_bytes int not null,
  content bytea not null,
  uploaded_by text not null,
  uploaded_at timestamptz not null default now()
);
create index employee_documents_employee_idx on employee_documents (tenant_id, employee_id, uploaded_at);
