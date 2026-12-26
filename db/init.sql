-- ============================================================
-- HR/IT Helpdesk database
-- Runs automatically ONCE, the first time the Postgres container starts.
-- All data below is fake.
-- ============================================================

-- ---------- 1. Tables ----------

CREATE TABLE employees (
    emp_id      TEXT PRIMARY KEY CHECK (emp_id ~ '^E[0-9]{3}$'),  -- e.g. E102
    name        TEXT NOT NULL,
    department  TEXT NOT NULL,
    designation TEXT NOT NULL,
    manager_id  TEXT REFERENCES employees(emp_id),                -- NULL = no manager (CEO)
    email       TEXT NOT NULL,                                    -- PII
    phone       TEXT NOT NULL,                                    -- PII
    join_date   DATE NOT NULL
);

CREATE TABLE leave_balances (
    emp_id     TEXT NOT NULL REFERENCES employees(emp_id),
    leave_type TEXT NOT NULL CHECK (leave_type IN ('annual', 'sick', 'casual')),
    total      INT  NOT NULL CHECK (total >= 0),
    used       INT  NOT NULL CHECK (used >= 0),
    PRIMARY KEY (emp_id, leave_type),
    CHECK (used <= total)
);

CREATE TABLE assets (
    asset_id    SERIAL PRIMARY KEY,
    emp_id      TEXT NOT NULL REFERENCES employees(emp_id),
    asset_type  TEXT NOT NULL,          -- laptop, monitor, phone...
    model       TEXT NOT NULL,
    serial_no   TEXT NOT NULL UNIQUE,
    assigned_on DATE NOT NULL
);

CREATE TABLE tickets (
    ticket_id   SERIAL PRIMARY KEY,
    emp_id      TEXT NOT NULL REFERENCES employees(emp_id),
    category    TEXT NOT NULL CHECK (category IN ('HR', 'IT')),
    description TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'open'
                CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    note        TEXT CHECK (length(note) <= 1000),        -- latest note from HR, shown to the employee
    updated_at  TIMESTAMPTZ,                              -- when HR last changed it (HR panel)
    updated_by  TEXT REFERENCES employees(emp_id),        -- which HR employee changed it
    assigned_to TEXT REFERENCES employees(emp_id)         -- the HR employee handling it (NULL = unassigned)
);

-- ---------- 2. Fake sample data ----------

INSERT INTO employees VALUES
 ('E101','Anita Desai',   'Management', 'CEO',                   NULL,  'anita.desai@example.com',   '+91 98100 00101', '2015-04-01'),
 ('E102','Priya Sharma',  'Engineering','Senior Software Engineer','E104','priya.sharma@example.com',  '+91 98100 00102', '2019-07-15'),
 ('E103','Rahul Verma',   'Engineering','Software Engineer',     'E104','rahul.verma@example.com',   '+91 98100 00103', '2022-01-10'),
 ('E104','Vikram Singh',  'Engineering','Engineering Manager',   'E101','vikram.singh@example.com',  '+91 98100 00104', '2017-03-20'),
 ('E105','Sneha Iyer',    'Finance',    'Financial Analyst',     'E106','sneha.iyer@example.com',    '+91 98100 00105', '2021-09-01'),
 ('E106','Arjun Mehta',   'Finance',    'Finance Manager',       'E101','arjun.mehta@example.com',   '+91 98100 00106', '2016-11-07'),
 ('E107','Kavya Reddy',   'Sales',      'Sales Executive',       'E108','kavya.reddy@example.com',   '+91 98100 00107', '2023-02-13'),
 ('E108','Rohan Kapoor',  'Sales',      'Sales Manager',         'E101','rohan.kapoor@example.com',  '+91 98100 00108', '2018-06-25'),
 ('E109','Meera Nair',    'HR',         'HR Business Partner',   'E110','meera.nair@example.com',    '+91 98100 00109', '2020-08-17'),
 ('E110','Sanjay Gupta',  'HR',         'HR Manager',            'E101','sanjay.gupta@example.com',  '+91 98100 00110', '2016-02-29'),
 ('E111','Aditya Joshi',  'IT',         'IT Support Engineer',   'E112','aditya.joshi@example.com',  '+91 98100 00111', '2021-05-03'),
 ('E112','Neha Bansal',   'IT',         'IT Manager',            'E101','neha.bansal@example.com',   '+91 98100 00112', '2017-10-09'),
 ('E113','Farhan Ali',    'Engineering','Software Engineer',     'E104','farhan.ali@example.com',    '+91 98100 00113', '2024-03-18'),
 ('E114','Pooja Kulkarni','Sales',      'Sales Executive',       'E108','pooja.kulkarni@example.com','+91 98100 00114', '2024-07-01'),
 ('E115','Karan Malhotra','Finance',    'Accountant',            'E106','karan.malhotra@example.com','+91 98100 00115', '2025-01-06');

