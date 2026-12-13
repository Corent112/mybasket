export type CommentBlock = { kind: "text" | "heading" | "bullets" | "numbers"; lines: string[] };

export function commentBlocks(text: string): CommentBlock[] {
  const blocks: CommentBlock[] = [];
  let previous: CommentBlock | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { previous = undefined; continue; }
    const heading = /^#{1,4}\s+(.+)$/u.exec(line);
    const bullet = /^[-*•]\s+(.+)$/u.exec(line);
    const number = /^\d+[.)]\s+(.+)$/u.exec(line);
    const kind = heading ? "heading" : bullet ? "bullets" : number ? "numbers" : "text";
    const content = (heading || bullet || number)?.[1] ?? line;
    if (previous?.kind === kind && kind !== "heading") previous.lines.push(content);
    else {
      previous = { kind, lines: [content] };
      blocks.push(previous);
    }
  }
  return blocks;
}

export function plainCommentText(text: string) {
  return commentBlocks(text).map(({kind, lines}) => lines.map((line, index) => {
    const content = line.replace(/\*\*([^*]+)\*\*/gu, "$1");
    return kind === "bullets" ? "• " + content : kind === "numbers" ? `${index + 1}. ${content}` : content;
  }).join("\n")).join("\n\n");
}
