import { IconFile } from "./icons";

/**
 * Renders a unified diff with line numbers and per-line colouring.
 * Purely presentational: the text comes from the core (show_diff /
 * proposals / git diff), never generated in the renderer. Header lines
 * (diff --git / --- / +++ / Index:) are collapsed into the file header
 * bar; hunk headers reset the old/new line counters.
 */
export function DiffView({ diff }: { diff: string }) {
  const rawLines = diff.split("\n");
  if (rawLines.length > 1 && rawLines[rawLines.length - 1] === "") rawLines.pop();
  let headerPath: string | null = null;
  const body: Array<{ text: string; cls: string; oldNo: number | null; newNo: number | null }> = [];
  let oldNo = 0;
  let newNo = 0;

  const stripPrefix = (p: string): string => p.replace(/^[ab]\//, "").split("\t")[0] ?? p;

  for (const line of rawLines) {
    if (line.startsWith("diff --git ")) {
      const parts = line.split(" ");
      const bSide = parts[parts.length - 1];
      if (bSide) headerPath = stripPrefix(bSide);
      continue;
    }
    if (line.startsWith("+++ ")) {
      headerPath = stripPrefix(line.slice(4).trim());
      continue;
    }
    if (line.startsWith("--- ") || line.startsWith("index ") || line.startsWith("Index:")) {
      if (line.startsWith("Index:") && !headerPath) headerPath = line.slice(6).trim();
      continue;
    }
    if (line.startsWith("===")) continue;
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      body.push({ text: line, cls: "line hunk", oldNo: null, newNo: null });
      continue;
    }
    if (line.startsWith("+")) {
      body.push({ text: line.slice(1), cls: "line add", oldNo: null, newNo: newNo++ });
    } else if (line.startsWith("-")) {
      body.push({ text: line.slice(1), cls: "line del", oldNo: oldNo++, newNo: null });
    } else if (line.startsWith("\\")) {
      body.push({ text: line, cls: "line", oldNo: null, newNo: null });
    } else {
      body.push({
        text: line.startsWith(" ") ? line.slice(1) : line,
        cls: "line",
        oldNo: oldNo++,
        newNo: newNo++,
      });
    }
  }

  return (
    <div className="diff" role="group" aria-label="Unified diff">
      {headerPath ? (
        <div className="diff-head mono">
          <IconFile size={14} />
          {headerPath}
        </div>
      ) : null}
      <div className="diff-body">
        {body.map((l, i) => (
          <div key={i} className={l.cls}>
            <span className="ln">{l.oldNo ?? ""}</span>
            <span className="ln">{l.newNo ?? ""}</span>
            <span className="sign">
              {l.cls.includes("add") ? "+" : l.cls.includes("del") ? "−" : ""}
            </span>
            <span>{l.text === "" ? " " : l.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
