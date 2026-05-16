# ctx-manager-pi

Fine-grained conversation context management for PI.

Remove individual messages from the current LLM context window to save tokens
and fix context pollution — duplicate responses, wrong requests, broken outputs.

## Install

```bash
# Extension (tools + slash commands)
cp ext/ctx-manager.ts ~/.pi/agent/extensions/

# Skill (natural-language agent instructions)
cp -r skills/ctx-manager ~/.pi/agent/skills/
```

## Usage

### Slash Commands

| Command | Action |
|---------|--------|
| `/context list [n]` | List last n messages with index, role, preview |
| `/context remove last` | Remove last meaningful message |
| `/context remove user "<snippet>"` | Remove last user message matching snippet |
| `/context remove assistant "<snippet>"` | Remove last assistant message matching snippet |
| `/context forget` | Remove previous user↔assistant pair |
| `/context compact` | Compact context now |

### Natural Language

Just say what you want:
- "remove my last message"
- "remove your response about the duplicate snippet"
- "forget our last exchange"
- "compact context, keep only the plan"

The agent skill parses intent and calls the right tool.

## Tools

- `context_list` — list recent context messages
- `context_remove` — remove by index, role, or content match
- `context_compact` — compact with custom instructions

## Safety

- **Never removes the current instruction** without explicit confirmation
- **Never removes system messages**
- **Never breaks tool-call pairs**
- **`fromHistory` defaults to false** — persistent deletion is opt-in

## Limitations

Persistent history removal (`fromHistory: true`) is recorded as intent.
True deletion from platform storage depends on PI API support beyond
read-only `sessionManager.getBranch()`.

## Build & Install (C)

```bash
cd ctx-manager-pi
gcc -O2 -pthread -o installer installer.c
./installer install
```

Multi-threaded install of extension + skill to `~/.pi/agent/`.

```bash
./installer uninstall
```

Removes installed files.
