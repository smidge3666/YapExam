import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.yapexam.app",
  appName: "YapExam",
  webDir: "dist-mobile",
  loggingBehavior: "none",
  server: { androidScheme: "https" },
  android: { allowMixedContent: false, webContentsDebuggingEnabled: false },
};

export default config;
