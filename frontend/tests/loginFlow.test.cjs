const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { workspacePathForRole } = require("../src/features/auth/workspacePath.ts");
const read = file => fs.readFileSync(path.join(__dirname, "../src", file), "utf8");

test("verified roles route directly to their existing protected workspaces", () => {
  assert.deepEqual(["SUPER_ADMIN", "ADMIN", "ACCOUNTANT", "PARENT", "TEACHER"].map(workspacePathForRole),
    ["/super-admin/schools", "/admin", "/accountant", "/parent", "/teacher/dashboard"]);
  assert.equal(workspacePathForRole("STUDENT"), null);
  assert.equal(workspacePathForRole("__proto__"), null);
});

test("login renders the form during session verification and prevents submit until ready", () => {
  const src = read("features/auth/LoginPage.tsx");
  assert.match(src, /if \(loading \|\| submitting \|\| user\) return;/);
  assert.match(src, /type="submit" disabled=\{busy \|\| Boolean\(user\)\}/);
  assert.doesNotMatch(src, /Checking session|Opening workspace/);
  assert.match(src, /submitting \? "Signing in\.\.\." : "Sign In"/);
  assert.match(src, /if \(!loading && workspace\) router\.replace\(workspace\)/);
  assert.doesNotMatch(src, /router\.(?:push|replace)\("\/"\)/);
  assert.match(read("features/auth/HomePage.tsx"), /export \{ default \} from "\.\/LoginPage"/);
});

test("login still verifies the session cookie using the profile endpoint", () => {
  const src = read("hooks/useAuth.tsx");
  assert.match(src, /api\.get<User>\("\/auth\/me"\)/);
  assert.match(src, /await api\.post<[^>]+>\("\/auth\/login", \{ email, password \}\);[\s\S]*?const currentUser = await fetchCurrentUser\(\);[\s\S]*?if \(!currentUser\) throw new Error/);
  assert.doesNotMatch(src, /localStorage|sessionStorage/);
});
