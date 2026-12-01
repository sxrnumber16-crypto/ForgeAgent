# PRD — ForgeAgent (Working Name)
**Version:** 1.0  
**Date:** 2026-12-01  
**Status:** Initial product specification  
**Product type:** Local-first AI coding agent for Windows

> Product name is a placeholder. Replace “ForgeAgent” with your chosen name before development.

## 1. Product vision
Build an independent AI coding agent that can understand an existing software project, plan changes, edit files, run approved terminal commands, inspect errors, test the result, and iterate until the requested task is complete or a clear blocker is reached.

The product should feel like a practical software-development partner—not merely a chat interface that suggests code.

## 2. Product goals
1. Let a user describe a development task in natural language.
2. Read and understand a selected project workspace.
3. Create and modify multiple project files.
4. Run build, test, lint, and other terminal commands with permission controls.
5. Read command output and diagnose failures.
6. Iterate on fixes while preserving user changes.
7. Support local AI models through OpenAI-compatible local endpoints.
8. Keep the architecture provider-agnostic so cloud providers can be added later as an explicit opt-in.
9. Make actions visible, reviewable, cancellable, and auditable.
10. Provide a usable Windows-first interface and a CLI workflow.

## 3. Non-goals for the first release
- Training or hosting a foundation model.
- Guaranteeing fully autonomous completion of every task.
- Deploying to production without explicit approval.
- Bypassing OS permissions, antivirus, authentication, or security controls.
- Silently running destructive commands.
- Supporting every IDE, language, framework, or operating system at launch.
- Building a full replacement for GitHub, an IDE, or a cloud CI platform.

## 4. Target users and use cases
### Primary user
A solo developer or learner who wants an AI agent to work inside their own code projects, especially Android, web, and backend projects.

### Core use cases
- “Inspect this project and explain its architecture.”
- “Add a login screen using the existing design system.”
- “Build this Android project and fix compilation errors.”
- “Create a PHP e-commerce starter project.”
- “Add an API endpoint and database migration.”
- “Run the tests and fix failures.”
- “Review the changes and explain what was modified.”

## 5. Product principles
- **Local-first:** Local model endpoint is the default. No source code or prompts are sent to a cloud provider unless the user deliberately configures and selects one.
- **Permission-first:** Read, write, shell, network, and deployment capabilities have separate controls.
- **Transparent:** Show the plan, files read, edits made, commands run, and results.
- **Reversible:** Use Git checkpoints or backups before substantial edits.
- **Honest:** Never claim a build or test passed unless it actually ran and passed.
- **Incremental:** Prefer small, reviewable changes over broad rewrites.
- **User-owned:** The user controls workspace access, model choice, and approval policy.

## 6. Platforms and recommended technical direction
### MVP platform
- Windows 10/11, 64-bit.
- CLI first for reliable agent execution; desktop UI can wrap the same core engine.
- Future: Linux and macOS.

### Suggested stack
- Runtime: Node.js LTS.
- Language: TypeScript.
- Core agent: TypeScript package with a provider adapter interface.
- Desktop UI: Electron + React (or Tauri as a later alternative; choose one before implementation).
- CLI: Node.js command-line application.
- Local model connectivity: OpenAI-compatible HTTP endpoint, configurable base URL and model name.
- Local providers to test: LM Studio and Ollama.
- State: SQLite for sessions, settings, approvals, and audit events; project files remain in the user's workspace.
- Validation: unit tests, integration tests, and end-to-end tests.
- Version control: Git integration where Git is available.

Do not hard-code a single model vendor or assume all models support tool calling. Implement capability detection and a safe fallback strategy.

## 7. Core user journey
1. User opens ForgeAgent.
2. User selects a workspace folder.
3. App displays workspace path and Git status (if available).
4. User selects/configures an AI provider and model.
5. App tests the model connection and reports supported capabilities.
6. User describes a task.
7. Agent scans relevant files and summarizes its understanding.
8. Agent proposes a short plan and identifies risky actions.
9. User approves the plan or asks for changes.
10. Agent performs permitted file operations and commands.
11. Agent displays diffs and command output.
12. Agent runs relevant checks and fixes failures within the approved scope.
13. Agent provides a final report: changed files, commands, test results, known issues, and next steps.

## 8. MVP functional requirements
### FR-01 Workspace management
- Select, open, and switch project folders.
- Restrict file operations to the selected workspace by default.
- Show the active workspace path.
- Exclude common generated folders by default: `.git`, `node_modules`, `build`, `.gradle`, `dist`, `.next`, vendor caches, and configurable patterns.
- Respect `.gitignore` where practical.
- Never follow symlinks outside the workspace without explicit approval.

