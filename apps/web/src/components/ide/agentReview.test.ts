import { describe, expect, it } from "vite-plus/test";
import { agentPath, followTarget, type AgentEdit, type AgentCommand } from "./agentActivity";
import { rejectBlocks, reviewBlocks, undoRecordedEdits } from "./agentReview";
const edit = (patch: Partial<AgentEdit>) =>
  ({
    type: "file_change",
    id: "change",
    fileName: "a.ts",
    status: "completed",
    ...patch,
  }) as AgentEdit;
describe("agent review boundaries", () => {
  it("backs out sequential edits without changing adjacent work or CRLF endings", () => {
    const text = "user work\r\nnew one\r\nmiddle\r\nnew two\r\nlocal tail";
    const edits = [
      edit({ oldStr: "old one", newStr: "new one" }),
      edit({ oldStr: "old two", newStr: "new two" }),
    ];
    const before = undoRecordedEdits(text, edits, "a.ts", "/repo");
    expect(before).toBe("user work\r\nold one\r\nmiddle\r\nold two\r\nlocal tail");
    const blocks = reviewBlocks(before!, text);
    expect(blocks.map((b) => b.line)).toEqual([2, 4]);
    expect(rejectBlocks(text, blocks.slice(1))).toBe(text.replace("new two", "old two"));
    expect(rejectBlocks(text, blocks)).toBe(before);
    expect(rejectBlocks(text.replace("new one", "manual"), blocks)).toBeNull();
  });
  it("checks paths and exact postimages for patches, rejects ambiguous or truncated tool records", () => {
    const change = edit({ diffStr: "@@ -1,2 +1,2 @@\n-a\n+b\n end\n" });
    expect(undoRecordedEdits("b\nend\nmy line\n", [change], "a.ts", "/repo")).toBe(
      "a\nend\nmy line\n",
    );
    for (const current of ["b\nother\n", "b\nend\nb\nend\n"]) {
      expect(undoRecordedEdits(current, [change], "a.ts", "/repo")).toBeNull();
    }
    expect(undoRecordedEdits("b\nend\n", [change], "b.ts", "/repo")).toBeNull();
    expect(
      undoRecordedEdits(
        "b\nend\n",
        [edit({ diffStr: change.diffStr + "\n… output truncated for transport" })],
        "a.ts",
        "/repo",
      ),
    ).toBeNull();
    expect(
      undoRecordedEdits("b b", [edit({ oldStr: "a", newStr: "b" })], "a.ts", "/repo"),
    ).toBeNull();
    expect(
      undoRecordedEdits(
        "b",
        [edit({ oldStr: "a", newStr: "b", status: "failed" })],
        "a.ts",
        "/repo",
      ),
    ).toBeNull();
  });
  it("handles blank, inserted and removed lines including the final newline", () => {
    for (const [before, after] of [
      ["", "new"],
      ["a\n", "a"],
      ["a\nb\n", "a\n"],
      ["a\n\nc", "a\nb\nc"],
      ["abc", ""],
      ["a\nb", "a\nb\nc\n"],
    ] as const) {
      expect(rejectBlocks(after, reviewBlocks(before, after))).toBe(before);
    }
  });
  it("limits automatic navigation to the current folder and literal read commands", () => {
    expect(agentPath("/repo/folder/a.ts", "/repo")).toBe("folder/a.ts");
    for (const rejected of [
      "/other/a.ts",
      "../secret",
      "/repo/../sibling",
      "file:///outside",
      "~/.ssh",
      "a/.git/config",
    ]) {
      expect(agentPath(rejected, "/repo")).toBeNull();
    }
    const command = (input: string) =>
      ({ type: "command_execution", status: "running", input, id: "tool" }) as AgentCommand;
    expect(followTarget(command("sed -n '12,24p' src/app.ts"), "/repo")).toMatchObject({
      kind: "read",
      path: "src/app.ts",
      line: 12,
    });
    expect(followTarget(command("cat a.ts | head"), "/repo")?.kind).toBe("command");
    expect(followTarget(edit({ diffStr: "@@ -2,1 +2,2 @@\n a\n+b\n" }), "/repo")).toMatchObject({
      kind: "edit",
      line: 3,
    });
    expect(followTarget(edit({ status: "cancelled" }), "/repo")).toBeNull();
  });
});
