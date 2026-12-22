/** Command palette contributions of Apps, Tools and the control center. */
import { Calculator, Camera, Coffee, Timer } from "lucide-react";
import type { CommandContribution } from "../commands/registry";
import { controlState, setAwake, takeScreenshot } from "../ipc";

const GROUP = "System";

export const toolCommands: CommandContribution[] = [
  {
    id: "tools.calculator",
    title: "Calculator",
    group: GROUP,
    icon: Calculator,
    keywords: ["math", "sum", "calculate"],
    run: async (ctx) => {
      const { useToolStore } = await import("../../components/tools/ToolsView");
      useToolStore.setState({ tool: "calculator" });
      ctx.setView("tools");
    },
  },
  {
    id: "tools.timer",
    title: "Timer and stopwatch",
    group: GROUP,
    icon: Timer,
    keywords: ["clock", "countdown", "alarm", "egg timer"],
    run: async (ctx) => {
      const { useToolStore } = await import("../../components/tools/ToolsView");
      useToolStore.setState({ tool: "clock" });
      ctx.setView("tools");
    },
  },
  {
    id: "system.screenshot",
    title: "Take a screenshot",
    group: GROUP,
    icon: Camera,
    keywords: ["screen", "capture", "picture", "snip"],
    run: async (ctx) => {
      ctx.closeLauncher();
      // After the launcher is gone, so it is not in the picture.
      await new Promise((resolve) => window.setTimeout(resolve, 250));
      const path = await takeScreenshot("select");
      if (path) ctx.toast.success("Screenshot on your desktop", { description: path.split("/").pop() });
    },
  },
  {
    id: "system.awake",
    title: "Stay awake on or off",
    group: GROUP,
    icon: Coffee,
    keywords: ["caffeine", "sleep", "display", "keep"],
    run: async (ctx) => {
      const on = !(await controlState()).awake;
      await setAwake(on);
      ctx.toast.success(on ? "This computer stays awake" : "This computer may sleep again");
    },
  },
];
