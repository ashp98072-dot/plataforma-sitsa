import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

if (process.platform !== "win32" || process.env.MIL06_LAB_LOCAL !== "si") throw Error("Solo laboratorio sintético.");
const raiz="D:/Desarrollo/Novalvion/Milenium-Laboratorio";
const acceso=JSON.parse(readFileSync(`${raiz}/acceso-demo-financiera-tms15.json`,"utf8"));
assert.equal(acceso.usuario,"demo_tms15");
const evidencia=`${raiz}/evidencias-tms/demo20-${Date.now()}`; mkdirSync(evidencia,{recursive:true});
const {chromium}=await import(pathToFileURL(`${raiz}/herramientas-navegador/node_modules/playwright/index.mjs`).href);
const browser=await chromium.launch({headless:true,executablePath:"C:/Program Files/Google/Chrome/Application/chrome.exe"});
const context=await browser.newContext({viewport:{width:1600,height:1000}});context.setDefaultTimeout(30000);
const page=await context.newPage(),base="http://127.0.0.1:3197";
try{
 const login=await context.request.post(`${base}/api/auth/login`,{data:{username:acceso.usuario,password:acceso.password},timeout:90000});assert.equal(login.status(),200);
 await page.goto(`${base}/e/qa/reportes/viajes`,{waitUntil:"networkidle",timeout:120000});
 const cliente=page.locator("label").filter({hasText:/^Cliente/}).locator("select");
 const opcion=cliente.locator("option").filter({hasText:"DEMO-TMS20 PAGINACION TMS"});await opcion.waitFor({state:"attached"});
 const clienteId=await opcion.getAttribute("value");assert(clienteId);await cliente.selectOption(clienteId);
 const panel=page.getByRole("region",{name:"Finanzas de viajes"});await panel.getByLabel("Entidad fiscal").selectOption("5");await panel.getByRole("button",{name:"Consultar"}).click();
 const total=panel.getByRole("row").filter({hasText:"GTQ"}).first();await total.waitFor();
 assert.deepEqual(await total.locator("td").allTextContents(),["GTQ","51","51.00","0.00","0.00","51.00"]);
 await panel.getByText("Detalle de facturas vinculadas",{exact:true}).click();
 await panel.getByText("Página 1 de 2 · 51 facturas").waitFor();
 await page.screenshot({path:`${evidencia}/pagina-1.png`,fullPage:true});
 await panel.getByRole("button",{name:"Siguiente"}).click();
 await panel.getByText("Página 2 de 2 · 51 facturas").waitFor();
 assert.deepEqual(await panel.getByRole("row").filter({hasText:"GTQ"}).first().locator("td").allTextContents(),["GTQ","51","51.00","0.00","0.00","51.00"]);
 await page.screenshot({path:`${evidencia}/pagina-2.png`,fullPage:true});
 const pdf=await context.request.get(`${base}/api/empresas/qa/tms/reportes/viajes/finanzas?entidad=5&clienteId=${clienteId}&formato=pdf`);assert.equal(pdf.status(),200);
 const bytes=await pdf.body();assert(bytes.subarray(0,5).toString()==="%PDF-");writeFileSync(`${evidencia}/finanzas-tms20.pdf`,bytes);
 const excel=await context.request.get(`${base}/api/empresas/qa/tms/reportes/viajes/finanzas?entidad=5&clienteId=${clienteId}&formato=xlsx`);assert.equal(excel.status(),200);
 const xlsx=await excel.body();assert.equal(xlsx.subarray(0,2).toString(),"PK");writeFileSync(`${evidencia}/finanzas-tms20.xlsx`,xlsx);
 console.log(JSON.stringify({evidencia,clienteId,paginas:[50,1],total:"51.00",pdf:"finanzas-tms20.pdf"}));
}catch(e){await page.screenshot({path:`${evidencia}/error.png`,fullPage:true}).catch(()=>{});throw e;}finally{await browser.close();}
