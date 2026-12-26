-- Upgrade for a database created by an OLDER init.sql: brings it up to date, keeping its data.
-- (init.sql only runs on a brand-new database, and already includes everything below.)
-- Safe to run more than once.
--
-- Run with Postgres running (Git Bash):
--   docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < db/upgrade.sql

-- 1. get_ticket_status: the read-only user may read tickets.
GRANT SELECT ON tickets TO hr_readonly;

-- 2. HR panel: fixed statuses, a note from HR, and who last changed the ticket and when.
ALTER TABLE tickets
    ADD COLUMN IF NOT EXISTS note       TEXT CHECK (length(note) <= 1000),
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS updated_by TEXT REFERENCES employees(emp_id);
ALTER TABLE tickets DROP CONSTRAINT IF EXISTS tickets_status_check;
ALTER TABLE tickets ADD CONSTRAINT tickets_status_check
    CHECK (status IN ('open', 'in_progress', 'resolved', 'closed'));

GRANT UPDATE (status, note, updated_at, updated_by) ON tickets TO hr_ticket_writer;
GRANT SELECT (ticket_id, status, created_at, note, updated_at) ON tickets TO hr_ticket_writer;

-- 3. Ticket assignment: the HR employee handling a ticket.
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS assigned_to TEXT REFERENCES employees(emp_id);
GRANT UPDATE (assigned_to) ON tickets TO hr_ticket_writer;
GRANT SELECT (assigned_to) ON tickets TO hr_ticket_writer;
