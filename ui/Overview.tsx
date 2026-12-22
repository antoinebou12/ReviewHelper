/** The dashboard: what changed, how big it is, where it lands and how far the review is. */
import { ArrowRight, ExternalLink, PartyPopper } from "lucide-react";
import { areasOf, closerLook, labelOf } from "./graph";
import { Markdown } from "./Markdown";
import { CommentCard } from "./FilePanel";
import {
  safeLink,
  statusLabel,
  type FileChange,
  type Relationship,
  type Review,
  type Status,
} from "./types";

export function Ring({
  value,
  size = 22,
  stroke = 3,
}: {
  /** Share done, 0 to 1. */
  value: number;
  size?: number;
  stroke?: number;
}) {
  const r = (size - stroke) / 2;
  const length = 2 * Math.PI * r;
  return (
    <svg className="ring" width={size} height={size} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} />
      {value > 0 && (
        <circle
          className="ring-value"
          cx={size / 2}
          cy={size / 2}
          r={r}
          strokeWidth={stroke}
          strokeDasharray={`${length * value} ${length}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      )}
    </svg>
  );
}

function BiggestChanges({
  review,
  onOpen,
}: {
  review: Review;
  onOpen: (path: string) => void;
}) {
  const top = [...review.files]
    .sort((a, b) => b.additions + b.deletions - a.additions - a.deletions)
    .slice(0, 8);
  const removed = Math.max(...top.map((f) => f.deletions), 0);
  const added = Math.max(...top.map((f) => f.additions), 0);
  const span = removed + added || 1;
  return (
    <section className="tile" aria-labelledby="biggest">
      <h2 id="biggest">Biggest changes</h2>
      <p>Lines removed to the left, added to the right.</p>
      <ul className="size-chart">
        {top.map((f) => (
          <li key={f.path}>
            <button onClick={() => onOpen(f.path)} title={f.path}>
              <span className="row-name">{labelOf(review, f.path)}</span>
              <span className="size-plot" aria-hidden="true">
                <span style={{ width: `${(removed / span) * 100}%` }}>
                  <i
                    className="removed"
                    style={{ width: `${(f.deletions / (removed || 1)) * 100}%` }}
                  />
                </span>
                <span style={{ width: `${(added / span) * 100}%` }}>
                  <i
                    className="added"
                    style={{ width: `${(f.additions / (added || 1)) * 100}%` }}
                  />
                </span>
              </span>
              <span className="row-numbers">
                {f.deletions > 0 && `−${f.deletions}`}{" "}
                {f.additions > 0 && `+${f.additions}`}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const SHOWN: Status[] = ["added", "modified", "deleted"];
const countOf = (files: FileChange[], status: Status) =>
  files.filter(
    (f) =>
      f.status === status || (status === "modified" && f.status === "renamed"),
  ).length;

function WhereItLands({ files }: { files: FileChange[] }) {
  const areas = areasOf(files);
  const most = Math.max(...areas.map((a) => a.files.length), 1);
  return (
    <section className="tile" aria-labelledby="where">
      <h2 id="where">Where it lands</h2>
      <p className="legend">
        {SHOWN.filter((s) => countOf(files, s)).map((s) => (
          <span key={s}>
            <i className={s} /> {statusLabel[s]}
          </span>
        ))}
      </p>
      <ul className="area-chart">
        {areas.map((area) => (
          <li
            key={area.name}
            title={SHOWN.filter((s) => countOf(area.files, s))
              .map((s) => `${countOf(area.files, s)} ${s}`)
              .join(", ")}
          >
            <span className="row-name">{area.name}</span>
            <span className="area-plot">
              <span style={{ width: `${(area.files.length / most) * 100}%` }}>
                {SHOWN.map((s) => {
                  const n = countOf(area.files, s);
                  return n ? (
                    <i key={s} className={s} style={{ flexGrow: n }}>
                      {n}
                      <span className="visually-hidden"> {s}</span>
                    </i>
                  ) : null;
                })}
              </span>
            </span>
            <span className="row-numbers">{area.files.length}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Overview({
  review,
  edges,
  reviewed,
  next,
  onOpen,
  onOpenFeature,
}: {
  review: Review;
  edges: Relationship[];
  reviewed: Set<string>;
  /** The next file to review, or undefined when everything is done. */
  next?: string;
  onOpen: (path: string) => void;
  onOpenFeature: (id: string) => void;
}) {
  const hints = closerLook(review, edges);
  const discussion = review.comments.filter((c) => !c.path);
  const done = reviewed.size;
  const total = review.files.length;
  const link = safeLink(review.url);
  return (
    <main className="overview" id="content">
      <section className="intro">
        <p className="source">
          {review.repository} #{review.number}
          {review.provider === "demo" && <span className="tag">Example</span>}
        </p>
        <h1>{review.title}</h1>
        <p className="by">
          {review.author} wants to merge <code>{review.head}</code> into{" "}
          <code>{review.base}</code>
        </p>
        {review.description && (
          <div className="description">
            <Markdown text={review.description} />
          </div>
        )}
        <div className="intro-actions">
          {next ? (
            <button className="button primary" onClick={() => onOpen(next)}>
              {done ? "Continue" : "Start reviewing"} <ArrowRight size={16} />
            </button>
          ) : (
            total > 0 && (
              <span className="all-done">
                <PartyPopper size={18} /> Every file is reviewed
              </span>
            )
          )}
          {link && (
            <a className="button" href={link} target="_blank" rel="noreferrer">
              Open original <ExternalLink size={14} />
            </a>
          )}
          {review.issues?.map((issue) => (
            <a
              key={issue.key}
              className="issue"
              href={safeLink(issue.url)}
              target="_blank"
              rel="noreferrer"
              title={`${issue.summary}${issue.loaded ? ` (${issue.status})` : ""}`}
            >
              {issue.key}
            </a>
          ))}
        </div>
      </section>

      <section className="tile progress-tile" aria-labelledby="progress">
        <div className="big-ring">
          <Ring value={total ? done / total : 0} size={132} stroke={12} />
          <span>
            <strong>{done}</strong> of {total}
          </span>
        </div>
        <div>
          <h2 id="progress">Files reviewed</h2>
          <ul className="feature-progress">
            {review.sections.map((s) => {
              const n = s.files.filter((f) => reviewed.has(f)).length;
              return (
                <li key={s.id}>
                  <button onClick={() => onOpenFeature(s.id)}>
                    <Ring value={n / s.files.length} />
                    <span className="row-name">{s.title}</span>
                    <span className="row-numbers">
                      {n}/{s.files.length}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      <BiggestChanges review={review} onOpen={onOpen} />
      <WhereItLands files={review.files} />

      {hints.length > 0 && (
        <section className="tile" aria-labelledby="closer">
          <h2 id="closer">Worth a closer look</h2>
          <p>Picked by simple rules, not by a model.</p>
          <ul className="hints">
            {hints.map((h) => (
              <li key={h.path}>
                <button onClick={() => onOpen(h.path)} title={h.path}>
                  <strong>{labelOf(review, h.path)}</strong>
                  <span>{h.reason}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(discussion.length > 0 || review.warnings.length > 0) && (
        <section className="wide">
          {discussion.length > 0 && (
            <details>
              <summary>Discussion ({discussion.length})</summary>
              {discussion.map((c) => (
                <CommentCard key={c.id} comment={c} />
              ))}
            </details>
          )}
          {review.warnings.length > 0 && (
            <details>
              <summary>
                What could not be imported ({review.warnings.length})
              </summary>
              <ul className="notices">
                {review.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
    </main>
  );
}
