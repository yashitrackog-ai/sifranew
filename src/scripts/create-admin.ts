import { assertLoginId, createFirstAdmin } from "@/lib/auth";
import { getDb } from "@/db";
import { loadLocalEnv } from "@/lib/env";

loadLocalEnv();

const loginId = process.env.ADMIN_LOGIN_ID ?? "";
const password = process.env.ADMIN_PASSWORD ?? "";
const displayName = process.env.ADMIN_DISPLAY_NAME ?? "Administrator";

async function main() {
  if (!loginId || !password) {
    console.error(
      "Set ADMIN_LOGIN_ID, ADMIN_PASSWORD, and optionally ADMIN_DISPLAY_NAME. ADMIN_LOGIN_ID may be an email address (3–254 characters). The password is read from the environment, not from arguments.",
    );
    process.exit(1);
  }

  const normalizedLoginId = assertLoginId(loginId);
  const result = await createFirstAdmin(await getDb(), {
    loginId: normalizedLoginId,
    password,
    displayName,
  });
  if (!result.ok) {
    console.error(result.error);
    process.exit(1);
  }
  console.log(`Created administrator ${result.user.loginId}. Setup will now refuse another first admin.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Could not create the administrator.");
  process.exit(1);
});