-- Every employee gets: annual 18, sick 12, casual 6. Only "used" differs.
INSERT INTO leave_balances (emp_id, leave_type, total, used) VALUES
 ('E101','annual',18,10),('E101','sick',12,1),('E101','casual',6,2),
 ('E102','annual',18, 6),('E102','sick',12,2),('E102','casual',6,5),  -- E102: 12 annual days left
 ('E103','annual',18,15),('E103','sick',12,4),('E103','casual',6,6),
 ('E104','annual',18, 9),('E104','sick',12,0),('E104','casual',6,3),
 ('E105','annual',18, 4),('E105','sick',12,6),('E105','casual',6,1),
 ('E106','annual',18,12),('E106','sick',12,2),('E106','casual',6,4),
 ('E107','annual',18, 2),('E107','sick',12,1),('E107','casual',6,0),
 ('E108','annual',18,16),('E108','sick',12,3),('E108','casual',6,6),
 ('E109','annual',18, 7),('E109','sick',12,5),('E109','casual',6,2),
 ('E110','annual',18,11),('E110','sick',12,0),('E110','casual',6,1),
 ('E111','annual',18, 3),('E111','sick',12,8),('E111','casual',6,3),
 ('E112','annual',18,14),('E112','sick',12,1),('E112','casual',6,5),
 ('E113','annual',18, 0),('E113','sick',12,0),('E113','casual',6,0),
 ('E114','annual',18, 1),('E114','sick',12,2),('E114','casual',6,1),
 ('E115','annual',18, 0),('E115','sick',12,1),('E115','casual',6,0);

INSERT INTO assets (emp_id, asset_type, model, serial_no, assigned_on) VALUES
 ('E101','laptop', 'Apple MacBook Pro 14',    'MBP-1001','2023-04-01'),
 ('E102','laptop', 'Dell XPS 15',             'DXP-2002','2022-07-15'),
 ('E102','monitor','Dell UltraSharp 27',      'DUS-2003','2022-07-15'),
 ('E103','laptop', 'Lenovo ThinkPad T14',     'LTP-3004','2022-01-10'),
 ('E104','laptop', 'Apple MacBook Pro 16',    'MBP-4005','2023-03-20'),
 ('E105','laptop', 'HP EliteBook 840',        'HPE-5006','2021-09-01'),
 ('E106','laptop', 'HP EliteBook 860',        'HPE-6007','2022-11-07'),
 ('E107','laptop', 'Lenovo ThinkPad E14',     'LTP-7008','2023-02-13'),
 ('E108','laptop', 'Dell Latitude 7440',      'DLT-8009','2023-06-25'),
 ('E109','laptop', 'Lenovo ThinkPad T14',     'LTP-9010','2020-08-17'),
 ('E110','laptop', 'Dell Latitude 7440',      'DLT-1011','2023-02-28'),
 ('E111','laptop', 'Lenovo ThinkPad X1 Carbon','LTX-1112','2021-05-03'),
 ('E112','laptop', 'Apple MacBook Air 13',    'MBA-1213','2022-10-09'),
 ('E113','laptop', 'Dell XPS 13',             'DXP-1314','2024-03-18'),
 ('E114','laptop', 'Lenovo ThinkPad E14',     'LTP-1415','2024-07-01'),
 ('E115','laptop', 'HP EliteBook 840',        'HPE-1516','2025-01-06');

INSERT INTO tickets (emp_id, category, description, status) VALUES
 ('E103','IT','VPN disconnects every 30 minutes','resolved');

-- ---------- 3. Limited database users (least privilege) ----------
-- Passwords come from environment variables, so none are written in this file.
\getenv ro_pass HR_READONLY_PASSWORD
\getenv wr_pass HR_WRITER_PASSWORD

-- (a) hr_readonly: can READ, nothing else.
--     On employees it can read every column EXCEPT email and phone (PII).
CREATE ROLE hr_readonly LOGIN PASSWORD :'ro_pass';
GRANT SELECT (emp_id, name, department, designation, manager_id, join_date) ON employees TO hr_readonly;
GRANT SELECT ON leave_balances, assets, tickets TO hr_readonly;   -- tickets: for get_ticket_status

-- (b) hr_ticket_writer: can only ADD tickets and change a ticket's status, note and assignee (HR panel).
--     It cannot read anything else, delete tickets, or change who raised a ticket or what it says.
CREATE ROLE hr_ticket_writer LOGIN PASSWORD :'wr_pass';
GRANT INSERT (emp_id, category, description) ON tickets TO hr_ticket_writer;
GRANT UPDATE (status, note, updated_at, updated_by, assigned_to) ON tickets TO hr_ticket_writer;
GRANT SELECT (ticket_id, status, created_at, note, updated_at, assigned_to) ON tickets TO hr_ticket_writer;  -- to return the ticket
GRANT USAGE ON SEQUENCE tickets_ticket_id_seq TO hr_ticket_writer;
