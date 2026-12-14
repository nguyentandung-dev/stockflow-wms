import {expect,test} from '@playwright/test'
import {parse,LosslessNumber} from 'lossless-json'
import {readFile} from 'node:fs/promises'
function csvRows(text:string){const rows:string[][]=[];let row:string[]=[];let cell='';let quoted=false;for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++}else quoted=!quoted}else if(c===','&&!quoted){row.push(cell);cell=''}else if(c==='\n'&&!quoted){row.push(cell.replace(/\r$/,''));rows.push(row);row=[];cell=''}else cell+=c}if(cell||row.length){row.push(cell);rows.push(row)}return rows}
function scalar(value:unknown):string{if(value===null||value===undefined)return '';return value instanceof LosslessNumber?value.value:String(value)}
function normalize(value:string){return /^-?[0-9]+(?:\.[0-9]+)?$/.test(value)?value.replace(/(\.[0-9]*?)0+$/,'$1').replace(/\.$/,''):value}
test('isolated reports dashboard eight projections CSV and scope',async({page},testInfo)=>{
 test.skip(process.env.STOCKFLOW_CATALOG_ISOLATED!=='1'||process.env.STOCKFLOW_DEV_API_PORT!=='18083','Disposable V42 required');test.setTimeout(120000);page.setDefaultTimeout(10000)
 await page.goto('/login');await page.getByRole('heading',{name:'Sign in to StockFlow'}).waitFor()
 await page.evaluate(({username,password})=>{document.querySelector<HTMLInputElement>('[name=username]')!.value=username;document.querySelector<HTMLInputElement>('[name=password]')!.value=password},{username:process.env.APP_ADMIN_USERNAME!,password:process.env.APP_ADMIN_PASSWORD!})
 await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('heading',{name:'Warehouse workspace'})).toBeVisible()
 try{
  const evidence=await page.evaluate(async({username,password})=>{
   const tokens:string[]=[]
   async function login(name:string){const data=await fetch('/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:name,password})}).then(r=>r.json());if(!data.data?.accessToken)throw new Error('Reporting verification login failed');tokens.push(data.data.accessToken);return data.data.accessToken as string}
   const root=await login(username)
   async function call(path:string,body?:unknown,token=root,key?:string,expected=200){const reply=await fetch('/api/v1'+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(key?{'Idempotency-Key':key}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});if(reply.status!==expected)throw new Error('Report fixture '+path+' returned '+reply.status+' expected '+expected);return expected===200||expected===201?(await reply.json()).data:null}
   try{
    const me=await call('/auth/me');const roles=await call('/roles') as Array<{id:number;code:string}>
    await call('/users',{username:'reports-checker',password,status:'ACTIVE',roleIds:[roles.find(r=>r.code==='ADMIN')!.id],warehouseIds:[]},root,undefined,201)
    await call('/users',{username:'reports-manager',password,status:'ACTIVE',roleIds:[roles.find(r=>r.code==='WAREHOUSE_MANAGER')!.id],warehouseIds:[9001]},root,undefined,201)
    const checker=await login('reports-checker');const manager=await login('reports-manager')
    async function lifecycle(path:string,independent=false){await call(path+'/submit',{version:0});await call(path+'/approve',{version:1},independent?checker:root);await call(path+'/post',{version:2},root,crypto.randomUUID())}
    const po=await call('/purchase-orders',{warehouseId:9001,supplierId:9001,lines:[{productId:9002,orderUnitId:9001,quantity:20,unitPrice:10}]},root,undefined,201)
    await call('/purchase-orders/'+po.order.id+'/submit',{version:0});await call('/purchase-orders/'+po.order.id+'/approve',{version:1})
    const receipt=await call('/goods-receipts',{purchaseOrderId:po.order.id,lines:[{purchaseOrderLineId:po.lines[0].id,locationId:9001,enteredUnitId:9001,enteredQuantity:20}]},root,undefined,201);await lifecycle('/goods-receipts/'+receipt.receipt.id)
    const so=await call('/sales-orders',{warehouseId:9001,customerId:9001,lines:[{productId:9002,orderUnitId:9001,quantity:30,unitPrice:99}]},root,undefined,201)
    await call('/sales-orders/'+so.order.id+'/submit',{version:0});await call('/sales-orders/'+so.order.id+'/approve',{version:1})
    const reservation=await call('/sales-orders/'+so.order.id+'/reservations',{salesOrderLineId:so.lines[0].id,balanceId:9002,baseQuantity:20},root,crypto.randomUUID())
    const selection=await call('/sales-orders/'+so.order.id+'/reservations/'+reservation.reservation.id+'/preselection',{recipientUserId:me.id})
    const issue=await call('/goods-issues',{salesOrderId:so.order.id,lines:[{credential:selection.credential,enteredUnitId:9001,enteredQuantity:20}]},root,undefined,201);await lifecycle('/goods-issues/'+issue.issue.id)
    await call('/sales-orders/'+so.order.id+'/reservations',{salesOrderLineId:so.lines[0].id,balanceId:9002,baseQuantity:10},root,crypto.randomUUID())
    const transfer=await call('/stock-transfers',{sourceWarehouseId:9001,destinationWarehouseId:9002,lines:[{sourceLocationId:9001,destinationLocationId:9002,productId:9002,enteredUnitId:9001,enteredQuantity:15}]},root,undefined,201);await lifecycle('/stock-transfers/'+transfer.document.id,true)
    const adjustment=await call('/stock-adjustments',{warehouseId:9001,reason:'Reports verification',lines:[{locationId:9001,productId:9002,enteredUnitId:9001,enteredQuantity:5,direction:'DECREASE',evidenceReference:'Reports fixture'}]},root,undefined,201);await lifecycle('/stock-adjustments/'+adjustment.document.id,true)
    const count=await call('/stocktaking-sessions',{warehouseId:9001,mode:'TARGETED',coordinates:[{locationId:9001,productId:9002,batchId:null}]},root,undefined,201)
    const countPath='/stocktaking-sessions/'+count.id;const detail=await call(countPath);const coordinate=detail.coordinates[0].id
    await call(countPath+'/coordinates/'+coordinate+'/open',{version:0});await call(countPath+'/coordinates/'+coordinate+'/observe',{version:1,quantity:78,evidence:'Physical verification 78'})
    await call(countPath+'/coordinates/'+coordinate+'/review',{version:2},checker)
    const correction=await call(countPath+'/coordinates/'+coordinate+'/correction',{version:3},root,crypto.randomUUID());await lifecycle('/stock-adjustments/'+correction.adjustmentId,true);await call(countPath+'/complete',{version:4})
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
    const tomorrow=new Date(today+'T00:00:00Z');tomorrow.setUTCDate(tomorrow.getUTCDate()+1);const to=tomorrow.toISOString().slice(0,10)
    const movement='postedFrom='+encodeURIComponent(today+'T00:00:00+07:00')+'&postedBefore='+encodeURIComponent(to+'T00:00:00+07:00')
    const variants=[['inventory-quantities','inventory/quantities','groupBy=PRODUCT'],['inventory-valuations','inventory/valuations','groupBy=PRODUCT'],['inventory-movements','inventory/movements',movement+'&includeFinancial=true'],['purchasing','purchasing','groupBy=LINE&includeFinancial=true'],['sales','sales','groupBy=LINE&includeFinancial=true'],['warehouses','warehouses','groupBy=WAREHOUSE'],['batches','batches','horizonDays=2'],['stocktaking','stocktaking','groupBy=COORDINATE&includeVariance=true&includeCorrections=true']]
    const projections=[]
    for(const [name,path,filters] of variants){const query='warehouseId=9001&'+filters;const started=performance.now();const json=await fetch('/api/v1/reports/'+path+'?'+query+'&limit=100',{headers:{Authorization:'Bearer '+root}});const csv=await fetch('/api/v1/reports/exports/'+name+'?'+query,{headers:{Authorization:'Bearer '+root}});if(!json.ok||!csv.ok)throw new Error('Report or CSV rejected '+name);projections.push({name,json:await json.text(),csv:await csv.text(),milliseconds:Math.round(performance.now()-started),noStore:csv.headers.get('Cache-Control')?.includes('no-store')})}
    const dashboardStarted=performance.now();const dashboard=await call('/reports/dashboard?warehouseId=9001&from='+today+'&to='+to+'&horizonDays=2&includeFinancial=true&includeCorrections=true')
    const dashboardMs=Math.round(performance.now()-dashboardStarted)
    const first=await call('/reports/inventory/quantities?warehouseId=9001&limit=1');const second=await call('/reports/inventory/quantities?warehouseId=9001&limit=1&cursor='+first.nextCursor)
    if(!first.nextCursor||first.rows[0].productId===second.rows[0].productId)throw new Error('Report cursor continuation failed')
    await call('/reports/inventory/quantities?warehouseId=9002',undefined,manager,undefined,403)
    await call('/reports/inventory/valuations?warehouseId=9001',undefined,manager,undefined,403)
    await call('/reports/exports/inventory-valuations?warehouseId=9001',undefined,manager,undefined,403)
    const blind=await call('/reports/stocktaking?warehouseId=9001&groupBy=COORDINATE',undefined,manager)
    if(JSON.stringify(blind).match(/expectedQuantity|reviewedVariance|varianceStatus|corrections/))throw new Error('Non-opt-in count report leaked')
    const restricted=await call('/reports/dashboard?warehouseId=9001&from='+today+'&to='+to+'&includeFinancial=true',undefined,manager)
    if(restricted.inventory.value||restricted.trends.buckets.some((b:{movements:Record<string,number>;inventoryValueChange?:unknown})=>b.inventoryValueChange||b.movements.TRANSFER_OUT))throw new Error('Restricted dashboard cost or both-warehouse transfer leak')
    const blindCsv=await fetch('/api/v1/reports/exports/stocktaking?warehouseId=9001&groupBy=COORDINATE',{headers:{Authorization:'Bearer '+manager}}).then(r=>r.text())
    if(/expectedQuantity|reviewedVariance|varianceStatus|Corrections/.test(blindCsv))throw new Error('Blind CSV leaked')
    const invalid=await fetch('/api/v1/reports/exports/sales?limit=20',{headers:{Authorization:'Bearer '+root}});if(invalid.status!==400)throw new Error('CSV accepted interactive pagination')
    const quantity=await call('/reports/inventory/quantities?warehouseId=9001&productId=9002')
    if(Number(quantity.rows[0].physical)!==78||Number(quantity.rows[0].reserved)!==10||Number(quantity.rows[0].available)!==68)throw new Error('Independent final quantities differ')
    return {projections,dashboard,dashboardMs,today,to,countId:count.id}
   }finally{await Promise.all(tokens.map(async token=>{const headers={Authorization:'Bearer '+token};const logout=await fetch('/api/v1/auth/logout',{method:'POST',headers});const revoked=await fetch('/api/v1/auth/me',{headers});if(!logout.ok||revoked.status!==401)throw new Error('Report verification session not revoked')}))}
  },{username:process.env.APP_ADMIN_USERNAME!,password:process.env.APP_ADMIN_PASSWORD!})
  for(const projection of evidence.projections){
   const pageData=(parse(projection.json) as {data:{rows:Record<string,unknown>[]}}).data
   const table=csvRows(projection.csv);const headers=table.shift()!
   expect(projection.noStore).toBe(true);expect(table.length,projection.name+' CSV/JSON row count').toBe(pageData.rows.length)
   for(let index=0;index<table.length;index++)for(let col=0;col<headers.length;col++){
    const row=pageData.rows[index];const key=headers[col];let expected:unknown=row[key]
    for(const prefix of ['commercial','postingValue'])if(key.startsWith(prefix)&&key!==prefix)expected=(row[prefix] as Record<string,unknown>|undefined)?.[key.slice(prefix.length, prefix.length+1).toLowerCase()+key.slice(prefix.length+1)]
    if(key.endsWith('Corrections'))expected=(row.corrections as Record<string,unknown>|undefined)?.[key.slice(0,-11)]
    expect(normalize(table[index][col]),projection.name+' '+key).toBe(normalize(scalar(expected)))
   }
  }
  const inventory=JSON.parse(evidence.projections.find(p=>p.name==='inventory-valuations')!.json).data.rows.find((r:{productId:number})=>r.productId===9002)
  expect(inventory.inventoryValue).toBe('780.000000000000')
  expect(evidence.dashboard.inventory.stockedSkus).toBe(2);expect(evidence.dashboard.inventory.value.value.amount).toBe('901.234560000000')
  expect(evidence.dashboard.purchasing.completed).toBe(1);expect(evidence.dashboard.sales.partial.value).toBe(1);expect(evidence.dashboard.sales.awaitingIssue.value).toBe(1)
  expect(evidence.dashboard.expiry.undated).toBe(1);expect(evidence.dashboard.trends.buckets[0].goodsReceipts).toBe(1);expect(evidence.dashboard.trends.buckets[0].goodsIssues).toBe(1)
  testInfo.annotations.push({type:'dashboard-api-ms',description:String(evidence.dashboardMs)})
  testInfo.annotations.push({type:'report-fixture-ms',description:JSON.stringify(evidence.projections.map(p=>({name:p.name,jsonAndCsvMs:p.milliseconds})))})
  await page.goto('/workspace/dashboard');await page.getByLabel('Warehouse scope').selectOption('9001');await expect(page.getByText('Stocked SKUs',{exact:true})).toBeVisible()
  await page.locator('.dashboard-window > summary').click();await page.getByLabel('From',{exact:true}).fill(evidence.today);await page.getByLabel('To',{exact:true}).fill(evidence.to);await page.getByLabel('Horizon Days',{exact:true}).fill('2');await page.locator('.dashboard-window .advanced-filters > summary').click();await page.getByLabel('Include Financial',{exact:true}).check();await page.getByRole('button',{name:'Apply filters',exact:true}).click();await expect(page.locator('.dashboard-kpi').filter({hasText:'Current inventory value (VND)'})).toContainText('901.234560000000 VND');await expect(page.locator('.dashboard-kpi').filter({hasText:'Current inventory value (VND)'})).toContainText('VERIFIED')
  await page.goto('/workspace/reports?report=inventory-valuations');await page.getByLabel('Warehouse scope').selectOption('9001');await expect(page.getByRole('heading',{name:'Report results',exact:true})).toBeVisible()
  const downloaded=page.waitForEvent('download');await page.getByRole('button',{name:'Export CSV',exact:true}).click();const file=await downloaded;expect(file.suggestedFilename()).toBe('inventory-valuations.csv');const filePath=await file.path();expect(await readFile(filePath!,'utf8')).toContain('780.000000000000')
 }finally{const revoked=await page.evaluate(async()=>{const csrf=await fetch('/api/v1/auth/browser/csrf').then(r=>r.json());return(await fetch('/api/v1/auth/browser/logout',{method:'POST',headers:{'X-StockFlow-CSRF':csrf.data.csrfToken}})).ok});expect(revoked).toBe(true)}
})
