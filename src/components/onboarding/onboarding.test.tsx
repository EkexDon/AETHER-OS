import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "../../lib/commands/registry";
import { mockInvoke, resetMockState, setMockLatency } from "../../lib/mock/backend";
import { DEFAULT_PREFS, useOnboardingStore } from "../../lib/onboardingStore";
import { initialWizardState } from "../../lib/onboarding/wizard";
import { useAetherStore } from "../../lib/store";
import type { OnboardingState } from "../../types";
import { OnboardingWizard } from "./OnboardingWizard";
import { OllamaStatusItem } from "./OllamaStatusItem";
import { OllamaGuideModal } from "./OllamaGuideModal";
import { WhatsNewModal } from "./WhatsNewModal";
import changelog from "../../../CHANGELOG.md?raw";
import { releaseNotesFor } from "../../lib/onboarding/changelog";
import { APP_VERSION } from "../../lib/onboarding/appVersion";

const ONLINE = { ollama_online: true, openrouter_configured: false, claude_configured: false, vault_connected: false };

beforeEach(() => {
  vi.stubEnv("VITE_AETHER_MOCK", "1");
  setMockLatency(0);
  resetMockState();
  localStorage.clear();
  useOnboardingStore.setState({
    prefs: { ...DEFAULT_PREFS },
    wizardOpen: false,
    wizard: initialWizardState(),
    whatsNewOpen: false,
    ollamaGuideOpen: false,
    installedModels: null,
    pulls: {},
  });
  useAetherStore.setState({
    view: "editor",
    vaultPath: null,
    vaultStats: null,
    vaultNotes: [],
    health: ONLINE,
    provider: "ollama",
    modelByProvider: { ollama: "gemma2:2b", claude: "claude-opus-5-6", openrouter: "anthropic/claude-sonnet-4" },
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("OnboardingWizard", () => {
  const layout = () => document.querySelector(".ob-sky") as HTMLElement;
  const title = (name: string) => screen.getByRole("heading", { name });

  it("asks for notes and code, one question at a time", async () => {
    useOnboardingStore.getState().openWizard({ restart: true });
    render(<OnboardingWizard />);
    expect(title("Hello.")).toBeInTheDocument();
    expect(layout().dataset.sky).toBe("dawn");
    fireEvent.click(screen.getByRole("button", { name: "Get started" }));

    // Without a folder only skipping leads on.
    expect(title("Where do you keep your notes?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    const vault = (await screen.findByText("Obsidian Vault")).closest("li") as HTMLElement;
    fireEvent.click(within(vault).getByRole("button", { name: "Use" }));
    await waitFor(() => expect(useAetherStore.getState().vaultPath).toBe("/Users/demo/Documents/Obsidian Vault"));
    expect(await within(vault).findByText("In use")).toBeInTheDocument();

    // ← goes back, → continues (outside text fields).
    fireEvent.keyDown(layout(), { key: "ArrowLeft" });
    expect(title("Hello.")).toBeInTheDocument();
    fireEvent.keyDown(layout(), { key: "ArrowRight" });
    fireEvent.keyDown(layout(), { key: "ArrowRight" });
    expect(title("Where do you keep your code?")).toBeInTheDocument();

    const code = (await screen.findByText("Developer")).closest("li") as HTMLElement;
    fireEvent.click(within(code).getByRole("button", { name: "Remove Developer" }));
    expect(await within(code).findByRole("button", { name: "Add Developer" })).toBeInTheDocument();
    expect(useAetherStore.getState().projects).toEqual([]);
    fireEvent.click(within(code).getByRole("button", { name: "Add Developer" }));
    await waitFor(() => expect(useAetherStore.getState().projects.length).toBeGreaterThan(0));
  });

  it("can be skipped step by step and ends on Today", async () => {
    useOnboardingStore.getState().openWizard({ restart: true });
    render(<OnboardingWizard />);
    fireEvent.click(screen.getByRole("button", { name: "Get started" }));
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(title("Make it yours.")).toBeInTheDocument();
    expect(screen.getAllByText("(skipped)")).toHaveLength(3);
    fireEvent.click(screen.getByRole("switch", { name: /Look for updates once a day/ }));
    expect(useOnboardingStore.getState().prefs.autoCheckUpdates).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Cobalt" }));
    expect(document.documentElement.dataset.accent).toBe("cobalt");

    fireEvent.click(screen.getByRole("button", { name: "Start my day" }));
    await waitFor(() => expect(useOnboardingStore.getState().wizardOpen).toBe(false));
    expect(useAetherStore.getState().view).toBe("dashboard");
    const stored = await mockInvoke<OnboardingState>("cmd_onboarding_get_state");
    expect(stored.completed_at).not.toBeNull();
    expect(stored.skipped_steps).toEqual(["vault", "code", "ai"]);
  });

  it("sets up the agent on this computer or in the cloud", async () => {
    useOnboardingStore.setState({ wizardOpen: true, wizard: { index: 3, furthest: 3, skipped: [] } });
    render(<OnboardingWizard />);
    expect(title("Meet your agent.")).toBeInTheDocument();
    expect(await screen.findByText("Ready")).toBeInTheDocument(); // the installed default model
    act(() => useAetherStore.setState({ health: { ...ONLINE, ollama_online: false } }));
    expect(screen.getByRole("button", { name: "Check again" })).toBeInTheDocument();

    // A key for Claude; one of another provider is refused with the reason.
    fireEvent.click(screen.getByRole("radio", { name: "Claude" }));
    fireEvent.change(screen.getByLabelText("Claude API key"), { target: { value: "sk-or-v1-test" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This is an OpenRouter key");
    expect(useAetherStore.getState().provider).toBe("ollama");
    fireEvent.change(screen.getByLabelText("Claude API key"), { target: { value: "sk-ant-api03-test" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(useAetherStore.getState().provider).toBe("claude"));

    fireEvent.click(screen.getByRole("radio", { name: "OpenRouter" }));
    fireEvent.change(screen.getByLabelText("OpenRouter API key"), { target: { value: "sk-or-v1-test" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(useAetherStore.getState().provider).toBe("openrouter"));
  });

  it("only closes through a confirmed skip", async () => {
    useOnboardingStore.getState().openWizard({ restart: true });
    render(<OnboardingWizard />);
    fireEvent.keyDown(layout(), { key: "Escape" });
    const dialog = await screen.findByRole("dialog", { name: "Skip the setup?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep going" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Skip the setup?" })).not.toBeInTheDocument());
    expect(useOnboardingStore.getState().wizardOpen).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Skip setup" }));
    const again = await screen.findByRole("dialog", { name: "Skip the setup?" });
    fireEvent.click(within(again).getByRole("button", { name: "Skip setup" }));
    await waitFor(() => expect(useOnboardingStore.getState().wizardOpen).toBe(false));
    const stored = await mockInvoke<OnboardingState>("cmd_onboarding_get_state");
    expect(stored.skipped_steps).toEqual(["vault", "code", "ai"]);
  });

  it("shows the status item only when there is something to fix", () => {
    const { container, rerender } = render(<OllamaStatusItem />);
    expect(container).toBeEmptyDOMElement();

    act(() => useAetherStore.setState({ health: { ...ONLINE, ollama_online: false } }));
    rerender(<OllamaStatusItem />);
    fireEvent.click(screen.getByRole("button", { name: /Ollama offline/ }));
    expect(useOnboardingStore.getState().ollamaGuideOpen).toBe(true);

    act(() => {
      useAetherStore.setState({ health: ONLINE });
      useOnboardingStore.setState({ installedModels: ["llama3.2:1b"] });
    });
    rerender(<OllamaStatusItem />);
    expect(screen.getByRole("button", { name: /Model missing/ })).toBeInTheDocument();
  });

  it("explains how to install and start Ollama when it is offline", async () => {
    useAetherStore.setState({ health: { ...ONLINE, ollama_online: false } });
    useOnboardingStore.setState({ ollamaGuideOpen: true });
    render(<OllamaGuideModal />);
    expect(screen.getByRole("dialog", { name: "Ollama isn't running" })).toBeInTheDocument();
    expect(await screen.findByText("brew install ollama")).toBeInTheDocument();
    expect(screen.getByText("ollama serve")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Use Claude or OpenRouter" })).toBeInTheDocument();
  });

  it("offers the missing default model for download", async () => {
    useAetherStore.setState({ modelByProvider: { ollama: "llama3.1:8b", claude: "x", openrouter: "x" } });
    useOnboardingStore.setState({ ollamaGuideOpen: true });
    render(<OllamaGuideModal />);
    expect(await screen.findByRole("dialog", { name: "Model not installed" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Download/ }).length).toBeGreaterThan(0);
    expect(screen.getByRole("combobox", { name: "Installed models" })).toBeInTheDocument();
  });
});

describe("WhatsNewModal", () => {
  it("renders the bundled changelog section", async () => {
    // The section of the running version (or "Unreleased" while it has entries).
    const section = releaseNotesFor(changelog, APP_VERSION);
    expect(section).not.toBeNull();
    const heading = /^###\s+(.+)$/m.exec(section!.body)?.[1]?.trim();
    expect(heading).toBeTruthy();
    useOnboardingStore.setState({ whatsNewOpen: true });
    render(<WhatsNewModal />);
    expect(screen.getByRole("dialog", { name: /What's new/ })).toBeInTheDocument();
    // The Markdown renderer (with mermaid) is lazy-loaded; allow for a cold import.
    expect(await screen.findByRole("heading", { name: heading }, { timeout: 10_000 })).toBeInTheDocument();
    if (section!.version !== "Unreleased") {
      expect(screen.getByRole("dialog", { name: `What's new in ${section!.version}` })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(useOnboardingStore.getState().whatsNewOpen).toBe(false);
  }, 15_000);
});
