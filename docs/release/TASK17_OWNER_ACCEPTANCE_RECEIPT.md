# Task 17 owner acceptance and preview stop receipt

**Owner functional acceptance: PASS**, reported **2026-12-13 at 20:20 ICT (UTC+07:00)** for the isolated Task 17 preview at `https://localhost:61444/login`.

The owner explicitly reported that self-change, independent-session revocation, target-only administrator reset, English/Vietnamese guidance and keyboard controls all passed. This receipt records those observations without repeating tests. The accepted preview used disposable synthetic accounts/data, independent browser contexts for session verification, and the approved isolated localhost certificate/key. It did not use live demo accounts or data.

Existing automated evidence: eight targeted PostgreSQL integration/security checks, 23 selected frontend unit tests and ten affected browser tests passed, alongside typecheck, lint, build and i18n coverage/interpolation checks. Additional scoped preview checks in independent Edge contexts confirmed failed-change preservation, all-target-session invalidation, administrator/unrelated-session preservation and EN/VI keyboard controls, with HTTPS validation enabled and no certificate warning or bypass. These are local results, not hosted CI.

## Preview shutdown

After owner acceptance, the existing `STOP-TASK17.cmd` exited **0**. Docker inspection confirmed **all five Task 17 preview containers stopped**. All unrelated containers retained their running states, start times and image identities; the current demo remained untouched. The disposable database volume, protected credential/certificate files and acceptance/verification evidence were retained. No deletion or cleanup of unrelated resources occurred.

## Review and publication boundary

Task 17's owner acceptance gate is recorded for this isolated preview. The task is not formally closed: the scoped diff and proposed commit remain for owner review, and commit/push/exact-commit hosted CI have not occurred. No live/current-demo deployment is claimed. No commit, push, merge or Task 18 work is authorized by this receipt. Task 35 release remains **NO-GO**, D09 remains **OPEN**, and the separate Windows `RevocationStatusUnknown` diagnostic remains unresolved. Frozen v1.0.0 candidate `116b88dcb5cb155bda4df5dfb790e1565f7f1f99` and its L04 acceptance evidence are preserved. Additional spending: **0 VND**.

Private owner-acceptance/stop evidence remains in the existing protected preview directory and ignored `.temp/task17-preview/owner-acceptance-and-stop.json`. No passwords, private key material, tokens or raw logs are included in the proposed public commit.
