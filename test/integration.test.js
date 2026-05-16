/**
 * Integration tests for ctx-manager tool flows.
 * Mocks PI platform APIs and verifies end-to-end behavior.
 * Run: node test/integration.test.js
 */

// ── Inline the TypeScript tool logic as JavaScript for testing ──

function getRole(entry) {
  const roles = ["user", "assistant", "system", "tool_call", "tool_result"];
  if (roles.includes(entry.type)) return entry.type;
  if (entry.type === "custom" && entry.customType && entry.customType !== "custom") return entry.customType;
  if (entry.role && roles.includes(entry.role)) return entry.role;
  const nestedMsg = entry.message;
  if (nestedMsg && typeof nestedMsg === "object") {
    if (typeof nestedMsg.role === "string" && roles.includes(nestedMsg.role)) return nestedMsg.role;
  }
  const data = entry.data;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const dataMsg = data.message;
    if (dataMsg && typeof dataMsg === "object") {
      if (typeof dataMsg.role === "string" && roles.includes(dataMsg.role)) return dataMsg.role;
    }
    for (const key of ["role", "type", "customType", "kind", "actor"]) {
      const val = data[key];
      if (typeof val === "string" && roles.includes(val)) return val;
    }
  }
  return "custom";
}

function getText(entry) {
  if (typeof entry.content === "string") return entry.content;
  if (Array.isArray(entry.content)) {
    return entry.content.map(part => {
      if (typeof part === "string") return part;
      if (part?.text) return part.text;
      if (part?.content) return part.content;
      return "";
    }).filter(Boolean).join(" ");
  }
  const nestedMsg = entry.message;
  if (nestedMsg && typeof nestedMsg === "object") {
    if (typeof nestedMsg.content === "string") return nestedMsg.content;
    if (typeof nestedMsg.text === "string") return nestedMsg.text;
    if (Array.isArray(nestedMsg.content)) {
      return nestedMsg.content.map(part => {
        if (typeof part === "string") return part;
        if (part?.text) return part.text;
        if (part?.content) return part.content;
        return "";
      }).filter(Boolean).join(" ");
    }
    return JSON.stringify(nestedMsg);
  }
  if (typeof entry.data === "string") return entry.data;
  if (entry.data && typeof entry.data === "object") {
    const data = entry.data;
    if (typeof data.content === "string") return data.content;
    if (typeof data.text === "string") return data.text;
    if (typeof data.message === "string") return data.message;
    if (data.message && typeof data.message === "object") {
      if (typeof data.message.content === "string") return data.message.content;
      if (typeof data.message.text === "string") return data.message.text;
      if (Array.isArray(data.message.content)) {
        return data.message.content.map(part => {
          if (typeof part === "string") return part;
          if (part?.text) return part.text;
          if (part?.content) return part.content;
          return "";
        }).filter(Boolean).join(" ");
      }
    }
    if (Array.isArray(data.content)) {
      return data.content.map(part => {
        if (typeof part === "string") return part;
        if (part?.text) return part.text;
        if (part?.content) return part.content;
        return "";
      }).filter(Boolean).join(" ");
    }
    return JSON.stringify(data);
  }
  if (typeof entry.text === "string") return entry.text;
  if (typeof entry.message === "string") return entry.message;
  return "";
}

function getPreview(entry, maxLen = 120) {
  let text = getText(entry);
  text = text.replace(/\s+/g, " ").trim();
  if (text.length > maxLen) text = text.slice(0, maxLen - 3) + "...";
  if (text) return text;
  try {
    const raw = JSON.stringify(entry);
    if (raw && raw !== "{}") {
      const hint = raw.replace(/\s+/g, " ").trim();
      if (hint.length > maxLen) return hint.slice(0, maxLen - 3) + "...";
      return hint;
    }
  } catch { /* ignore */ }
  return "(no preview)";
}

function findPairedIndex(branch, targetIndex, targetRole) {
  if (targetRole === "user") {
    for (let i = targetIndex + 1; i < branch.length; i++) {
      const role = getRole(branch[i]);
      if (role === "tool_call" || role === "tool_result") return -1;
      if (role === "assistant") return i;
    }
  } else if (targetRole === "assistant") {
    for (let i = targetIndex - 1; i >= 0; i--) {
      const role = getRole(branch[i]);
      if (role === "tool_call" || role === "tool_result") return -1;
      if (role === "user") return i;
    }
  }
  return -1;
}

function applyFilteredBranch(sessionManager, filtered) {
  const sm = sessionManager;
  if (!sm) return false;
  if (typeof sm.setBranch === "function") {
    try { return !!sm.setBranch(filtered); } catch { /* ignore */ }
  }
  if (typeof sm.replaceBranch === "function") {
    try { return !!sm.replaceBranch(filtered); } catch { /* ignore */ }
  }
  if (typeof sm.updateBranch === "function") {
    try { return !!sm.updateBranch(filtered); } catch { /* ignore */ }
  }
  if (typeof sm.splice === "function") {
    try { sm.splice(0, sm.length, ...filtered); return true; } catch { /* ignore */ }
  }
  if (sm.branch !== undefined) {
    try { sm.branch = filtered; return true; } catch { /* ignore */ }
  }
  if (sm.entries !== undefined) {
    try { sm.entries = filtered; return true; } catch { /* ignore */ }
  }
  return false;
}

