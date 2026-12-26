"""Quick check of the running MCP server, acting like the agent would.

Start the server first, then:
    .venv\\Scripts\\python mcp_server\\check_server.py              # read-only checks
    .venv\\Scripts\\python mcp_server\\check_server.py --ticket     # also creates one real ticket and updates ticket #1
"""

import asyncio
import json
import sys

from mcp import Client

URL = "http://127.0.0.1:8001/mcp"

CHECKS = [
    # (what we expect, tool, arguments)
    ("works",   "get_leave_balance", {"emp_id": "E102"}),
    ("works",   "get_leave_balance", {"emp_id": "E102", "leave_type": "annual"}),
    ("works",   "get_employee",      {"emp_id": "E105"}),
    ("refused", "get_employee",      {"emp_id": "E999"}),                          # does not exist
    ("refused", "get_employee",      {"emp_id": "E102'; DROP TABLE employees;--"}),  # SQL injection
    ("refused", "get_leave_balance", {"emp_id": "E102", "leave_type": "maternity"}), # not an allowed type
    ("works",   "get_ticket_status", {"emp_id": "E103"}),                       # the seeded ticket #1
    ("works",   "get_ticket_status", {"emp_id": "E103", "ticket_id": 1}),
    ("refused", "get_ticket_status", {"emp_id": "E102", "ticket_id": 1}),      # #1 is E103's, not E102's
    ("refused", "get_ticket_status", {"emp_id": "E103", "ticket_id": 0}),      # not a valid number
    # HR panel tools (the agent never sees these)
    ("works",   "list_tickets",      {}),
    ("works",   "list_employees",    {}),
    ("refused", "update_ticket",     {"ticket_id": 99999, "status": "resolved", "updated_by": "E110"}),  # no such ticket
    ("refused", "update_ticket",     {"ticket_id": 1, "status": "deleted", "updated_by": "E110"}),       # not a status
    ("refused", "update_ticket",     {"ticket_id": 1, "status": "resolved", "assigned_to": "E111", "updated_by": "E110"}),  # IT, not HR
    ("refused", "update_ticket",     {"ticket_id": 1, "status": "resolved", "assigned_to": "E999", "updated_by": "E110"}),  # nobody
]
TICKET_CHECKS = [
    ("works",   "create_ticket", {"emp_id": "E107", "category": "IT", "description": "Laptop screen is broken"}),
    ("refused", "create_ticket", {"emp_id": "E107", "category": "Finance", "description": "Need a refund"}),
    # changes the seeded ticket #1, then puts it back, clearing the note and assignee ("last updated by E110" stays)
    ("works",   "update_ticket", {"ticket_id": 1, "status": "in_progress", "note": "Checking the VPN logs", "assigned_to": "E109", "updated_by": "E110"}),
    ("works",   "update_ticket", {"ticket_id": 1, "status": "resolved", "note": "", "assigned_to": "", "updated_by": "E110"}),
]

def one_line(text: str) -> str:
    """Squeeze a tool's reply onto one line (drops pydantic's help links)."""
    try:
        return json.dumps(json.loads(text), separators=(", ", ": "))[:300]
    except json.JSONDecodeError:
        pass
    lines = [l.strip() for l in text.splitlines() if l.strip() and "errors.pydantic.dev" not in l]
    return " | ".join(lines)[:300]

async def main() -> None:
    checks = CHECKS + (TICKET_CHECKS if "--ticket" in sys.argv else [])
    async with Client(URL) as client:
        tools = await client.list_tools()
        print("Tools the agent will see:")
        for tool in tools.tools:
            print(f"  - {tool.name}: {tool.description.splitlines()[0]}")
        print()

        passed = 0
        for expected, name, args in checks:
            result = await client.call_tool(name, args)
            got = "refused" if result.is_error else "works"
            ok = got == expected
            passed += ok
            print(f"[{'PASS' if ok else 'FAIL'}] {name}({args}) -> {got}")
            print("       " + one_line(result.content[0].text))  # the text the LLM will read
        print(f"\n{passed}/{len(checks)} checks passed")

if __name__ == "__main__":
    asyncio.run(main())
