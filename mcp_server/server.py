"""HR database MCP server.

Gives the agent four narrow tools over the HR Postgres database:
  - get_employee       (read-only user)
  - get_leave_balance  (read-only user)
  - get_ticket_status  (read-only user)
  - create_ticket      (ticket-writer user: can INSERT tickets and change their status, nothing else)

and the HR control panel three more, which the agent never sees (tagged meta={"audience": "hr_panel"}):
  - list_tickets, list_employees  (read-only user)
  - update_ticket                 (ticket-writer user)

Every query is fixed SQL with parameters: the LLM never writes SQL.

Run locally:   .venv\\Scripts\\python mcp_server\\server.py
Endpoint:      http://127.0.0.1:8001/mcp   (streamable HTTP)
"""

import os
from pathlib import Path
from typing import Annotated, Literal

import psycopg
from dotenv import load_dotenv
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations
from psycopg.rows import dict_row
from pydantic import Field

# Settings come from the project's .env file (or from Docker, which sets them directly).
load_dotenv(Path(__file__).resolve().parent.parent / ".env")

# ---------- Database connections ----------

def connect(user: str, password_env: str) -> psycopg.Connection:
    """Open a connection as one of the two limited database users."""
    return psycopg.connect(
        host=os.getenv("POSTGRES_HOST", "localhost"),
        port=int(os.getenv("POSTGRES_PORT", "5433")),
        dbname=os.getenv("POSTGRES_DB", "hrdesk"),
        user=user,
        password=os.environ[password_env],
        connect_timeout=5,
        row_factory=dict_row,  # rows come back as {"column": value} dicts
    )

def read_db() -> psycopg.Connection:
    return connect("hr_readonly", "HR_READONLY_PASSWORD")

def ticket_db() -> psycopg.Connection:
    return connect("hr_ticket_writer", "HR_WRITER_PASSWORD")

# ---------- Input types (they become the tool's JSON schema the LLM reads) ----------

EmpId = Annotated[
    str,
    Field(pattern=r"^E\d{3}$", description="Employee ID: capital E followed by 3 digits, e.g. E102"),
]

# ---------- The MCP server and its tools ----------

mcp = MCPServer(
    name="hr-database",
    instructions="Look up employees, leave balances and assets, and raise HR/IT tickets. "
    "Employee IDs look like E102.",
)

READ_ONLY = ToolAnnotations(read_only_hint=True, open_world_hint=False)

@mcp.tool(annotations=READ_ONLY)
def get_employee(emp_id: EmpId) -> dict:
    """Get an employee's profile: name, department, designation, join date,
    their manager (ID and name) and the assets (laptop, monitor...) assigned to them.
    Contact details (email, phone) are never returned."""
    with read_db() as conn:
        employee = conn.execute(
            """
            SELECT e.emp_id, e.name, e.department, e.designation,
                   e.join_date::text AS join_date,
                   e.manager_id, m.name AS manager_name
            FROM employees e
            LEFT JOIN employees m ON m.emp_id = e.manager_id
            WHERE e.emp_id = %s
            """,
            (emp_id,),
        ).fetchone()
        if employee is None:
            raise ToolError(f"No employee with ID {emp_id}.")

        employee["assets"] = conn.execute(
            """
            SELECT asset_type, model, serial_no, assigned_on::text AS assigned_on
            FROM assets WHERE emp_id = %s ORDER BY asset_id
            """,
            (emp_id,),
        ).fetchall()
    return employee

@mcp.tool(annotations=READ_ONLY)
def get_leave_balance(
    emp_id: EmpId,
    leave_type: Literal["annual", "sick", "casual"] | None = None,
) -> dict:
    """Get an employee's leave balance: total, used and remaining days.
    Leave out leave_type to get all three types (annual, sick, casual)."""
    sql = """
        SELECT leave_type, total, used, total - used AS remaining
        FROM leave_balances WHERE emp_id = %s
    """
    params: list = [emp_id]
    if leave_type is not None:
        sql += " AND leave_type = %s"
        params.append(leave_type)
    sql += " ORDER BY leave_type"

    with read_db() as conn:
        rows = conn.execute(sql, params).fetchall()
    if not rows:
        raise ToolError(f"No leave records for employee {emp_id}.")
    return {"emp_id": emp_id, "balances": rows}

