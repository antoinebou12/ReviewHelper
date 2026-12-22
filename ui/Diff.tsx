/** Original provider diff, as one column or side by side, with comments under their line. */
import { Fragment } from "react";
import { CommentCard } from "./FilePanel";
import type { Comment, FileChange, Section } from "./types";

type Kind = "hunk" | "context" | "added" | "deleted" | "meta";
type Line = { kind: Kind; text: string; old: number | null; new: number | null };
type Row = { left: Line | null; right: Line | null };

export function parsePatch(patch: string): Line[] {
  let old = 0,
    next = 0,
    started = false;
  return patch.split("\n").map((text) => {
    const hunk = text.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);
    if (hunk) {
      old = Number(hunk[1]);
      next = Number(hunk[2]);
      started = true;
      return { kind: "hunk", text, old: null, new: null };
    }
    // File headers come before the first hunk. Inside one, "--- x" is a deleted "-- x" line.
    if (!started || text.startsWith("\\"))
      return { kind: "meta", text, old: null, new: null };
    if (text.startsWith("+"))
      return { kind: "added", text: text.slice(1), old: null, new: next++ };
    if (text.startsWith("-"))
      return { kind: "deleted", text: text.slice(1), old: old++, new: null };
    return { kind: "context", text: text.slice(1), old: old++, new: next++ };
  });
}

/** Pair each run of removed lines with the added lines that replace it. */
function pairRows(lines: Line[]): Row[] {
  const rows: Row[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.kind !== "added" && line.kind !== "deleted") {
      rows.push({ left: line, right: line });
      i++;
      continue;
    }
    const removed: Line[] = [],
      added: Line[] = [];
    while (lines[i]?.kind === "deleted") removed.push(lines[i++]);
    while (lines[i]?.kind === "added") added.push(lines[i++]);
    for (let k = 0; k < Math.max(removed.length, added.length); k++)
      rows.push({ left: removed[k] ?? null, right: added[k] ?? null });
  }
  return rows;
}

const mark = (kind: Kind) =>
  kind === "added" ? "+" : kind === "deleted" ? "−" : " ";

function Side({ line, number }: { line: Line | null; number: "old" | "new" }) {
  const kind = line ? line.kind : "empty";
  return (
    <>
      <td className={`number ${kind}`}>{line?.[number] ?? ""}</td>
      <td className={kind}>
        <code>{line ? mark(line.kind) + (line.text || " ") : ""}</code>
      </td>
    </>
  );
}

export function Diff({
  file,
  comments,
  owners,
  split,
}: {
  file: FileChange;
  comments: Comment[];
  /** The feature that owns each hunk, when several features share the file. */
  owners: Section[];
  split: boolean;
}) {
  // A trailing newline in the patch is not a line of the file.
  const lines = file.patch ? parsePatch(file.patch.replace(/\n$/, "")) : [];
  const rows: Row[] = split
    ? pairRows(lines)
    : lines.map((line) =>
        line.kind === "deleted"
          ? { left: line, right: null }
          : { left: null, right: line },
      );
  const placed = new Set<Comment>();
  const commentsAt = (row: Row) => {
    // A comment on a deleted file refers to the old lines.
    const at = file.status === "deleted" ? row.left?.old : row.right?.new;
    if (at == null) return [];
    const found = comments.filter((c) => c.line === at && !placed.has(c));
    found.forEach((c) => placed.add(c));
    return found;
  };
  let hunk = -1;
  const body = rows.map((row, i) => {
    const line = (row.right ?? row.left)!;
    if (line.kind === "hunk") {
      hunk++;
      const owner = owners[hunk];
      return (
        <tr key={i} className="hunk">
          <td colSpan={split ? 4 : 3}>
            <code>{line.text}</code>
            {owner && <span className="tag">{owner.title}</span>}
          </td>
        </tr>
      );
    }
    if (line.kind === "meta")
      return (
        <tr key={i} className="hunk">
          <td colSpan={split ? 4 : 3}>
            <code>{line.text}</code>
          </td>
        </tr>
      );
    const notes = commentsAt(row);
    return (
      <Fragment key={i}>
        <tr>
          {split ? (
            <>
              <Side line={row.left} number="old" />
              <Side line={row.right} number="new" />
            </>
          ) : (
            <>
              <td className={`number ${line.kind}`}>{line.old ?? ""}</td>
              <td className={`number ${line.kind}`}>{line.new ?? ""}</td>
              <td className={line.kind}>
                <code>{mark(line.kind) + (line.text || " ")}</code>
              </td>
            </>
          )}
        </tr>
        {notes.length > 0 && (
          <tr className="note">
            <td colSpan={split ? 4 : 3}>
              {notes.map((c) => (
                <CommentCard key={c.id} comment={c} />
              ))}
            </td>
          </tr>
        )}
      </Fragment>
    );
  });
  const elsewhere = comments.filter((c) => !placed.has(c));
  return (
    <>
      {elsewhere.length > 0 && (
        <div className="file-comments">
          {elsewhere.map((c) => (
            <CommentCard key={c.id} comment={c} />
          ))}
        </div>
      )}
      {file.patch ? (
        <table
          className={`diff ${split ? "split" : ""}`}
          aria-label={`${split ? "Side-by-side diff" : "Diff"} for ${file.path}`}
        >
          <tbody>{body}</tbody>
        </table>
      ) : (
        <p className="empty">
          {file.patch_note || "This file has no text diff."}
        </p>
      )}
      {file.patch && file.patch_note && (
        <p className="patch-note">{file.patch_note}</p>
      )}
    </>
  );
}
