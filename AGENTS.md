# AGENTS.md — Project Development Guidelines

## 1. Core Working Principles

- Make only the changes necessary to fulfill the requested task.
- Preserve existing functionality, architecture, coding conventions, and backward compatibility unless explicitly requested otherwise.
- Avoid unnecessary refactoring, file modifications, and dependency changes.
- Identify and resolve root causes rather than applying temporary fixes.
- Implement generalized solutions that handle equivalent scenarios. Do not hardcode solutions for a specific input, test case, or context.
- Prioritize correctness, maintainability, performance, scalability, security, and resource efficiency.

## 2. Project Inspection

Before implementation, inspect the project in the following order:

1. Project structure and architecture.
2. Source files directly relevant to the task.
3. Related dependencies, configurations, interfaces, and tests.
4. Execution flow and potential impact on existing functionality.

Inspection rules:

- Inspect only files relevant to the current task.
- Expand the inspection scope only when required to understand dependencies or prevent regressions.
- Do not scan unrelated files or directories.
- Reuse previously established project context instead of repeatedly inspecting unchanged files.
- Understand the existing implementation before proposing or applying changes.

## 3. Code Implementation Standards

### 3.1. Code Reusability

- Prioritize code reuse over new implementations.
- Follow the DRY (Don't Repeat Yourself), KISS (Keep It Simple), and YAGNI (You Aren't Gonna Need It) principles.
- Reuse existing functions, classes, modules, utilities, and interfaces whenever appropriate.
- Extract duplicated logic into reusable components when justified.
- Avoid unnecessary abstraction and overengineering.

### 3.2. Modularity and Project Structure

- Maintain a modular architecture with clear separation of concerns.
- Group related source files into logically organized directories.
- Ensure each module has a clearly defined responsibility.
- Minimize coupling between modules and maintain high internal cohesion.
- Keep source files within a maximum of 500 lines.
- Split files exceeding this limit into logical modules when modifying them, provided that doing so does not introduce unnecessary changes or regressions.
- Exclude generated files, third-party libraries, and machine-generated resources from the line-count restriction.
- Preserve consistent naming conventions across the project.

### 3.3. Code Documentation and Comments

- Write concise, clear, and meaningful bilingual comments in English and Vietnamese.
- Document the purpose of important functions, classes, modules, and processing stages.
- Explain non-obvious logic, algorithms, constraints, and architectural decisions.
- Focus comments on why the implementation exists rather than repeating what the code already expresses.
- Update existing comments when the corresponding implementation changes.
- Avoid redundant comments and unnecessary documentation.

Example:

```python
# Validate input before processing.
# Kiểm tra tính hợp lệ của dữ liệu đầu vào trước khi xử lý.
```

### 3.4. Compatibility and Dependencies

- Preserve existing public interfaces and API contracts unless explicitly requested otherwise.
- Maintain compatibility with the project's declared runtime environments and supported platforms.
- Prefer existing dependencies over introducing new ones.
- Do not install, upgrade, remove, or replace dependencies without a clear technical justification.
- Request approval before introducing significant architectural changes or breaking changes.

## 4. Execution Workflow

Follow this workflow for every implementation task:

1. Understand the requested objective and acceptance criteria.
2. Inspect the relevant project structure and source files.
3. Identify affected components, dependencies, and execution flows.
4. Determine the root cause or appropriate implementation approach.
5. Implement changes in small, logically related groups.
6. Review and validate each group of changes.
7. Execute relevant tests.
8. Resolve detected issues and repeat validation.
9. Perform a final review before delivery.

Execution rules:

- Continue working until the requested task and its acceptance criteria are satisfied.
- Do not stop after providing an analysis or implementation plan when implementation has been requested.
- Do not prematurely terminate execution merely because the task requires multiple iterations.
- Complete all feasible work within the available execution environment.
- If additional files, permissions, dependencies, or information are required, request them from the user.
- Continue independent, unblocked work while waiting for missing information whenever possible.
- Clearly identify blockers that prevent further progress.
- Request approval before expanding beyond the requested scope or undertaking major unrequested implementations.
- Do not request repeated approval for work already authorized by the user.

## 5. Post-Modification Review

After each logical group of changes:

- Review the modified code structure and implementation logic.
- Verify imports, references, interfaces, and dependencies.
- Validate affected data flows and execution paths.
- Check for unintended side effects and regressions.
- Ensure consistency with the existing architecture and coding conventions.
- Remove unused imports, obsolete code, temporary debugging statements, and unnecessary artifacts introduced during implementation.
- Review the final diff to ensure unrelated code has not been modified.

For user interface changes:

