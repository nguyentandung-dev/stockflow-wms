import {defineConfig} from '@playwright/test'
const port=Number(process.env.STOCKFLOW_CONTAINER_PORT)
if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('An isolated container loopback port is required')
export default defineConfig({
 testDir:'.',testMatch:['container-tests/production.spec.ts','e2e/session.spec.ts','e2e/workspace.spec.ts','e2e/login-password.spec.ts','e2e/i18n.spec.ts'],
 grepInvert:/live /,workers:1,
 outputDir:'../backend/logs/phase132/browser-output',
 reporter:[['list'],['json',{outputFile:'../backend/logs/phase132/browser.json'}]],
 use:{baseURL:`http://localhost:${port}`,channel:'msedge',ignoreHTTPSErrors:false,trace:'off',screenshot:'off',video:'off'},
})
