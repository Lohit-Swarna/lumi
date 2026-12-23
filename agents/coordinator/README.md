# How this codebase was built: coordinator and workstreams

MeetMind AI's second milestone was developed by one coordinating engineer and five parallel
workstreams, each owning one directory so they could not create conflicting implementations:

| Workstream | Owned paths | Brief |
|---|---|---|
| Backend, AI, voice and research | `services/api`, `docs/architecture/api.md` | `../tasks/README.md` |
| Marketing website | `apps/website` | `../tasks/README.md` |
| Chrome extension (Meet Mode A) | `apps/extension`, `docs/integrations/google-meet-extension.md` | `../tasks/README.md` |
| Dashboard | `apps/dashboard` | `../tasks/README.md` |
| Desktop (Tauri) | `apps/desktop`, `docs/integrations/desktop.md` | `../tasks/README.md` |

The coordinator owned the shared contract (`docs/architecture/interfaces.md`), the design tokens
(`packages/ui`), root files, infrastructure, licensing and integration tests, and merged the work:
running every suite, the cross-component tests in `tests/integration`, and the Docker stack.

To work the same way: write the interface change into the contract first, give each workstream a
brief with its owned paths, and integrate with `make test`, `make smoke` and `make test-integration`.
