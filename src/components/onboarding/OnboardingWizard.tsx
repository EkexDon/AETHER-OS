import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { useOnboardingStore } from "../../lib/onboardingStore";
import { useAetherStore } from "../../lib/store";
import { isEditableTarget } from "../../lib/shortcuts";
import { ARC_END, ARC_START, arcPath, arcPoint } from "../../lib/home/day";
import {
  SKIPPABLE_STEPS,
  WIZARD_STEPS,
  WIZARD_STEP_TITLES,
  canGoTo,
  canSkip,
  currentStep,
  isLastStep,
  wizardProgress,
  type WizardStepId,
} from "../../lib/onboarding/wizard";
import { BrandMark } from "../../shell/BrandMark";
import type { SkyPhase } from "../../shell/sky";
import { Button, Modal, cx, useToast } from "../../ui";
import { AiStep } from "./steps/AiStep";
import { CodeStep } from "./steps/CodeStep";
import { ReadyStep } from "./steps/ReadyStep";
import { VaultStep } from "./steps/VaultStep";

/** What a step says and the sky it happens under: the setup is a small day. */
export const STEPS: Record<WizardStepId, { title: string; lead: string; next: string; sky: SkyPhase; body?: () => ReactNode }> = {
  welcome: {
    title: "Hello.",
    lead: "AETHER is one calm place for your notes, your code and your day. Everything stays on this computer.",
    next: "Get started",
    sky: "dawn",
  },
  vault: {
    title: "Where do you keep your notes?",
    lead: "A folder of plain Markdown files. Obsidian vaults work as they are.",
    next: "Continue",
    sky: "day",
    body: () => <VaultStep />,
  },
  code: {
    title: "Where do you keep your code?",
    lead: "Projects in these folders open with editor, Git and terminal.",
    next: "Continue",
    sky: "day",
    body: () => <CodeStep />,
  },
  ai: {
    title: "Meet your agent.",
    lead: "It answers from your notes, tasks and calendar, and can get things done for you.",
    next: "Continue",
    sky: "dusk",
    body: () => <AiStep />,
  },
  done: {
    title: "Make it yours.",
    lead: "You can change everything later in Settings.",
    next: "Start my day",
    sky: "night",
    body: () => <ReadyStep />,
  },
};

/** Keys inside these widgets belong to the widget, not to the setup. */
const OWN_ARROW_KEYS = '[role="radiogroup"],[role="tablist"],[role="listbox"],[role="slider"],select';

/** Steps to record as skipped when the whole setup is skipped from `index`. */
export function stepsSkippedFrom(index: number, alreadySkipped: WizardStepId[]): WizardStepId[] {
  return WIZARD_STEPS.filter((s) => SKIPPABLE_STEPS.includes(s) && (WIZARD_STEPS.indexOf(s) >= index || alreadySkipped.includes(s)));
}

/**
 * The first start: one question at a time under a sky that moves from
 * morning to night. Left only by finishing or a confirmed "Skip setup".
 * ← / → move between steps (outside text fields), ⌘↵ continues, Esc asks to
 * skip.
 */