MAX_TICKETS_LISTED = 10

@mcp.tool(annotations=READ_ONLY)
def get_ticket_status(
    emp_id: EmpId,
    ticket_id: Annotated[
        int | None,
        Field(ge=1, description="Ticket number, e.g. 12. Leave out to list the employee's recent tickets"),
    ] = None,
) -> dict:
    """Get the status of helpdesk tickets raised by an employee: ticket number, category (HR or IT),
    description, status (open, in_progress, resolved or closed), when it was raised, and the latest
    note from HR with when it was last updated.
    Give ticket_id for one ticket, or leave it out to list their most recent tickets, newest first.
    A ticket is only found under the employee it was raised for."""
    # emp_id is always part of the WHERE clause, so a ticket number alone never reveals
    # someone else's ticket: the access check (agent/access.py) only has to check emp_id.
    sql = """
        SELECT ticket_id, category, description, status, created_at::text AS created_at,
               note, updated_at::text AS updated_at
        FROM tickets WHERE emp_id = %s
    """
    params: list = [emp_id]
    if ticket_id is not None:
        sql += " AND ticket_id = %s"
        params.append(ticket_id)
    sql += " ORDER BY ticket_id DESC LIMIT %s"
    params.append(MAX_TICKETS_LISTED)

    with read_db() as conn:
        rows = conn.execute(sql, params).fetchall()
    if ticket_id is not None and not rows:
        raise ToolError(f"No ticket #{ticket_id} was raised for employee {emp_id}.")
    return {"emp_id": emp_id, "tickets": rows}

@mcp.tool(annotations=ToolAnnotations(destructive_hint=False, idempotent_hint=False, open_world_hint=False))
def create_ticket(
    emp_id: EmpId,
    category: Literal["HR", "IT"],
    description: Annotated[str, Field(min_length=5, max_length=1000, description="What the problem is, in plain words")],
) -> dict:
    """Raise a new HR or IT helpdesk ticket for an employee and return the ticket number.
    Only call this when the user clearly asks for a ticket to be created."""
    try:
        with ticket_db() as conn:
            ticket = conn.execute(
                """
                INSERT INTO tickets (emp_id, category, description)
                VALUES (%s, %s, %s)
                RETURNING ticket_id, status, created_at::text AS created_at
                """,
                (emp_id, category, description.strip()),
            ).fetchone()
    except psycopg.errors.ForeignKeyViolation:
        raise ToolError(f"No employee with ID {emp_id}.") from None
    return {"emp_id": emp_id, "category": category, **ticket}

# ---------- HR panel tools ----------
# Used only by the HR control panel (app.py checks the HR role first), never by the AI agent:
# agent/tools.py skips every tool tagged with this meta. So the model can't list all tickets or
# change one, even if a prompt injection hidden in a ticket's description asked it to.

HR_PANEL = {"audience": "hr_panel"}
TicketStatus = Literal["open", "in_progress", "resolved", "closed"]
MAX_PANEL_TICKETS = 500


@mcp.tool(annotations=READ_ONLY, meta=HR_PANEL)
def list_tickets() -> dict:
    """HR panel only: every ticket, newest first, with the employee's name and department,
    and who it is assigned to."""
    with read_db() as conn:
        rows = conn.execute(
            """
            SELECT t.ticket_id, t.emp_id, e.name, e.department, t.category, t.description, t.status,
                   t.created_at::text AS created_at, t.note,
                   t.updated_at::text AS updated_at, t.updated_by, u.name AS updated_by_name,
                   t.assigned_to, a.name AS assigned_to_name
            FROM tickets t
            JOIN employees e ON e.emp_id = t.emp_id
            LEFT JOIN employees u ON u.emp_id = t.updated_by
            LEFT JOIN employees a ON a.emp_id = t.assigned_to
            ORDER BY t.ticket_id DESC
            LIMIT %s
            """,
            (MAX_PANEL_TICKETS,),
        ).fetchall()
    return {"tickets": rows, "limit": MAX_PANEL_TICKETS}