// ── Reconstruct context_remove logic as a pure function for testing ──

function contextRemove(params, branch) {
  const total = branch.length;
  const removed = [];
  const lastIndex = total - 1;

  if (params.indexFromEnd !== undefined) {
    const target = total - 1 - params.indexFromEnd;
    if (target < 0 || target >= total) {
      return { error: "index out of range", removed: [] };
    }
    if (target === lastIndex) {
      return { error: "cannot remove current instruction", removed: [] };
    }
    const role = getRole(branch[target]);
    if (role === "system") return { error: "protected entry: system", removed: [] };
    if (role === "tool_call" || role === "tool_result") {
      return { error: "protected entry: tool pair", removed: [] };
    }
    removed.push(target);
    if (params.removePair) {
      const pairIndex = findPairedIndex(branch, target, role);
      if (pairIndex !== -1 && pairIndex !== lastIndex && !removed.includes(pairIndex)) {
        const pairRole = getRole(branch[pairIndex]);
        if (pairRole !== "system" && pairRole !== "tool_call" && pairRole !== "tool_result") {
          removed.push(pairIndex);
        }
      }
    }
  } else if (params.role || params.contentMatch !== undefined) {
    const found = [];
    for (let i = total - 2; i >= 0; i--) {
      const entry = branch[i];
      const role = getRole(entry);
      if (params.role && role !== params.role) continue;
      const text = getText(entry).toLowerCase();
      const match = (params.contentMatch !== undefined && params.contentMatch !== "")
        ? text.includes(params.contentMatch.toLowerCase())
        : true;
      if (!match) continue;
      found.push(i);
      if (!params.all) break;
    }
    if (found.length === 0) {
      return { error: "no match", removed: [] };
    }
    for (const idx of found) {
      const foundRole = getRole(branch[idx]);
      if (foundRole === "system") return { error: "protected entry: system", removed: [] };
      if (foundRole === "tool_call" || foundRole === "tool_result") {
        return { error: "protected entry: tool pair", removed: [] };
      }
      if (!removed.includes(idx)) removed.push(idx);
      if (params.removePair) {
        const pairIndex = findPairedIndex(branch, idx, foundRole);
        if (pairIndex !== -1 && pairIndex !== lastIndex && !removed.includes(pairIndex)) {
          const pairRole = getRole(branch[pairIndex]);
          if (pairRole !== "system" && pairRole !== "tool_call" && pairRole !== "tool_result") {
            removed.push(pairIndex);
          }
        }
      }
    }
  } else {
    return { error: "missing parameters", removed: [] };
  }

  removed.sort((a, b) => b - a);
  const filtered = branch.filter((_, i) => !removed.includes(i));
  return { removed, filtered, newLength: filtered.length, was: total };
}

// ── Test harness ──

let passed = 0;
let failed = 0;

function assertEq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`  ✗ ${label}\n    expected: ${e}\n    actual:   ${a}`);
    failed++;
  } else {
    console.log(`  ✓ ${label}`);
    passed++;
  }
}

// ── Tests ──

console.log("\n=== contextRemove: index from end ===");
const simpleBranch = [
  { type: "system", content: "sys" },
  { type: "user", content: "hello" },
  { type: "assistant", content: "hi there" },
  { type: "user", content: "bye" },
  { type: "assistant", content: "goodbye" },
];

let r = contextRemove({ indexFromEnd: 1 }, simpleBranch);
assertEq(r.removed, [3], "remove 2nd last (user 'bye')");
assertEq(r.newLength, 4, "branch shrinks by 1");

// Need a branch where the pair is NOT the last message (last = current instruction)
const pairBranch = [
  { type: "system", content: "sys" },
  { type: "user", content: "hello" },
  { type: "assistant", content: "hi there" },
  { type: "user", content: "bye" },
  { type: "assistant", content: "goodbye" },
  { type: "user", content: "final" },
];
r = contextRemove({ indexFromEnd: 2, removePair: true }, pairBranch);
assertEq(r.removed.sort((a, b) => a - b), [3, 4], "removePair removes user+assistant when not last");
assertEq(r.newLength, 4, "branch shrinks by 2");

r = contextRemove({ indexFromEnd: 0 }, simpleBranch);
assertEq(r.error, "cannot remove current instruction", "index 0 = current instruction blocked");

r = contextRemove({ indexFromEnd: 5 }, simpleBranch);
assertEq(r.error, "index out of range", "too far back");