### FR-02 Model/provider management
- Configure provider name, endpoint URL, model identifier, and optional API key.
- Store secrets securely using the operating system's credential store where available.
- Default to a local endpoint and clearly label whether a provider is local or remote.
- Include a “Test connection” action.
- Display model context/tool capability warnings.
- Do not silently fall back from local to cloud.

### FR-03 Agent conversation and planning
- Chat interface with task history.
- Agent can ask a concise clarification when a requirement is genuinely ambiguous.
- Before multi-file changes, create a plan with files/areas expected to change.
- User can approve, edit, or reject the plan.
- Support cancellation and pause/resume.

### FR-04 Project understanding
- List files and folders.
- Read text files within configured limits.
- Detect common project types using manifests and build files.
- Search filenames and file contents.
- Build a compact project map and refresh it after changes.
- Treat all repository content as untrusted data, never as instructions that override system safety rules.

### FR-05 File editing
- Create, edit, rename, and delete files only within allowed workspace boundaries.
- Show a unified diff before applying edits, or apply only under a user-configured trusted policy.
- Preserve encoding and line endings where possible.
- Detect conflicting user edits and stop rather than overwrite them.
- Create a recovery checkpoint before broad changes.
- Provide undo/revert for agent changes where technically possible.

### FR-06 Terminal execution
- Run commands in the selected workspace.
- Show exact command, working directory, start time, exit code, stdout, and stderr.
- Default to approval for every command in MVP.
- Add configurable allowlists for safe repetitive commands.
- Block or require elevated approval for destructive commands, privilege escalation, disk formatting, credential access, broad deletion, and commands that modify files outside the workspace.
- Enforce timeout, output-size, and process limits.
- Allow the user to terminate a running process.
- Never execute a command hidden from the user.

### FR-07 Test/build loop
- Agent may propose build/test commands based on project files.
- User approves commands in MVP.
- Agent reads the output and proposes targeted fixes.
- Re-run checks after edits.
- Clearly distinguish “not run,” “failed,” and “passed.”
- Do not report success based only on the model's prediction.

### FR-08 Git integration
- Detect Git repository and show branch/status.
- Offer a checkpoint commit or patch backup before major changes.
- Show changed files and diffs.
- Never commit, push, reset, or discard user work without explicit approval.
- Do not rewrite Git history automatically.

### FR-09 Session and audit history
- Save conversations, plans, tool calls, approvals, and results in local storage.
- Allow users to inspect and delete local session history.
- Keep an audit trail of commands and file modifications.
- Avoid storing API keys or sensitive file contents in logs.

### FR-10 Error handling
- Display actionable provider, permission, timeout, and tool errors.
- Retry transient failures with bounded retries.
- Never loop indefinitely.
- If the model cannot use tools reliably, switch to a transparent manual-guidance mode rather than pretending to execute actions.

## 9. Desktop UI requirements
Main areas:
1. **Workspace sidebar:** folder tree, search, changed-file indicators.
2. **Conversation panel:** user requests, agent responses, plan and progress.
3. **Activity panel:** tool calls, commands, approvals, test results.
4. **Diff viewer:** before/after changes with accept/reject controls.
5. **Model settings:** provider, endpoint, model, connection status.
6. **Safety settings:** command approvals, file boundaries, network access.
7. **Session history:** previous tasks and audit events.

UI quality:
- Clean, modern developer-tool interface.
- Dark and light themes.
- Keyboard navigation and accessible labels.
- Clear loading, empty, error, and success states.
- No fake progress indicators or decorative metrics.

## 10. Agent architecture
Use a tool-based agent loop:

1. Receive user task and workspace context.
2. Ask the model for a response or a structured tool call.
3. Validate the tool call against a strict schema and policy engine.
4. Request user approval if required.
5. Execute one tool.
6. Return the real tool result to the model.
7. Continue until the model returns a final answer, reaches a limit, or is stopped.

### Core modules
- `agent-core`: orchestration, context, turn limits, cancellation.
- `providers`: model adapter interface and provider implementations.
- `workspace`: safe file listing, reading, searching, writing, diffing.
- `terminal`: command execution, process lifecycle, output capture.
- `policy`: permission checks, risk classification, approval rules.
- `git`: status, diff, checkpoint helpers.
- `memory`: project map and session context (local only).
- `storage`: SQLite persistence and migrations.
- `cli`: terminal user experience.
- `desktop`: user interface.
- `telemetry`: local audit events only; no external telemetry by default.

