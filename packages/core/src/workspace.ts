/** A game-scoped seat workspace. File names are opaque keys, never host paths. */
import { tool, ToolRejected, type Tool } from "./agent.ts";
import { t } from "./schema.ts";

export class SeatWorkspace {
  private readonly files = new Map<string, string>();
  private readonly notes: string[] = [];

  /** Host/game only. Agents receive tools bound to one workspace, not this object. */
  mount(name: string, content: string): void {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name)) throw new Error("expected a flat virtual file name");
    this.files.set(name, content);
  }

  recentNotes(limit: number): string[] { return limit > 0 ? this.notes.slice(-limit) : []; }

  tools(options: { notebook: boolean }): Tool[] {
    const tools: Tool[] = [];
    if (this.files.size) tools.push(tool({
      name: "read_file", description: "Read a file mounted by the game for your seat. No host filesystem access.",
      params: t.object({ path: t.oneOf([...this.files.keys()].sort()) }),
      handler: ({ path }) => {
        const content = this.files.get(path);
        if (content === undefined) throw new ToolRejected("file unavailable");
        return content;
      },
    }));
    if (options.notebook) tools.push(tool({
      name: "notebook_write", description: "Write a short private note to yourself.", params: t.object({ note: t.str({ max: 600 }) }),
      handler: ({ note }) => { this.notes.push(note.trim()); return `saved (${this.notes.length} notes)`; },
    }), tool({
      name: "notebook_read", description: "Read your most recent private notes.", params: t.empty(),
      handler: () => this.notes.length ? this.recentNotes(20) : "(empty)",
    }));
    return tools;
  }
}
