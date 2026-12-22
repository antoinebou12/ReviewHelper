/** The change as a graph: files are cards, links are lines, and reviewed files light up. */
import { memo, useEffect, useMemo, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useReactFlow,
  useStore,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import { Check } from "lucide-react";
import { folderOf, layout, nameOf, NODE, type Size } from "./graph";
import {
  statusLabel,
  statusSymbol,
  type FileChange,
  type Relationship,
  type Review,
} from "./types";

type Card = Node<{
  path: string;
  file?: FileChange;
  reviewed: boolean;
  selected: boolean;
  faded: boolean;
  onSelect: (path: string) => void;
}>;

const FileCard = memo((props: NodeProps<Card>) => {
  const { data, sourcePosition, targetPosition } = props;
  const { path, file, reviewed, selected, faded, onSelect } = data;
  const status = file?.status ?? "unchanged";
  const total = file ? file.additions + file.deletions : 0;
  const body = (
    <>
      <span className="card-mark" aria-hidden="true">
        {reviewed ? <Check size={13} strokeWidth={3} /> : statusSymbol[status]}
      </span>
      <span className="card-text">
        <strong>{nameOf(path)}</strong>
        <small>{folderOf(path) || "Top level"}</small>
      </span>
      {file && total > 0 && (
        <span className="card-size" aria-hidden="true">
          <i style={{ height: `${(file.additions / total) * 100}%` }} />
          <b style={{ height: `${(file.deletions / total) * 100}%` }} />
        </span>
      )}
    </>
  );
  const className = `file-card ${status} ${reviewed ? "reviewed" : ""} ${selected ? "selected" : ""} ${faded ? "faded" : ""}`;
  return (
    <>
      <Handle
        type="target"
        position={targetPosition ?? Position.Left}
        isConnectable={false}
      />
      {file ? (
        <button
          className={className}
          title={path}
          aria-pressed={selected}
          aria-label={`${path}, ${statusLabel[status]}${reviewed ? ", reviewed" : ""}`}
          onClick={() => onSelect(path)}
        >
          {body}
        </button>
      ) : (
        <div className={className} title={`${path} (not changed)`}>
          {body}
        </div>
      )}
      <Handle
        type="source"
        position={sourcePosition ?? Position.Right}
        isConnectable={false}
      />
    </>
  );
});
const nodeTypes = { file: FileCard };

type Props = {
  review: Review;
  edges: Relationship[];
  /** Files of the chosen feature, or null for the whole change. */
  focus: string[] | null;
  selected: string | null;
  reviewed: Set<string>;
  onSelect: (path: string) => void;
};

function Canvas({ review, edges, focus, selected, reviewed, onSelect }: Props) {
  const flow = useReactFlow();
  const [hovered, setHovered] = useState<string | null>(null);
  const [context, setContext] = useState(false);
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  // The first canvas size picks the direction. Opening a file must not rearrange the graph.
  const [canvas, setCanvas] = useState<Size | null>(null);
  if (!canvas && width && height) setCanvas({ width, height });
  const files = useMemo(
    () => new Map(review.files.map((f) => [f.path, f])),
    [review],
  );
  const unchanged = useMemo(
    () => [
      ...new Set(
        edges.flatMap((e) => [e.source, e.target]).filter((p) => !files.has(p)),
      ),
    ],
    [edges, files],
  );
  const placed = useMemo(
    () =>
      layout(
        [...files.keys(), ...(context ? unchanged : [])],
        edges,
        canvas ?? { width: 1200, height: 800 },
      ),
    [files, unchanged, edges, context, canvas],
  );

  // What stands out: the hovered file's links, else the selected file's, else the feature.
  const pivot = hovered ?? selected;
  const lit = useMemo(() => {
    if (!pivot) return focus ? new Set(focus) : null;
    const set = new Set([pivot]);
    for (const e of edges) {
      if (e.source === pivot) set.add(e.target);
      if (e.target === pivot) set.add(e.source);
    }
    return set;
  }, [pivot, focus, edges]);

  const [nodes, setNodes, onNodesChange] = useNodesState<Card>([]);
  useEffect(() => {
    setNodes((current) => {
      const moved = new Map(current.map((n) => [n.id, n]));
      return [...placed.positions].map(([path, position]) => ({
        ...NODE,
        id: path,
        type: "file",
        sourcePosition: placed.down ? Position.Bottom : Position.Right,
        targetPosition: placed.down ? Position.Top : Position.Left,
        // Keep a card where the reader dragged it, unless the layout itself changed.
        position:
          moved.get(path)?.dragging === false
            ? moved.get(path)!.position
            : position,
        dragging: moved.get(path)?.dragging,
        data: {
          path,
          file: files.get(path),
          reviewed: reviewed.has(path),
          selected: selected === path,
          faded: !!lit && !lit.has(path),
          onSelect,
        },
      }));
    });
  }, [placed, files, reviewed, selected, lit, onSelect]);

  const lines: Edge[] = useMemo(
    () =>
      placed.edges.map((e) => {
        const on = pivot
          ? e.source === pivot || e.target === pivot
          : !!lit && lit.has(e.source) && lit.has(e.target);
        const done = reviewed.has(e.source) && reviewed.has(e.target);
        return {
          id: `${e.source}>${e.target}`,
          source: e.source,
          target: e.target,
          className: `${on ? "on" : ""} ${lit && !on ? "faded" : ""} ${done ? "done" : ""} ${e.kind === "inferred" ? "inferred" : ""}`,
          label: on && pivot ? e.label : undefined,
          zIndex: on ? 1 : 0,
          markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
        };
      }),
    [placed, pivot, lit, reviewed],
  );

  // Move to what the reader picked, keeping its direct links in view.
  useEffect(() => {
    const target = selected
      ? edges
          .flatMap((e) =>
            e.source === selected || e.target === selected
              ? [e.source, e.target]
              : [],
          )
          .concat(selected)
      : focus;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // The canvas also changes size when a file opens or a chat expands the app.
    const timer = setTimeout(
      () =>
        flow.fitView({
          nodes: target?.map((id) => ({ id })),
          // Leave room for the checkbox above and the zoom buttons on the left.
          padding: { top: "56px", left: "60px", right: "24px", bottom: "24px" },
          maxZoom: 1.1,
          minZoom: selected ? 0.55 : 0.1,
          duration: calm ? 0 : 450,
        }),
      60,
    );
    return () => clearTimeout(timer);
  }, [selected, focus, placed, width, height, flow]);

  return (
    <ReactFlow
      nodes={nodes}
      edges={lines}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      onNodeMouseEnter={(_, node) => setHovered(node.id)}
      onNodeMouseLeave={() => setHovered(null)}
      nodesFocusable={false}
      edgesFocusable={false}
      nodesConnectable={false}
      elementsSelectable={false}
      zoomOnDoubleClick={false}
      minZoom={0.1}
      maxZoom={2}
      onlyRenderVisibleElements={nodes.length > 150}
    >
      <Background gap={22} size={1.2} />
      <Controls showInteractive={false} position="bottom-left" />
      {nodes.length > 30 && (
        <MiniMap
          pannable
          zoomable
          ariaLabel="Overview of the graph"
          nodeClassName={(n) => {
            const data = (n as Card).data;
            return `${data.file?.status ?? "unchanged"} ${data.reviewed ? "reviewed" : ""}`;
          }}
        />
      )}
      {unchanged.length > 0 && (
        <label className="context-toggle">
          <input
            type="checkbox"
            checked={context}
            onChange={(e) => setContext(e.target.checked)}
          />
          Show {unchanged.length} unchanged{" "}
          {unchanged.length === 1 ? "file" : "files"} they use
        </label>
      )}
    </ReactFlow>
  );
}

export function ChangeGraph(props: Props) {
  return (
    <ReactFlowProvider>
      <Canvas key={props.review.id} {...props} />
    </ReactFlowProvider>
  );
}
