import {expect,test} from '@playwright/test'
const permissions=['WAREHOUSE_READ','PRODUCT_READ','PRODUCT_CREATE','UNIT_READ','CATEGORY_READ','SUPPLIER_READ','CUSTOMER_READ','PURCHASE_ORDER_READ','PURCHASE_ORDER_CREATE','GOODS_ISSUE_READ','GOODS_ISSUE_CREATE','SALES_ORDER_READ','STOCK_TRANSFER_READ','STOCK_TRANSFER_CREATE','LOCATION_READ','BATCH_READ']
const user={id:1,username:'synthetic.accessibility',roles:['ADMIN'],permissions,warehouseScope:{globalAccess:true,warehouseIds:[11]}}
test('search-only editor changes cancel cleanly while business edits retain their guard',async({page})=>{
 let writes=0
 await page.route('**/api/v1/**',async route=>{
  const path=new URL(route.request().url()).pathname
  if(!['GET','HEAD','OPTIONS'].includes(route.request().method())&&!path.includes('/auth/'))writes++
  const data=path.endsWith('/csrf')?{csrfToken:'a'.repeat(43)}:path.endsWith('/refresh')?{user,accessToken:'synthetic-memory-token',tokenType:'Bearer',accessTokenExpiresAt:new Date(Date.now()+600000).toISOString()}:path.endsWith('/me')?user:path.endsWith('/warehouses')?{content:[{id:11,code:'SYNTHETIC',name:'Isolated warehouse',status:'ACTIVE',version:0}],totalElements:1}:{content:[],totalElements:0}
  await route.fulfill({json:{success:true,data}})
 })
 for(const module of ['products','purchase-orders','goods-issues','stock-transfers']){
  await page.goto('/workspace/'+module);await page.getByLabel('Warehouse scope').selectOption('11')
  await page.getByRole('button',{name:module==='products'?'Create product':'Create draft',exact:true}).click()
  const dialog=page.getByRole('dialog');await dialog.locator('input[type=search]').first().fill('Transient search')
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await expect(dialog).toHaveCount(0)
 }
 await page.goto('/workspace/products');await expect(page).toHaveTitle('Products | StockFlow WMS');await page.getByRole('button',{name:'Create product',exact:true}).click();const dialog=page.getByRole('dialog')
 await dialog.getByLabel('SKU',{exact:true}).fill('SYNTHETIC-EDIT');await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await expect(dialog.getByText('Discard unsaved changes?',{exact:true})).toBeVisible();await dialog.getByRole('button',{name:'Discard changes',exact:true}).click();expect(writes).toBe(0)
})
test('password mismatch is described, focused and announced without sending a command',async({page})=>{
 let writes=0
 await page.route('**/api/v1/**',async route=>{const path=new URL(route.request().url()).pathname;if(path.endsWith('/change-password'))writes++;const data=path.endsWith('/csrf')?{csrfToken:'a'.repeat(43)}:path.endsWith('/refresh')?{user,accessToken:'synthetic-memory-token',tokenType:'Bearer',accessTokenExpiresAt:new Date(Date.now()+600000).toISOString()}:path.endsWith('/me')?user:{content:[],totalElements:0};await route.fulfill({json:{success:true,data}})})
 await page.goto('/account/change-password');await expect(page).toHaveTitle('Change password | StockFlow WMS');await page.getByLabel('Current password',{exact:true}).fill('Synthetic!Old123');await page.getByLabel('New password',{exact:true}).fill('Synthetic!New123');await page.getByLabel('Confirm new password',{exact:true}).fill('Different!New123');await page.getByRole('button',{name:'Change password',exact:true}).click()
 const alert=page.getByRole('alert');await expect(alert).toBeFocused();await expect(alert).toContainText('matching new passwords');for(const name of ['Current password','New password','Confirm new password'])expect(await page.getByLabel(name,{exact:true}).getAttribute('aria-describedby')).toBe(await alert.getAttribute('id'));expect(writes).toBe(0)
})
test('scope and projection empty states retain a page heading and descriptive title',async({page})=>{
 let grants=['LOCATION_READ','PURCHASE_ORDER_READ','GOODS_RECEIPT_READ','SALES_ORDER_READ','GOODS_ISSUE_READ','STOCK_TRANSFER_READ','STOCK_ADJUSTMENT_READ','STOCKTAKING_READ']
 await page.route('**/api/v1/**',async route=>{const path=new URL(route.request().url()).pathname,current={...user,permissions:grants};const data=path.endsWith('/csrf')?{csrfToken:'a'.repeat(43)}:path.endsWith('/refresh')?{user:current,accessToken:'synthetic-empty-token',tokenType:'Bearer',accessTokenExpiresAt:new Date(Date.now()+600000).toISOString()}:path.endsWith('/me')?current:{content:[],totalElements:0};await route.fulfill({json:{success:true,data}})})
 for(const [module,title]of [['locations','Locations'],['purchase-orders','Purchase orders'],['goods-receipts','Goods receipts'],['sales-orders','Sales orders'],['goods-issues','Goods issues'],['stock-transfers','Stock transfers'],['stock-adjustments','Stock adjustments'],['stocktaking','Stocktaking']]){await page.goto('/workspace/'+module);await expect(page.locator('main h1')).toHaveText(title);await expect(page).toHaveTitle(title+' | StockFlow WMS')}
 grants=['REPORT_READ'];await page.goto('/workspace');await expect(page.getByRole('navigation',{name:'Workspace module index'})).toHaveCount(0);const index=page.getByRole('navigation',{name:'Modules'});await expect(index.getByRole('link',{name:'Reports',exact:true})).toBeVisible();await expect(index.getByRole('link',{name:'Users',exact:true})).toHaveCount(0);await index.getByRole('link',{name:'Reports',exact:true}).click();await expect(page.locator('main h1')).toHaveText('Reporting center');await expect(page.locator('main')).toContainText('No detailed reporting projection')
})
