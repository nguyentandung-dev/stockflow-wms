# Task 16 Local/Demo acceptance receipt

2026-12-13 (Asia/Saigon). The owner explicitly confirmed that Task 16 functional acceptance passed on Local/Demo, following the separately accepted Account UI and approved V43 deployment. This records the owner's result; no manual checks were repeated to record it.

Accepted scope: own-account display name, EN/VI language and display timezone; saved preferences and reset across reload/fresh login; browser/account language precedence and logout; separate browser/account reset scopes; timestamp display without business-date changes; concurrent-edit 409 with retained drafts and explicit reload/discard; unchanged username, roles and warehouse permissions.

The owner authorized exactly two focused commits (profile/preferences with additive V43, then the approved backup verifier/producer fixes and tests), one normal push to `feat/task16-profile-preferences`, and a PR with exact-commit hosted CI verification. Hosted CI remains pending at this receipt's commit; its actual tested SHA and conclusion must be reported after completion. Functional acceptance alone does not close the hosted CI gate.

Existing verification: profile API and V42-to-V43 preservation tests passed on disposable PostgreSQL. The prior full backend run had 451 tests with two inventory failures; both corrected inventory methods subsequently passed targeted verification. Frontend typecheck, lint, 78 unit tests, build and the final three affected Chromium tests passed. Approved Local/Demo deployment applied V43 once and verified trusted HTTPS, business reads, profile save/reset and stale-version rejection. These are prior results, not new runs in this receipt.

The named pre-V43 backup `20261213T065407Z-3fc0e73a7350` passed authentication but its signed V43 inventory does not match its captured V42 history. Strict V42 compatibility remains rejected. The producer fix derives inventory from the completed dump's captured Flyway history and validates source checksums; historical authentication does not authorize restore or waive exact restore compatibility. Existing backup metadata and ciphertext remain unchanged.

No merge, further deployment, Local/Demo backup rerun, release, or Task 17 is authorized or performed by this publication. Unrelated changes, local backups, private configuration, logs and temporary artifacts are excluded. Task 13 and frozen v1.0.0 retain their existing status.
