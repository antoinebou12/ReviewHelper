/**
 * WebMCP: lets an AI agent in the browser use this page through named tools instead of clicks.
 * The draft spec registers tools on window.toolManager; Chromium 158 still has the earlier
 * document.modelContext.registerTool. Both are supported, and other browsers ignore this file.
 * https://webmachinelearning.github.io/webmcp/
 */
type Tool = {
  name: string;
  title: string;
  description: string;
  input?: Record<string, { type: string; description: string }>;
  readOnly?: boolean;
  /** The result contains text written by the pull request's author. */
  untrusted?: boolean;
  run: (input: any) => unknown;
};

/** Registers the tools and returns a function that removes them. */
export function registerTools(tools: Tool[]): () => void {
  const controller = new AbortController();
  const { signal } = controller;
  const current = (window as any).toolManager;
  const earlier =
    (document as any).modelContext ?? (navigator as any).modelContext;
  for (const tool of tools) {
    const properties = tool.input ?? {};
    const about = {
      title: tool.title,
      description: tool.description,
      inputSchema: {
        type: "object",
        properties,
        required: Object.keys(properties),
      },
      annotations: {
        readOnlyHint: !!tool.readOnly,
        untrustedContentHint: !!tool.untrusted,
      },
    };
    const execute = async (input: any) => tool.run(input ?? {});
    try {
      const done = current?.registerTool
        ? current.registerTool(
            {
              name: tool.name,
              naturalLanguageProperties: {
                ...about,
                outputSchema: { type: "object" },
              },
              execute,
            },
            { signal },
          )
        : earlier?.registerTool?.(
            { name: tool.name, ...about, execute },
            { signal },
          );
      // Registration can be refused by a permissions policy. The page works without it.
      Promise.resolve(done).catch(() => {});
    } catch {
      /* Same as above, for browsers that throw instead of rejecting. */
    }
  }
  return () => controller.abort();
}