@mcp.tool(annotations=ToolAnnotations(destructive_hint=False, idempotent_hint=True, open_world_hint=False), meta=HR_PANEL)
def update_ticket(
    ticket_id: Annotated[int, Field(ge=1)],
    status: TicketStatus,
    updated_by: EmpId,
    note: Annotated[
        str | None,
        Field(max_length=1000, description="Note for the employee. Leave out to keep the current one, empty to clear it"),
    ] = None,
    assigned_to: Annotated[
        str | None,
        Field(pattern=r"^(E\d{3})?$", description="HR employee handling the ticket. Leave out to keep, empty to unassign"),
    ] = None,
) -> dict:
    """HR panel only: change a ticket's status and, optionally, its note for the employee and who handles it."""
    if assigned_to:  # only HR staff can be given a ticket
        with read_db() as conn:
            person = conn.execute("SELECT department FROM employees WHERE emp_id = %s", (assigned_to,)).fetchone()
        if person is None:
            raise ToolError(f"No employee with ID {assigned_to}.")
        if person["department"] != "HR":
            raise ToolError(f"{assigned_to} is not HR staff, so tickets can't be assigned to them.")
    try:
        with ticket_db() as conn:
            ticket = conn.execute(
                """
                UPDATE tickets
                SET status = %s,
                    note = CASE WHEN %s THEN nullif(%s, '') ELSE note END,
                    assigned_to = CASE WHEN %s THEN nullif(%s, '') ELSE assigned_to END,
                    updated_at = now(), updated_by = %s
                WHERE ticket_id = %s
                RETURNING ticket_id, status, note, assigned_to, updated_at::text AS updated_at
                """,
                (status, note is not None, (note or "").strip(),
                 assigned_to is not None, assigned_to or "", updated_by, ticket_id),
            ).fetchone()
    except psycopg.errors.ForeignKeyViolation:
        raise ToolError(f"No employee with ID {updated_by}.") from None
    if ticket is None:
        raise ToolError(f"No ticket #{ticket_id}.")
    return ticket


@mcp.tool(annotations=READ_ONLY, meta=HR_PANEL)
def list_employees() -> dict:
    """HR panel only: every employee with their department, designation, manager and join date.
    Contact details (email, phone) are never returned."""
    with read_db() as conn:
        rows = conn.execute(
            """
            SELECT e.emp_id, e.name, e.department, e.designation, e.join_date::text AS join_date,
                   e.manager_id, m.name AS manager_name
            FROM employees e
            LEFT JOIN employees m ON m.emp_id = e.manager_id
            ORDER BY e.emp_id
            """
        ).fetchall()
    return {"employees": rows}


def transport_security() -> TransportSecuritySettings | None:
    """DNS-rebinding protection: only accept requests addressed to these host names.
    The SDK turns it on by itself for 127.0.0.1, but not for 0.0.0.0 (needed inside Docker),
    so there we list the allowed hosts in MCP_ALLOWED_HOSTS, e.g. "mcp-server:*,localhost:*"."""
    hosts = [h.strip() for h in os.getenv("MCP_ALLOWED_HOSTS", "").split(",") if h.strip()]
    if not hosts:
        return None  # SDK default
    return TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=hosts,
        allowed_origins=["http://localhost:*", "http://127.0.0.1:*"],
    )


if __name__ == "__main__":
    mcp.run(
        "streamable-http",
        host=os.getenv("MCP_HOST", "127.0.0.1"),
        port=int(os.getenv("MCP_PORT", "8001")),
        transport_security=transport_security(),
    )