export function OnboardingWizard() {
  const toast = useToast();
  const open = useOnboardingStore((s) => s.wizardOpen);
  const wizard = useOnboardingStore((s) => s.wizard);
  const dispatch = useOnboardingStore((s) => s.dispatchWizard);
  const finishWizard = useOnboardingStore((s) => s.finishWizard);
  const closeWizard = useOnboardingStore((s) => s.closeWizard);
  const vaultPath = useAetherStore((s) => s.vaultPath);
  const [confirmSkip, setConfirmSkip] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const layoutRef = useRef<HTMLDivElement>(null);

  const step = currentStep(wizard);
  const { current, total } = wizardProgress(wizard);
  const { title, lead, next, sky, body } = STEPS[step];
  const blocked = step === "vault" && !vaultPath;

  // Keep keyboard navigation alive when the focused element disappears with
  // the previous step.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const layout = layoutRef.current;
      if (layout && !layout.contains(document.activeElement)) titleRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [step, open]);

  if (!open) return null;

  const persist = async (skipped: WizardStepId[]) => {
    setFinishing(true);
    try {
      await finishWizard(skipped);
    } catch (e) {
      // Never trap anyone in the setup because its state cannot be written.
      closeWizard();
      toast.error("The setup could not be saved", {
        description: `${e instanceof Error ? e.message : String(e)}. It may show again next time.`,
      });
    } finally {
      setFinishing(false);
      useAetherStore.getState().setView("dashboard");
    }
  };

  const primary = () => {
    if (blocked || finishing) return;
    if (isLastStep(wizard)) void persist(wizard.skipped);
    else dispatch({ type: "next" });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (confirmSkip || e.defaultPrevented) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setConfirmSkip(true);
      return;
    }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      primary();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const target = e.target instanceof HTMLElement ? e.target : null;
    if (isEditableTarget(target) || target?.closest(OWN_ARROW_KEYS)) return;
    e.preventDefault();
    if (e.key === "ArrowLeft") dispatch({ type: "back" });
    else primary();
  };

  const along = (i: number) => {
    const { x, y } = arcPoint(ARC_START + ((i + 0.5) / total) * (ARC_END - ARC_START));
    return { left: `${x}%`, bottom: `${y}%` };
  };

  return (
    <>
      <Modal
        open
        onClose={() => setConfirmSkip(true)}
        dismissible={false}
        hideCloseButton
        flush
        size="xl"
        className="ob-wizard"
        aria-label="Set up AETHER"
        initialFocusRef={primaryRef}
      >
        <div className="ob-sky" data-sky={sky} data-step={step} ref={layoutRef} onKeyDown={onKeyDown}>
          <div className="sky-stars" aria-hidden="true" />
          <div className="ob-top">
            <span className="ob-brand">
              <BrandMark size={18} /> AETHER
            </span>
            <button type="button" className="ob-skip" onClick={() => setConfirmSkip(true)} disabled={finishing}>
              Skip setup
            </button>
          </div>

          <ol className="ob-arc" aria-label="Setup steps">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <path d={arcPath()} vectorEffect="non-scaling-stroke" />
            </svg>
            <span className="sky-sun" style={along(wizard.index)} aria-hidden="true" />
            {WIZARD_STEPS.map((s, i) => (
              <li key={s} style={along(i)}>
                <button
                  type="button"
                  className={cx("ob-stop", i === wizard.index && "is-current")}
                  disabled={!canGoTo(wizard, s)}
                  aria-current={i === wizard.index ? "step" : undefined}
                  onClick={() => dispatch({ type: "goto", step: s })}
                >
                  {WIZARD_STEP_TITLES[s]}
                  {wizard.skipped.includes(s) && <span className="sr-only"> (skipped)</span>}
                </button>
              </li>
            ))}
          </ol>

          <section className={cx("ob-card", !body && "is-open")} aria-labelledby="ob-step-title" key={step}>
            <span className="sr-only">
              Step {current} of {total}
            </span>
            <h2 id="ob-step-title" ref={titleRef} tabIndex={-1}>
              {title}
            </h2>
            <p className="ob-lead">{lead}</p>
            {body && <div className="ob-body">{body()}</div>}
            <footer>
              {canSkip(wizard) && (
                <Button variant="ghost" onClick={() => dispatch({ type: "skip" })} disabled={finishing}>
                  Not now
                </Button>
              )}
              <Button
                ref={primaryRef}
                variant="primary"
                iconRight={<ArrowRight size={16} />}
                onClick={primary}
                loading={finishing}
                disabled={blocked}
                title={blocked ? "Choose a folder first, or skip this step" : undefined}
              >
                {next}
              </Button>
            </footer>
          </section>
        </div>
      </Modal>

      <Modal
        open={confirmSkip}
        onClose={() => setConfirmSkip(false)}
        size="sm"
        title="Skip the setup?"
        description={
          vaultPath
            ? "Your notes stay connected. Everything else waits in Settings."
            : "Without a notes folder there is little to see yet. You can choose one any time in Settings."
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmSkip(false)}>
              Keep going
            </Button>
            <Button
              variant="primary"
              autoFocus
              onClick={() => {
                setConfirmSkip(false);
                void persist(stepsSkippedFrom(wizard.index, wizard.skipped));
              }}
            >
              Skip setup
            </Button>
          </>
        }
      />
    </>
  );
}
