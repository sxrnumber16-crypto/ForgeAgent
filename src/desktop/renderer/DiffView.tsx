/**
 * Renders a unified diff with per-line colouring. Purely presentational:
 * the text comes from the core (show_diff / proposals / git diff), never
 * generated in the renderer.
 */
export function DiffView({ diff }: { diff: string }) {
  const lines = diff.split("\n");
  return (
    <div className="diff" role="group" aria-label="Unified diff">
      {lines.map((line, i) => {
        let cls = "line";
        if (line.startsWith("+") && !line.startsWith("+++")) cls += " add";
        else if (line.startsWith("-") && !line.startsWith("---")) cls += " del";
        else if (line.startsWith("@@")) cls += " hunk";
        else if (
          line.startsWith("diff ") ||
          line.startsWith("+++") ||
          line.startsWith("---") ||
          line.startsWith("index ")
        )
          cls += " head";
        return (
          <div key={i} className={cls}>
            {line === "" ? " " : line}
          </div>
        );
      })}
    </div>
  );
}
