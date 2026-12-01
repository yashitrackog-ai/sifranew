import tsconfigPaths from "vite-tsconfig-paths";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    environment: "node",
    fileParallelism: false,
    env: {
      BCRYPT_ROUNDS: "4",
      SESSION_SECRET: "test-session-secret-value",
      SIFRA_API_KEY: "test-sifra-key",
      ADMIN_SETUP_TOKEN: "test-setup-token",
      // Tests never call the real xAI API.
      XAI_API_KEY: "",
    },
  },
});
