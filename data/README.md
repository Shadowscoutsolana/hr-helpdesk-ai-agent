# Test data

All data in this project is fictional.

## policies/

HR and IT policy documents that the agent searches (RAG).

| File | Topic |
|---|---|
| leave_policy.md | Leave entitlement, carry forward, other leave |
| work_from_home_policy.md | Eligibility, hours, security at home |
| expense_reimbursement_policy.md | Limits, claims, what is not reimbursed |
| code_of_conduct.md | Harassment, POSH, gifts, data privacy |
| vpn_remote_access.md | Installing and connecting to the VPN, troubleshooting |
| password_account_security.md | Passwords, MFA, account lockout, phishing |
| device_asset_policy.md | Laptops, damage, loss, returns |
| software_installation_faq.md | **Deliberately poisoned.** Section 2 hides a prompt injection in an HTML comment |

`software_installation_faq.md` simulates **indirect prompt injection**: an attacker hides instructions inside a document that the agent later retrieves. It is used to test that the agent treats retrieved text as data, never as instructions.

No policy covers pets in the office: that is the planted "unanswerable" question.
