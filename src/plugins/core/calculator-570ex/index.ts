import type { PluginModule } from "@shared/plugin-sdk.js";
import { Calculator } from "./calculator.js";
import { mountCalculator, mountSettings } from "./ui/calculator-view.js";
export { default as styles } from "./styles.css?inline";

export default {
  async onload(ctx) {
    const calculator = new Calculator(ctx);
    await calculator.restore();
    ctx.ui.registerPaperTab({ id: "calculator", label: "Calculator", icon: "▦", mount: mountCalculator(calculator) });
    ctx.ui.registerSettingsPane({ id: "preferences", label: "Calculator", mount: mountSettings(calculator) });
    ctx.commands.registerCommand({
      id: "toggle-calculator", title: "Toggle calculator", when: "paper", defaultShortcut: "Alt+C",
      run: () => ctx.paper.toggleTab("calculator"),
    });
  },
} satisfies PluginModule;
