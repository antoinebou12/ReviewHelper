/** One file: what it is linked to, its diff with comments in place, and the button to move on. */
import { useEffect, useRef } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ExternalLink,
  Maximize2,
  Minimize2,
  X,
} from "lucide-react";
import { Diff } from "./Diff";
import { Markdown } from "./Markdown";
import { folderOf, hunkOwners, labelOf, nameOf, neighbours } from "./graph";
import {
  safeLink,
  statusLabel,
  type Comment,
  type Relationship,
  type Review,
} from "./types";

const BOT =
  /\[bot\]$|^(vercel|github-actions|dependabot|renovate|codecov|sonarcloud)/i;

export function CommentCard({ comment }: { comment: Comment }) {
  const link = safeLink(comment.url);
  return (
    <article className={`comment ${comment.resolved ? "resolved" : ""}`}>
      <header>
        <strong>{comment.author}</strong>
        {comment.resolved && (
          <span className="tag">
            <Check size={11} /> Resolved
          </span>
        )}
        {link && (
          <a
            href={link}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open the comment by ${comment.author}`}
          >
            <ExternalLink size={12} />
          </a>
        )}
      </header>
      {BOT.test(comment.author) ? (
        <details>
          <summary>Automated comment</summary>
          <Markdown text={comment.body} />
        </details>
      ) : (
        <Markdown text={comment.body} />
      )}
    </article>
  );
}

function Links({
  title,
  items,
  review,
  onOpen,
}: {
  title: string;
  items: { path: string; label: string }[];
  review: Review;
  onOpen: (path: string) => void;
}) {
  if (!items.length) return null;
  return (
    <div className="links" role="group" aria-label={title}>
      <span>{title}</span>
      {items.map(({ path, label }) =>
        review.files.some((f) => f.path === path) ? (
          <button key={path} title={`${label}: ${path}`} onClick={() => onOpen(path)}>
            {labelOf(review, path)}
          </button>
        ) : (
          <em key={path} title={`${path} (not changed)`}>
            {nameOf(path)}
          </em>
        ),
      )}
    </div>
  );
}

export function FilePanel({
  review,
  edges,
  path,
  order,
  reviewed,
  wide,
  onWide,
  onOpen,
  onClose,
  onReviewed,
}: {
  review: Review;
  edges: Relationship[];
  path: string;
  /** Every file in reading order. */
  order: string[];
  reviewed: boolean;
  wide: boolean;
  onWide: (wide: boolean) => void;
  onOpen: (path: string) => void;
  onClose: () => void;
  onReviewed: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Braces matter: scrollTo returns a promise in new browsers, which is not a cleanup function.
    scroller.current?.scrollTo(0, 0);
  }, [path]);
  const file = review.files.find((f) => f.path === path);
  if (!file) return null;
  const { uses, usedBy } = neighbours(edges, path);
  const index = order.indexOf(path);
  const comments = review.comments.filter(
    (c) => c.path && [file.path, file.previous_path].includes(c.path),
  );
  return (
    <aside className="file-panel" aria-label="Selected file">
      <header>
        <span className={`status ${file.status}`}>
          {statusLabel[file.status]}
        </span>
        <h2 title={path}>
          {nameOf(path)}
          <small>
            {file.previous_path && file.previous_path !== path
              ? `was ${file.previous_path}`
              : folderOf(path) || "Top level"}
          </small>
        </h2>
        <span className="line-counts">
          <span>{file.additions > 0 && `+${file.additions}`}</span>{" "}
          <span>{file.deletions > 0 && `−${file.deletions}`}</span>
        </span>
        <button
          className="icon-button wide-toggle"
          aria-label={wide ? "Show the graph" : "Widen, side by side"}
          title={wide ? "Show the graph" : "Widen, side by side"}
          onClick={() => onWide(!wide)}
        >
          {wide ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
        <button
          className="icon-button"
          aria-label="Close file"
          title="Close (Esc)"
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </header>
      <div className="file-body" ref={scroller} tabIndex={0} role="region" aria-label="File changes">
        <Links
          title="Uses"
          items={uses.map((e) => ({ path: e.target, label: e.label }))}
          review={review}
          onOpen={onOpen}
        />
        <Links
          title="Used by"
          items={usedBy.map((e) => ({ path: e.source, label: e.label }))}
          review={review}
          onOpen={onOpen}
        />
        <Diff
          file={file}
          comments={comments}
          owners={hunkOwners(review, path)}
          split={wide}
        />
      </div>
      <footer>
        <button
          className="icon-button"
          aria-label="Previous file"
          title="Previous file (K)"
          disabled={index <= 0}
          onClick={() => onOpen(order[index - 1])}
        >
          <ArrowLeft size={17} />
        </button>
        <span>
          {index + 1} of {order.length}
        </span>
        <button
          className="icon-button"
          aria-label="Next file"
          title="Next file (J)"
          disabled={index >= order.length - 1}
          onClick={() => onOpen(order[index + 1])}
        >
          <ArrowRight size={17} />
        </button>
        <button
          className={`button ${reviewed ? "" : "primary"} review-button`}
          aria-pressed={reviewed}
          onClick={onReviewed}
        >
          <Check size={16} /> {reviewed ? "Reviewed" : "Mark reviewed"}
          <kbd>R</kbd>
        </button>
      </footer>
    </aside>
  );
}
