/** The first lines of a template as they will be filled in. */
export function TemplatePreview({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <pre className="template-preview" aria-label="Template preview" tabIndex={0}>
      {lines.slice(0, 40).join("\n")}
      {lines.length > 40 ? "\n…" : ""}
    </pre>
  );
}
