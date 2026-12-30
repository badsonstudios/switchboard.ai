// Which files a tool call names. A Claude call names one; an AI whose one call
// is a whole patch (Codex) names several (issue 2347), and every reader of
// "which files" has to see them all.

/** The fields of `FeedBlock.tool` (and of its twin in the renderer) that name files. */
export interface ToolFileFields {
  filePath?: string;
  editPath?: string;
  files?: readonly string[];
}

/** Every file the call names, in the order it names them. */
export function toolFiles(tool: ToolFileFields | undefined): readonly string[] {
  if (tool?.files) return tool.files;
  const one = tool?.editPath ?? tool?.filePath;
  return one ? [one] : [];
}
