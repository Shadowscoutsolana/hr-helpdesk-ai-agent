"""Who is asking, and what they may access (authorization).

Roles (demo login, see app.py):
  employee   may only read their OWN record, leave balance and tickets, and raise tickets for themselves
  hr         may read any employee's record, leave balance and tickets, and raise tickets for anyone

The rule is enforced HERE, in code, before every MCP tool call: check_access() runs in the tool
bridge (agent/tools.py), after the model has chosen the tool and its arguments and before
anything is sent to the database. The system prompt also tells the model who is signed in, but
only so it can answer helpfully ("my leave" means E102). A prompt can be talked around; this
check cannot, because it does not read the conversation at all.

Deny by default: an MCP tool that is not listed below is refused for employees, so a new tool
added to the server is not open to everyone by accident.
"""

from contextvars import ContextVar
from dataclasses import dataclass
from typing import Literal

Role = Literal["employee", "hr"]


@dataclass(frozen=True)
class User:
    emp_id: str | None   # None only for TRUSTED_LOCAL
    name: str
    role: Role


# For the command line and the automated tests, which run on the developer's own machine.
# The web app never uses it: every web request needs a signed-in user.
TRUSTED_LOCAL = User(emp_id=None, name="Local test runner", role="hr")

# The user of the question being answered. agent.ask() sets it for each question.
CURRENT_USER: ContextVar[User | None] = ContextVar("current_user", default=None)

# MCP tools an employee may use, and the argument that must be their own ID.
OWN_ID_ONLY = {
    "get_employee": "emp_id",
    "get_leave_balance": "emp_id",
    "get_ticket_status": "emp_id",   # the server always filters by emp_id, even when a ticket number is given
    "create_ticket": "emp_id",
}


class AccessDenied(Exception):
    pass


def check_access(tool: str, arguments: dict) -> None:
    """Raise AccessDenied if the current user may not make this tool call."""
    user = CURRENT_USER.get()
    if user is None:
        raise AccessDenied("No signed-in user.")                  # fail closed
    if user.role == "hr":
        return
    if tool not in OWN_ID_ONLY:
        raise AccessDenied(f"Employees can't use {tool}.")       # deny by default
    requested = str(arguments.get(OWN_ID_ONLY[tool], "")).strip().upper()
    if requested != user.emp_id:
        raise AccessDenied(
            f"Access denied: {user.name} ({user.emp_id}) is signed in as an employee and can only "
            f"see or raise tickets for their own ID, not {requested or 'another employee'}. "
            "HR can help with other employees' records."
        )


def describe(user: User) -> str:
    """The signed-in user, for the system prompt."""
    if user.emp_id is None:
        return "The user is a trusted local tester with HR access. They must give an employee ID for employee questions."
    if user.role == "hr":
        return (f"The signed-in user is {user.name} ({user.emp_id}), HR staff: they may look up any employee. "
                f'"I", "me" and "my" mean {user.emp_id}.')
    return (f"The signed-in user is {user.name} ({user.emp_id}), an employee. \"I\", \"me\" and \"my\" mean "
            f"{user.emp_id}; use that ID without asking for it. Employees can only see their own records and "
            "raise tickets for themselves. If a tool says access is denied, say politely that they can only "
            "see their own details and that HR can help with anyone else's. Never guess another person's data.")
