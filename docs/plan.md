# Plan: Context-Manage

## Task 1: Write Extension (`extensions/context-manage.ts`)
- Goal: Provide tools and slash commands for fine-grained context management.
- Context: PI extension API pattern seen in `context-workflow.ts` and `slash-command.ts`.
- Approach: Implement `context_list`, `context_remove`, `context_compact` tools plus `/context` slash commands.
- Acceptance criteria: Extension compiles, registers all tools/commands, and handles safety checks.
- Verify: Check TypeScript syntax by reading the file; no runtime test harness available for PI extensions.

## Task 2: Write Skill (`skills/context-manage/SKILL.md`)
- Goal: Teach the agent to use the extension tools via natural language.
- Context: Skill format from `skills/plan/SKILL.md` and `skills/implement/SKILL.md`.
- Approach: Write agent instructions, examples, and safety rules in standard skill format.
- Acceptance criteria: Skill is user-invocable, has clear argument hint, and covers all removal scenarios.
- Verify: Read the skill file for completeness and consistency with the extension.

## Task 3: Review & Commit
- Goal: Ensure both files are consistent and follow repo conventions.
- Context: Spec and plan in `docs/context-manage/`.
- Approach: Review for safety rules, naming, and API usage.
- Acceptance criteria: No contradictions between skill and extension; safety invariants match.
- Verify: Manual read-through of both files.
