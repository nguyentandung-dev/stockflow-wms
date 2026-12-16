import {expect,test} from '@playwright/test'
import {modules} from '../src/app/navigation.js'
import {mkdir} from 'node:fs/promises'
const permissions=[...new Set([...modules.map(m=>m.permission),'INVENTORY_COST_READ','PERMISSION_READ','PRODUCT_READ','CATEGORY_READ','UNIT_READ','BATCH_READ','SUPPLIER_READ','CUSTOMER_READ'])]
const user={id:1,username:'audit.operator',roles:['ADMIN'],permissions,warehouseScope:{globalAccess:true,warehouseIds:[11]}}
test('all 23 module routes and authentication remain usable across four viewports',async({page},testInfo)=>{
 test.setTimeout(120000);const out='../backend/logs/'+(process.env.STOCKFLOW_ACCEPTANCE_PHASE==='1212'?'phase1212':'phase1211');await mkdir(out,{recursive:true});let authenticated=true
 await page.route('**/api/v1/**',async route=>{
  const url=new URL(route.request().url()),path=url.pathname;const size=Number(url.searchParams.get('size')??url.searchParams.get('limit')??20);expect(size).toBeLessThanOrEqual(100);let data:unknown
  if(path.endsWith('/csrf'))data={csrfToken:'a'.repeat(43)}
  else if(path.endsWith('/refresh')){if(!authenticated){await route.fulfill({status:401,json:{success:false}});return}data={user,accessToken:'synthetic-audit-token',tokenType:'Bearer',accessTokenExpiresAt:new Date(Date.now()+600000).toISOString()}}
  else if(path.endsWith('/me'))data=user
  else if(path.endsWith('/dashboard'))data={generatedAt:'2026-12-09T00:00:00Z',inventory:{stockedSkus:2,activeWarehouses:1,availableSkus:2,zeroAvailableSkus:0}}
  else if(path.endsWith('/operational-audit'))data={events:[],nextBeforeId:null}
  else if(path.endsWith('/roles'))data=[{id:1,code:'ADMIN',name:'Administrator'}]
  else if(path.endsWith('/permissions'))data=[{id:1,code:'USER_READ',name:'Read users'}]
  else if(path.endsWith('/warehouses'))data={content:[{id:11,code:'WH-01',name:'North distribution center',status:'ACTIVE',version:0,address:null}],totalElements:1}
  else if(path.includes('/reports/'))data={rows:[],nextCursor:null,generatedAt:'2026-12-09T00:00:00Z'}
  else data={content:[],totalElements:0}
  await route.fulfill({json:{success:true,data}})
 })
 const checks=[]
 for(const [name,width,height] of [['desktop',1440,900],['laptop',1280,800],['tablet',768,1024],['mobile',375,812]] as const){
  await page.setViewportSize({width,height})
  for(const module of modules){await page.goto('/workspace/'+module.id);const scope=page.getByLabel('Warehouse scope');if(module.scope==='one')await scope.selectOption('11');await expect(page.locator('main h1')).toHaveCount(1);await expect(page.getByRole('alert')).toHaveCount(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' '+module.id+' root overflow').toBe(true);checks.push({viewport:name,module:module.id});if(name==='desktop')await page.screenshot({path:`${out}/audit-${module.id}.png`,fullPage:true})}
  await page.goto('/account');await expect(page.getByRole('heading',{name:'Account Center',exact:true})).toBeVisible();await page.goto('/account/change-password');await expect(page.locator('main h1')).toHaveCount(1)
  authenticated=false;await page.goto('/login');await expect(page.getByRole('heading',{name:'Sign in to StockFlow'})).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:`${out}/after-${name}-login.png`,fullPage:true});authenticated=true
 }
 testInfo.annotations.push({type:'route-viewport-audit',description:JSON.stringify({moduleRoutes:modules.length,viewportChecks:checks.length,accountScreens:2,login:true})})
})
test('debounced authorized lookup preserves exact selection and cancels obsolete searches',async({page})=>{
 const requests:string[]=[];let grants=[...permissions,'PURCHASE_ORDER_CREATE','PURCHASE_PRICE_WRITE'];await page.route('**/api/v1/**',async route=>{
  const url=new URL(route.request().url()),path=url.pathname;let data:unknown
  const current={...user,permissions:grants}
  if(path.endsWith('/csrf'))data={csrfToken:'a'.repeat(43)}
  else if(path.endsWith('/refresh'))data={user:current,accessToken:'synthetic-selector-token',tokenType:'Bearer',accessTokenExpiresAt:new Date(Date.now()+600000).toISOString()}
  else if(path.endsWith('/me'))data=current
  else if(path.endsWith('/warehouses'))data={content:[{id:11,code:'WH',name:'Warehouse',status:'ACTIVE'}],totalElements:1}
  else if(path.endsWith('/suppliers')){const search=url.searchParams.get('search')??'';requests.push(search);data={content:[{id:'9007199254740993',code:'00042',name:'Kho Việt',status:'ACTIVE'}],totalElements:url.searchParams.get('page')==='1'?1:21};await route.fulfill({contentType:'application/json',body:JSON.stringify({success:true,data}).replace('"id":"9007199254740993"','"id":9007199254740993')});return}
  else data={content:[],totalElements:0}
  await route.fulfill({json:{success:true,data}})
 })
 await page.goto('/workspace/purchase-orders');await page.getByLabel('Warehouse scope').selectOption('11');await page.getByRole('button',{name:'Create draft',exact:true}).click();const dialog=page.getByRole('dialog')
 const find=dialog.getByLabel('Find supplier',{exact:true});await find.fill('K');await find.fill('Kh');await find.fill('Kho');await expect.poll(()=>requests.includes('Kho')).toBe(true);expect(requests).not.toContain('Kh')
 await dialog.getByLabel('Supplier',{exact:true}).selectOption('9007199254740993');await expect(dialog.getByLabel('Supplier',{exact:true})).toHaveValue('9007199254740993');await dialog.getByRole('button',{name:'More options',exact:true}).click();await expect(dialog.getByLabel('Supplier',{exact:true})).toHaveValue('9007199254740993')
 await dialog.getByLabel('Supplier',{exact:true}).focus();await page.keyboard.press('Tab');await page.keyboard.press('Escape');await expect(dialog.getByText('Discard unsaved changes?',{exact:true})).toBeVisible();await dialog.getByRole('button',{name:'Keep editing',exact:true}).click()
 for(const [name,width,height] of [['desktop',1440,900],['laptop',1280,800],['tablet',768,1024],['mobile',375,812]] as const){await page.setViewportSize({width,height});expect(await dialog.evaluate(el=>{const b=el.getBoundingClientRect();return b.left>=0&&b.right<=innerWidth}),'Editor fits '+name).toBe(true);await page.screenshot({path:'../backend/logs/'+(process.env.STOCKFLOW_ACCEPTANCE_PHASE==='1212'?'phase1212':'phase1211')+'/after-'+name+'-editor.png',fullPage:true})}
 grants=[];await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await expect(page.getByRole('heading',{name:'Access denied'})).toBeVisible();await expect(page.getByRole('dialog')).toHaveCount(0);await expect(page.getByText('Kho Việt',{exact:true})).toHaveCount(0)
})
