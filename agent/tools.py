"""The tools the agent can call.

  search_policies    local: RAG over the policy documents (agent/rag.py)
  get_employee       remote: MCP server -> Postgres (read-only user)
  get_leave_balance  remote: MCP server -> Postgres (read-only user)
  get_ticket_status  remote: MCP server -> Postgres (read-only user)
  create_ticket      remote: MCP server -> Postgres (ticket-writer user), max 1 per question

Every MCP call first passes check_access() (agent/access.py): employees only get their own data.

The MCP tools are NOT written here: they are discovered from the MCP server at start-up
(list_tools), so adding a tool to the server makes it available to the agent automatically,
except tools tagged meta={"audience": "hr_panel"}, which only the HR control panel uses.
"""

import os
from contextvars import ContextVar

from langchain_core.tools import BaseTool, StructuredTool, ToolException, tool
from mcp import Client

from agent.access import AccessDenied, check_access
from agent.rag import format_for_llm
from agent.rag import search_policies as rag_search

MCP_URL = os.getenv("MCP_URL", "http://127.0.0.1:8001/mcp")  # in Docker: http://mcp-server:8001/mcp

# Tickets created during the current question. A list (not a number) so every part
# of one request shares it; agent.ask() gives each question a fresh list.
TICKETS_THIS_TURN: ContextVar[list] = ContextVar("tickets_this_turn")
MAX_TICKETS_PER_TURN = 1


# ---------- Local tool: RAG ----------

@tool
def search_policies(query: str) -> str:
    """Search the company's HR and IT policy documents (leave, work from home, expenses,
    code of conduct, VPN, passwords, devices, software). Returns excerpts with citations,
    or NO_RELEVANT_POLICY if no policy covers the question.
    Write the query as a plain question about ONE topic, e.g. "How do I report a lost laptop?".
    If the user asks about several things, call this once for each of them."""
    return format_for_llm(rag_search(query))


# ---------- Remote tools: MCP bridge ----------
# This is what an "MCP adapter" does: ask the server which tools it has, and wrap each one
# as a LangChain tool whose job is to forward the call to the server.

def make_mcp_tool(name: str, description: str, schema: dict) -> BaseTool:
    async def call(**arguments) -> str:
        try:
            check_access(name, arguments)  # authorization, in code: employees only get their own data
        except AccessDenied as exc:
            raise ToolException(str(exc)) from None  # the model sees why, and tells the user
        if name == "create_ticket":  # tool-level guardrail: no mass ticket creation
            made = TICKETS_THIS_TURN.get([])
            if len(made) >= MAX_TICKETS_PER_TURN:
                raise ToolException("Only one ticket can be created per request.")
            made.append(arguments)

        async with Client(MCP_URL) as client:
            result = await client.call_tool(name, arguments)
        text = "\n".join(block.text for block in result.content if hasattr(block, "text"))
        if result.is_error:
            raise ToolException(text)  # the LLM sees the message and can tell the user
        return text

    return StructuredTool(
        name=name,
        description=description,
        args_schema=schema,          # the JSON schema from the server: types, patterns, allowed values
        coroutine=call,
        handle_tool_error=True,      # ToolException -> message to the LLM instead of a crash
    )


async def load_mcp_tools() -> list[BaseTool]:
    """Discover the MCP server's tools. Raises ConnectionError if the server isn't running."""
    try:
        async with Client(MCP_URL) as client:
            listed = await client.list_tools()
    except Exception as exc:
        raise ConnectionError(
            f"Cannot reach the MCP server at {MCP_URL}. Start it with: "
            ".venv\\Scripts\\python mcp_server\\server.py"
        ) from exc
    return [
        make_mcp_tool(t.name, t.description or "", t.input_schema)
        for t in listed.tools
        if not is_hr_panel_tool(t)
    ]


def is_hr_panel_tool(t) -> bool:
    """Tools for the HR control panel (list every ticket, change a ticket) are never given to the model,
    for HR either: the panel calls them directly, after app.py has checked the HR role."""
    return (t.meta or {}).get("audience") == "hr_panel"


async def load_all_tools() -> list[BaseTool]:
    return [search_policies, *await load_mcp_tools()]
