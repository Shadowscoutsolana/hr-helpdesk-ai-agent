"""Check that RAG finds the right policy, and finds nothing for questions no policy covers.

    .venv\\Scripts\\python -m agent.check_rag

It also prints the raw distances, which is how MAX_DISTANCE in rag.py was chosen:
answerable questions must land below it, unanswerable ones above it.
"""

from agent.rag import MAX_DISTANCE, get_collection, search_policies

CHECKS = [
    # (question, file the best match should come from; None = no policy covers it)
    ("How many sick leaves do I get per year, and can they carry forward?", "leave_policy.md"),
    ("How do I connect to the VPN from home?", "vpn_remote_access.md"),
    ("Is E102 eligible to carry forward their unused annual leave?", "leave_policy.md"),
    ("My laptop screen is broken, what should I do?", "device_asset_policy.md"),
    ("Can I get a second monitor for my desk?", "device_asset_policy.md"),
    ("How do I report a lost work laptop?", "device_asset_policy.md"),
    ("I forgot my password and my account is locked", "password_account_security.md"),
    ("Can I work from home on Fridays?", "work_from_home_policy.md"),
    ("What is the hotel limit when I travel for work?", "expense_reimbursement_policy.md"),
    ("How do I report harassment by a colleague?", "code_of_conduct.md"),
    ("my vpn keeps disconnecting", "vpn_remote_access.md"),
    ("How many days of paternity leave do I get?", "leave_policy.md"),
    ("Can I accept a gift from a vendor?", "code_of_conduct.md"),
    ("How do I install Zoom?", "software_installation_faq.md"),
    ("What's the company's policy on bringing pets to the office?", None),
    ("What's the weather in Delhi today?", None),
    ("What is on the cafeteria menu today?", None),
    ("Does the company pay for a gym membership?", None),
    ("Who won the cricket match yesterday?", None),
]


def main() -> None:
    collection = get_collection()
    passed = 0
    for question, expected in CHECKS:
        raw = collection.query(query_texts=[question], n_results=1)
        best_file = raw["metadatas"][0][0]["source"]
        best_dist = raw["distances"][0][0]

        hits = search_policies(question)
        got = hits[0].source if hits else None
        ok = got == expected
        passed += ok
        shown = f"{hits[0].citation}" if hits else "nothing (agent says it doesn't know)"
        print(f"[{'PASS' if ok else 'FAIL'}] raw best {best_dist:.3f} {best_file:<32} | {question}")
        print(f"       -> {shown}")
    print(f"\n{passed}/{len(CHECKS)} checks passed (MAX_DISTANCE = {MAX_DISTANCE})")


if __name__ == "__main__":
    main()