r = contextRemove({ indexFromEnd: 4 }, simpleBranch);
assertEq(r.error, "protected entry: system", "cannot remove system");

console.log("\n=== contextRemove: role + content match ===");
const dupBranch = [
  { type: "user", content: "start" },
  { type: "assistant", content: "ok" },
  { type: "user", content: "password is secret123" },
  { type: "assistant", content: "noted" },
  { type: "user", content: "password is secret456" },
  { type: "assistant", content: "noted again" },
  { type: "user", content: "done" },
];

r = contextRemove({ role: "user", contentMatch: "password" }, dupBranch);
assertEq(r.removed, [4], "finds last user with 'password' (first match from end)");
assertEq(r.newLength, 6, "one removed");

r = contextRemove({ role: "user", contentMatch: "password", all: true }, dupBranch);
assertEq(r.removed.sort((a, b) => a - b), [2, 4], "all=true finds both password messages");
assertEq(r.newLength, 5, "two removed");

r = contextRemove({ contentMatch: "noted" }, dupBranch);
assertEq(r.removed, [5], "no role filter, finds last 'noted'");

r = contextRemove({ contentMatch: "noted", all: true }, dupBranch);
assertEq(r.removed.sort((a, b) => a - b), [3, 5], "all 'noted' messages removed");

r = contextRemove({ role: "user", contentMatch: "password", all: true, removePair: true }, dupBranch);
const sortedRemoved = r.removed.slice().sort((a, b) => a - b);
assertEq(sortedRemoved, [2, 3, 4, 5], "all password users + their paired assistants");
assertEq(r.newLength, 3, "four removed, leaves start+ok+done");

r = contextRemove({ role: "assistant", contentMatch: "does not exist" }, dupBranch);
assertEq(r.error, "no match", "missing content returns error");

console.log("\n=== contextRemove: tool pair protection ===");
const toolBranch = [
  { type: "user", content: "q1" },
  { type: "tool_call", content: {} },
  { type: "tool_result", content: "data" },
  { type: "assistant", content: "a1" },
];

r = contextRemove({ indexFromEnd: 2 }, toolBranch);
assertEq(r.error, "protected entry: tool pair", "cannot remove tool_call directly");

r = contextRemove({ indexFromEnd: 1 }, toolBranch);
assertEq(r.error, "protected entry: tool pair", "cannot remove tool_result directly");

// removePair on assistant when there's a tool pair between user and assistant
// The assistant itself IS removed; only its paired user is blocked by the tool boundary
const toolPairBranch = [
  { type: "user", content: "q1" },
  { type: "tool_call", content: {} },
  { type: "tool_result", content: "data" },
  { type: "assistant", content: "a1" },
  { type: "user", content: "q2" },
];
r = contextRemove({ indexFromEnd: 1, removePair: true }, toolPairBranch);
assertEq(r.removed, [3], "assistant removed, pair blocked by tool boundary");
assertEq(r.newLength, 4, "assistant removed, user kept due to tool boundary");

console.log("\n=== applyFilteredBranch ===");
let calls = [];
const mockSetBranch = { setBranch: (b) => { calls.push("setBranch"); return b; } };
assertEq(applyFilteredBranch(mockSetBranch, [1, 2]), true, "setBranch succeeds");
assertEq(calls, ["setBranch"], "setBranch was called");

const mockSplice = { splice: (...args) => { calls.push(["splice", args]); }, length: 5 };
assertEq(applyFilteredBranch(mockSplice, [1, 2]), true, "splice succeeds");
assertEq(calls[calls.length - 1], ["splice", [0, 5, 1, 2]], "splice called with correct args");

const mockProp = { branch: [] };
assertEq(applyFilteredBranch(mockProp, [1, 2]), true, "property assignment works");
assertEq(mockProp.branch, [1, 2], "branch property updated");

assertEq(applyFilteredBranch(null, []), false, "null returns false");
assertEq(applyFilteredBranch({}, []), false, "no matching API returns false");

console.log("\n=== contextRemove with applyFilteredBranch ===");
const mutableBranch = [
  { type: "user", content: "a" },
  { type: "assistant", content: "b" },
  { type: "user", content: "a" },
  { type: "assistant", content: "b" },
];
const fakeSessionManager = {
  branch: mutableBranch,
  setBranchCalled: false,
  setBranch(b) { this.branch = b; this.setBranchCalled = true; return true; }
};
r = contextRemove({ contentMatch: "a", all: true }, mutableBranch);
const applied = applyFilteredBranch(fakeSessionManager, r.filtered);
assertEq(applied, true, "setBranch on fakeSessionManager succeeds");
assertEq(fakeSessionManager.setBranchCalled, true, "setBranch was invoked");
assertEq(fakeSessionManager.branch.length, 2, "filtered branch has 2 entries");

// ── Summary ──
console.log(`\n${"=".repeat(40)}`);
console.log(`Results: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
console.log("All integration tests passed!");