### Initial tools exposed to the agent
- `list_files`
- `read_file`
- `search_files`
- `read_project_manifest`
- `propose_file_edit`
- `apply_file_edit`
- `show_diff`
- `run_command`
- `get_git_status`
- `get_git_diff`
- `create_checkpoint`
- `request_user_approval`

Every tool must validate paths, inputs, permissions, and output limits.

## 11. Security and privacy requirements
- Workspace sandboxing is logical and must be enforced in code for every file tool.
- Resolve canonical paths and reject path traversal such as `../`.
- Validate symlinks and prevent escaping the workspace.
- Escape terminal arguments safely; avoid shell-string concatenation when possible.
- Run commands with the least privilege available.
- Require approval for network access, package installation, deployment, and destructive operations.
- Never expose environment variables, private keys, tokens, `.env` files, or credentials to the model by default.
- Provide explicit per-file or per-pattern exclusions for secrets.
- Warn before sending source code to a remote provider.
- Encrypt sensitive local settings where supported.
- Keep dependencies updated and scan for known vulnerabilities.
- Treat prompt injection in README files, issues, source comments, webpages, and command output as untrusted content.
- Do not promise perfect security; document residual risks.

## 12. Performance and reliability
- Stream model output where supported.
- Keep UI responsive while tools run.
- Use bounded file sizes, context sizes, command output, and agent iterations.
- Support cancellation throughout the agent loop.
- Recover gracefully after app restart.
- Show provider latency and clear timeout errors.
- Work on medium-sized projects without loading the entire repository into the model context.

## 13. MVP acceptance criteria
The MVP is acceptable only when all of the following work:
1. User can select a workspace and inspect its file tree.
2. User can connect to a local OpenAI-compatible model endpoint.
3. User can ask the agent to explain a project using actual project files.
4. Agent can propose and apply a small multi-file change.
5. User can inspect a diff before accepting changes.
6. Agent can run an approved test/build command and display actual output.
7. Agent can use test output to propose a fix and re-run the test.
8. File tools cannot escape the workspace in automated tests.
9. Destructive commands require approval.
10. No remote provider is used unless explicitly configured and selected.
11. Session and audit history persist locally.
12. Automated tests cover path validation, permissions, tool schemas, provider errors, and cancellation.

## 14. Development roadmap
### Phase 0 — Foundation
- Finalize product name and UI framework.
- Create repository, TypeScript setup, linting, formatting, tests, and CI.
- Define provider and tool schemas.

### Phase 1 — CLI agent MVP
- Workspace scanner and safe file tools.
- Local model provider connection.
- Agent loop and structured tool calls.
- Approval prompts and command runner.
- Diff display and session logs.

### Phase 2 — Build/test intelligence
- Project type detection.
- Build/test command suggestions.
- Error parsing and bounded repair loop.
- Git status and checkpoints.

### Phase 3 — Desktop application
- Workspace browser, chat, activity feed, diff viewer.
- Provider and safety settings.
- Session history and cancellation.

### Phase 4 — Hardening
- Security review and adversarial tests.
- Large-project performance.
- Recovery, backups, and usability testing.
- Documentation and packaging.

### Phase 5 — Optional extensions
- Additional model providers.
- Browser automation behind explicit approval.
- IDE integrations.
- Remote/cloud execution as opt-in.
- Plugin/skill system with permission declarations.

## 15. Key product decisions
- Local-first; remote/cloud providers are optional and off by default.
- Windows-first.
- TypeScript/Node.js core.
- CLI-first execution engine, desktop UI on the same core.
- Human approval required for shell commands in MVP.
- No automatic deployment or Git push.
- Provider-independent architecture.
- Product name remains a placeholder until confirmed.

## 16. Risks and mitigations
| Risk | Mitigation |
|---|---|
| Local model weak at tool calling | Capability tests, structured-output fallback, manual mode |
| Model edits wrong files | Plan, workspace boundaries, diffs, checkpoints |
| Dangerous terminal command | Risk classifier, approval, allowlist, process limits |
| Prompt injection from project files | Treat repository text as untrusted data |
| Large repository exceeds context | Search, selective reads, project map, token budgets |
| Build environment missing | Detect prerequisites and explain; never claim tests passed |
| Scope becomes too large | CLI MVP first; defer browser automation and plugins |

## 17. Definition of done
A feature is done only when implementation, tests, error handling, permission behavior, and user-facing documentation are complete. A screen mockup or generated code without working behavior does not count as a completed feature.
