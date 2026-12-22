import { useEffect, useState } from "react";
import { getStudySettings, setStudySettings } from "../../lib/ipc";
import { useStudyStore } from "../../lib/studyStore";
import { SettingsGroup, SettingsPage, SettingsRow } from "../../settings/layout";
import { Input, Select, Spinner, useToast } from "../../ui";
import type { StudySettingsData } from "../../types/study";

const RETENTION = Array.from({ length: 18 }, (_, i) => 80 + i);

/** A text field committed on blur / Enter; reverts to the saved value. */
function Field({ id, value, onCommit }: { id: string; value: string; onCommit: (text: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => {
    if (text === value) return;
    setText(value);
    onCommit(text);
  };
  return (
    <Input
      id={id}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
      }}
    />
  );
}

/** Settings → Study. */
export function StudySettings() {
  const [settings, setSettings] = useState<StudySettingsData | null>(null);
  const toast = useToast();

  useEffect(() => {
    getStudySettings().then(setSettings, (e: unknown) => toast.error("Could not load study settings", { description: String(e) }));
  }, [toast]);

  const save = async (change: Partial<StudySettingsData>) => {
    if (!settings) return;
    try {
      setSettings(await setStudySettings({ ...settings, ...change }));
      void useStudyStore.getState().refresh();
    } catch (e) {
      toast.error("Setting not saved", { description: e instanceof Error ? e.message : String(e) });
    }
  };

  const count = (key: "new_per_day" | "reviews_per_day") => (text: string) => {
    if (!/^\d+$/.test(text.trim())) return void toast.error("Enter a whole number");
    void save({ [key]: Number(text) });
  };
  const steps = (key: "learning_steps" | "relearning_steps") => (text: string) => {
    const parts = text.split(/[\s,]+/).filter(Boolean);
    if (!parts.every((p) => /^\d+$/.test(p))) return void toast.error("Enter minutes separated by spaces");
    void save({ [key]: parts.map(Number) });
  };

  return (
    <SettingsPage title="Flashcards" description="Flashcards from your notes, scheduled with FSRS spaced repetition.">
      {!settings ? (
        <Spinner label="Loading settings" />
      ) : (
        <>
          <SettingsGroup title="Daily limits">
            <SettingsRow
              label="New cards per day"
              htmlFor="study-new"
              control={<Field id="study-new" value={String(settings.new_per_day)} onCommit={count("new_per_day")} />}
            />
            <SettingsRow
              label="Reviews per day"
              htmlFor="study-reviews"
              hint="A study day starts at 4 am."
              control={<Field id="study-reviews" value={String(settings.reviews_per_day)} onCommit={count("reviews_per_day")} />}
            />
          </SettingsGroup>
          <SettingsGroup title="Scheduling">
            <SettingsRow
              label="Desired retention"
              htmlFor="study-retention"
              hint="How likely you should be to remember a card when it comes back. Higher means more reviews."
              control={
                <Select
                  id="study-retention"
                  value={String(Math.round(settings.retention * 100))}
                  onChange={(e) => void save({ retention: Number(e.target.value) / 100 })}
                  options={RETENTION.map((p) => ({ value: String(p), label: `${p} %` }))}
                />
              }
            />
            <SettingsRow
              label="Learning steps"
              htmlFor="study-steps"
              hint="Minutes between the first answers of a new card."
              control={<Field id="study-steps" value={settings.learning_steps.join(" ")} onCommit={steps("learning_steps")} />}
            />
            <SettingsRow
              label="Relearning steps"
              htmlFor="study-resteps"
              hint="Minutes after forgetting a card."
              control={<Field id="study-resteps" value={settings.relearning_steps.join(" ")} onCommit={steps("relearning_steps")} />}
            />
          </SettingsGroup>
        </>
      )}
    </SettingsPage>
  );
}
