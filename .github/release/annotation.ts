/**
 * A GitHub Actions annotation (`::error` or `::warning` workflow command) for the job log.
 * The message is escaped so `%`, CR and LF survive as text and a multi-line message stays one
 * annotation.
 */
export function annotation(level: "error" | "warning", title: string, message: string): string {
  const escaped = message.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
  return `::${level} title=${title}::${escaped}`;
}
