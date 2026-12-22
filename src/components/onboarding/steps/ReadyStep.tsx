import { ACCENTS, useAppearanceStore } from "../../../lib/appearance";
import { useOnboardingStore } from "../../../lib/onboardingStore";
import { useThemeStore, type ThemePreference } from "../../../lib/theme";
import { SegmentedControl, Switch, cx } from "../../../ui";

/** The last step: how it should look, and the update check. */
export function ReadyStep() {
  const preference = useThemeStore((s) => s.preference);
  const setPreference = useThemeStore((s) => s.setPreference);
  const accent = useAppearanceStore((s) => s.accent);
  const setAccent = useAppearanceStore((s) => s.setAccent);
  const autoCheck = useOnboardingStore((s) => s.prefs.autoCheckUpdates);
  const setPrefs = useOnboardingStore((s) => s.setPrefs);
  return (
    <div className="ob-look">
      <SegmentedControl<ThemePreference>
        aria-label="Appearance"
        fullWidth
        value={preference}
        onChange={setPreference}
        options={[
          { value: "light", label: "Light" },
          { value: "system", label: "Like the system" },
          { value: "dark", label: "Dark" },
        ]}
      />
      <div className="ob-accents" role="radiogroup" aria-label="Accent color">
        {ACCENTS.map((a) => (
          <button
            key={a.id}
            type="button"
            role="radio"
            aria-checked={accent === a.id}
            aria-label={a.label}
            className={cx("ob-accent", accent === a.id && "is-selected")}
            style={{ background: a.swatch }}
            onClick={() => setAccent(a.id)}
          />
        ))}
      </div>
      <Switch
        checked={autoCheck}
        onChange={(v) => setPrefs({ autoCheckUpdates: v })}
        label="Look for updates once a day"
        description="One anonymous request to GitHub. Nothing is installed on its own."
      />
    </div>
  );
}
