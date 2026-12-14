import {defineConfig} from '@playwright/test'

// Disposable HTTP localhost fixture only. Real HTTPS acceptance is a separate
// Compose smoke probe; no production certificate validation is disabled.
export default defineConfig({
  testDir:'./e2e',testMatch:['session.spec.ts','workspace.spec.ts','recovery.spec.ts','login-password.spec.ts','i18n.spec.ts','profile.spec.ts','password-management.spec.ts','mfa.spec.ts'],
  // The forced browser-restart case hardcodes Windows Edge and a development
  // HTTPS origin. Preserve it for its accepted Edge suite, outside Linux CI.
  grepInvert:/live |posting survives forced closure and browser restart/,workers:1,retries:0,timeout:30000,
  outputDir:'../backend/logs/phase137/browser-output',reporter:[['list'],['./scripts/ci-sanitized-reporter.cjs']],
  use:{baseURL:'http://localhost:5189',browserName:'chromium',
    ignoreHTTPSErrors:false,trace:'off',screenshot:'off',video:'off'},
  webServer:{command:'node node_modules/vite/bin/vite.js preview --config vite.ci.config.ts',
    url:'http://localhost:5189',reuseExistingServer:false},
})
