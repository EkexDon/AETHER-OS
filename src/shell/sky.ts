import { useEffect } from "react";

/** The four skies behind the app. */
export type SkyPhase = "dawn" | "day" | "dusk" | "night";

/** The sky at a local hour (0–24, fractions allowed). */
export function skyPhase(hour: number): SkyPhase {
  if (hour >= 5 && hour < 9) return "dawn";
  if (hour >= 9 && hour < 17) return "day";
  if (hour >= 17 && hour < 21) return "dusk";
  return "night";
}

/** The hour of a date with its minutes as a fraction. */
export const hourOf = (date: Date): number => date.getHours() + date.getMinutes() / 60;

/** Keeps `<html data-sky>` on the current time of day; `shell.css` paints it. */
export function useSky(): void {
  useEffect(() => {
    const apply = () => {
      document.documentElement.dataset.sky = skyPhase(hourOf(new Date()));
    };
    apply();
    const timer = window.setInterval(apply, 60_000);
    return () => window.clearInterval(timer);
  }, []);
}
