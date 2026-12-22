/** How a project's language looks: a short sign and a color (data colors). */
const LANGUAGES: Record<string, { label: string; short: string; color: string }> = {
  rust: { label: "Rust", short: "Rs", color: "#c9643b" },
  typescript: { label: "TypeScript", short: "TS", color: "#3178c6" },
  javascript: { label: "JavaScript", short: "JS", color: "#b89b12" },
  python: { label: "Python", short: "Py", color: "#3572a5" },
  go: { label: "Go", short: "Go", color: "#0a93ad" },
  java: { label: "Java", short: "Jv", color: "#b07219" },
  kotlin: { label: "Kotlin", short: "Kt", color: "#8b5cd6" },
  swift: { label: "Swift", short: "Sw", color: "#e0552f" },
  dart: { label: "Dart", short: "Da", color: "#0b8a86" },
  php: { label: "PHP", short: "Ph", color: "#6470a8" },
  ruby: { label: "Ruby", short: "Rb", color: "#a8323b" },
  elixir: { label: "Elixir", short: "Ex", color: "#6e4a7e" },
  "c++": { label: "C++", short: "C+", color: "#c2417c" },
  c: { label: "C", short: "C", color: "#5f6670" },
  "c#": { label: "C#", short: "C#", color: "#2f7d2a" },
  haskell: { label: "Haskell", short: "Hs", color: "#5e5086" },
  latex: { label: "LaTeX", short: "Tx", color: "#3d6117" },
  shell: { label: "Shell", short: "Sh", color: "#4d7a2c" },
  html: { label: "HTML", short: "Ht", color: "#cf4a28" },
};

/** Sign, color and name of a language; for the unknown the first letters of the project. */
export function languageSign(language: string, project = "Project"): { label: string; short: string; color: string } {
  return LANGUAGES[language] ?? { label: "Project", short: project.slice(0, 1).toUpperCase() + project.slice(1, 2), color: "#76767e" };
}