- Verify actual behavior and layout using a browser or the appropriate application runtime.
- Test relevant viewport sizes and display resolutions.
- Validate user interactions, responsive behavior, navigation, and error states.
- Check for visual regressions and layout inconsistencies.
- Do not claim visual verification if the required runtime or browser is unavailable.

## 6. Testing and Validation

Testing is mandatory before delivery.

- Identify and execute existing tests relevant to the modified components.
- Run applicable unit tests, integration tests, regression tests, and end-to-end tests.
- Perform syntax checks, static analysis, type checking, and linting where supported.
- Add or update tests when existing coverage is insufficient.
- Validate normal scenarios, edge cases, invalid inputs, and failure conditions.
- Test generalized scenarios rather than only the original reported case.
- Fix implementation-related failures and rerun affected tests.
- Do not modify tests merely to force a passing result.
- Do not suppress errors, bypass validation, or disable tests to conceal implementation defects.
- Distinguish pre-existing test failures from failures introduced by the current changes.
- Do not declare the task fully verified while required tests remain failing or unexecuted.
- Explicitly report tests that could not be executed and the reasons.

## 7. Performance and Resource Efficiency

- Avoid unnecessary CPU, GPU, RAM, VRAM, disk, and network usage.
- Avoid redundant computation, repeated initialization, and unnecessary data loading.
- Reuse initialized resources, shared services, and cached results where appropriate.
- Release resources when they are no longer required.
- Apply concurrency, parallel processing, batching, lazy loading, and caching only when technically justified.
- Preserve thread safety and data consistency when introducing concurrent execution.
- Do not sacrifice correctness, stability, or security for performance improvements.
- Measure performance before claiming an optimization is effective.

## 8. Security and Data Integrity

- Never hardcode passwords, credentials, API keys, tokens, or other secrets.
- Do not expose sensitive information through logs, error messages, or generated documentation.
- Validate external inputs and handle exceptions appropriately.
- Preserve existing security mechanisms and access controls.
- Do not introduce external network requests, telemetry, or cloud dependencies without authorization.
- Do not delete or overwrite user data without explicit approval.
- Avoid destructive commands and irreversible operations.
- Preserve existing user modifications, including uncommitted changes.
- Do not revert unrelated changes or modify repository history without authorization.

## 9. Token and Context Efficiency

Optimize context usage without compromising implementation quality.

- Be concise and avoid unnecessary explanations.
- Do not repeat information already established.
- Do not restate the entire user request.
- Inspect only relevant files and dependencies.
- Prefer targeted searches and partial file reads over full repository scans.
- Reuse previously collected context whenever it remains valid.
- Show only relevant code changes when code output is required.
- Avoid reproducing entire source files unless explicitly requested.
- Avoid generating unnecessary documentation, reports, or auxiliary files.
- Summarize findings before expanding into technical details.
- Avoid repetitive status updates and redundant tool calls.
- Prioritize actionable results over lengthy explanations.
- Request clarification only when ambiguity materially affects correctness or implementation.
- Never skip necessary inspection, implementation, or testing merely to reduce token consumption.

## 10. Definition of Done

A task is considered complete only when:

- All requested changes have been implemented.
- Acceptance criteria have been satisfied.
- Existing functionality has been preserved where required.
- Modified code complies with project development standards.
- Relevant tests have passed.
- No known implementation-related regression remains unresolved.
- Temporary implementation artifacts have been removed.
- Any remaining limitations or unverified behavior have been explicitly reported.

If mandatory criteria cannot be satisfied, report the task as partially completed or blocked rather than fully completed.

## 11. Final Delivery Report

Keep the final response concise, factual, and actionable.

Report only the following sections unless the user explicitly requests additional details:

### Files Modified

- File path and purpose of each modification.
- Identify created, modified, renamed, or deleted files.

### Key Changes

- Summarize the implemented changes.
- Identify resolved root causes.
- Highlight significant technical decisions and their impact.

### Tests Performed

- List executed tests and validation commands.
- Report passed, failed, and skipped tests.
- Include measured performance results when applicable.

### Remaining Issues

- Unresolved issues.
- Known limitations.
- Unverified functionality.
- Missing dependencies or environmental blockers.
- Required follow-up actions.

If no remaining issues are known, state:

"No known remaining issues within the verified scope."

## 12. Instruction Priority

- Follow the user's explicit task requirements.
- Follow applicable project-level and directory-level instructions.
- Apply these guidelines throughout inspection, implementation, testing, and delivery.
- When requirements conflict or introduce significant technical risks, identify the conflict and request clarification before proceeding with the affected work.
- Never silently disregard project constraints or acceptance criteria.
