import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createSourceLoader } from "./vite-source-loader.mjs";

const source = await createSourceLoader();
const { normalizeWorkLog, hasWorkLogChildren, isWorkLogFixed, validateWorkLogGraph, diffWorkLogLines } = await source.load("worklog-versions.ts");
after(() => source.close());

const day = (value) => new Date(2026, 10, value, 12).getTime();
const record = (overrides = {}) => ({ id: "a", taskId: "task", workDate: "2026-11-01", contentMarkdown: "original", progressPercent: null, createdAt: day(24), updatedAt: day(24), ...overrides });

test("legacy work logs become independent roots; work date does not determine fixing", () => {
  const a = normalizeWorkLog(record(), day(24));
  assert.equal(a.chainId, "a");
  assert.equal(a.parentId, null);
  assert.equal(a.fixed, false);
  assert.deepEqual(a.attachmentRefs, {});
  const b = normalizeWorkLog(record({ id: "b" }), day(24));
  assert.notEqual(a.chainId, b.chainId);
  assert.equal(normalizeWorkLog(a, day(25)).fixed, true);
});

test("next-day fixing runs once so explicitly unlocked historical leaves stay editable", () => {
  const fixed = normalizeWorkLog(record(), day(25));
  assert.equal(fixed.autoFixedAt, day(25));
  const unlocked = { ...fixed, fixed: false };
  assert.equal(normalizeWorkLog(unlocked, day(29)).fixed, false);
  assert.equal(normalizeWorkLog(unlocked, day(29)).autoFixedAt, day(25));
});

test("recycled children force parent fixing until they are permanently removed", () => {
  const parent = normalizeWorkLog(record(), day(24));
  const child = record({ id: "b", chainId: "a", parentId: "a", deletedAt: day(24) });
  assert.equal(hasWorkLogChildren("a", [parent, child]), true);
  assert.equal(isWorkLogFixed(parent, [parent, child], day(24)), true);
  assert.equal(hasWorkLogChildren("a", [parent]), false);
  assert.equal(normalizeWorkLog(child, day(25)).fixed, false);
});

test("record graphs allow branches and reject cycles, duplicate IDs, missing or foreign parents", () => {
  const root = record({ chainId: "a" });
  const b = record({ id: "b", parentId: "a", chainId: "a" });
  const c = record({ id: "c", parentId: "a", chainId: "a" });
  assert.doesNotThrow(() => validateWorkLogGraph([root, b, c]));
  assert.throws(() => validateWorkLogGraph([root, root]), /重复/);
  assert.throws(() => validateWorkLogGraph([b]), /来源缺失/);
  assert.throws(() => validateWorkLogGraph([root, { ...b, taskId: "other" }]), /同一任务/);
  assert.throws(() => validateWorkLogGraph([{ ...root, parentId: "b" }, b]), /循环/);
  assert.throws(() => validateWorkLogGraph([{ ...root, fixed: true, deletedAt: day(24) }]), /固定记录不能/);
  assert.throws(() => validateWorkLogGraph([{ ...root, fixed: false, deletedAt: day(24) }, b]), /来源记录不能位于回收站/);
});

test("line comparison reconstructs both original and changed Markdown without HTML interpretation", () => {
  const before = "# title\n<script>old</script>\nkeep\nlast";
  const after = "# title\n<script>new</script>\nkeep\nadded\nlast";
  const diff = diffWorkLogLines(before, after);
  assert.equal(diff.filter((line) => line.kind !== "added").map((line) => line.text).join("\n"), before);
  assert.equal(diff.filter((line) => line.kind !== "removed").map((line) => line.text).join("\n"), after);
  assert.ok(diff.some((line) => line.kind === "equal" && line.text === "keep"));
});

test("large rewrites have a bounded comparison cost and preserve unchanged outer context", () => {
  const before = ["header", ...Array.from({ length: 1500 }, (_, i) => `before-${i}`), "footer"].join("\n");
  const after = ["header", ...Array.from({ length: 1500 }, (_, i) => `after-${i}`), "footer"].join("\n");
  const diff = diffWorkLogLines(before, after);
  assert.equal(diff[0].kind, "equal");
  assert.equal(diff.at(-1).kind, "equal");
  assert.equal(diff.filter((line) => line.kind !== "added").map((line) => line.text).join("\n"), before);
  assert.equal(diff.filter((line) => line.kind !== "removed").map((line) => line.text).join("\n"), after);
});
