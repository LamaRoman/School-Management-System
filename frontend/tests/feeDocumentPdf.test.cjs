const {test}=require("node:test");
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),ts=require("typescript");
const source=fs.readFileSync(path.join(__dirname,"../src/features/fees/feeDocumentPdf.ts"),"utf8");
const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function setup(){
 const module={exports:{}},drawn=[],pages=[];
 const document={fonts:{ready:Promise.resolve()},createElement(tag){
  assert.equal(tag,"canvas");const lines=[];const ctx={font:"",fillRect(){},measureText(s){return{width:Array.from(s).length*13}},fillText(s){lines.push(s);drawn.push(s)}};
  return{width:0,height:0,getContext(){return ctx},toBlob(callback){pages.push(lines);callback(new Blob([new Uint8Array([255,216,255,217])],{type:"image/jpeg"}))}};
 }};
 vm.runInNewContext(compiled,{module,exports:module.exports,TextEncoder,Blob,File,document,require(name){if(name==="@/lib/feeAmounts")return require("../src/lib/feeAmounts.ts");throw Error(name)}});
 return {api:module.exports,drawn,pages};
}
const sample={title:"Fee receipt",reference:"RCP-QA",school:{name:"QA School"},student:{name:"दीया श्रेष्ठ",className:"Grade V",section:"A"},date:"2083/09/16",lines:[{category:"Tuition",amount:2000},{category:"Bag",amount:800,month:"Poush"}],total:2800,totalLabel:"Total received",note:"Recorded school fee payment."};
test("browser PDF draws exact document details and valid PDF object offsets",async()=>{
 const {api,drawn,pages}=setup();const file=await api.createFeeDocumentPdf(sample);assert.equal(file.type,"application/pdf");assert.equal(file.name,"fee-receipt-RCP-QA.pdf");assert.equal(pages.length,1);
 for(const label of ["दीया श्रेष्ठ","Tuition","Bag","2,000.00","800.00","Rs 2,800.00","Total received"]) assert.ok(drawn.includes(label),label);
 const bytes=Buffer.from(await file.arrayBuffer()),pdf=bytes.toString("latin1");assert.match(pdf,/^%PDF-1.4/);
 const start=Number(pdf.match(/startxref\n(\d+)\n%%EOF/)[1]);assert.equal(bytes.subarray(start,start+4).toString(),"xref");
 const xref=pdf.slice(start).split("\n");const count=Number(xref[1].split(" ")[1]);for(let i=1;i<count;i++){const offset=Number(xref[2+i].slice(0,10));assert.ok(bytes.subarray(offset).toString().startsWith(i+" 0 obj\n"))}
});
test("long lists paginate without dropping fee lines or repeating totals",async()=>{
 const {api,drawn,pages}=setup();
 const lines=Array.from({length:60},(_,i)=>({category:"QA charge "+i+" long multilingual विवरण",month:"Poush",amount:100}));
 await api.createFeeDocumentPdf({...sample,title:"Fee notice",lines,total:6000,totalLabel:"Total due"});
 assert.ok(pages.length>1);for(let i=0;i<60;i++)assert.ok(drawn.some(s=>s.includes("QA charge "+i+" ")),i);
 assert.equal(drawn.filter(s=>s==="Total due").length,1);assert.equal(drawn.filter(s=>s==="Rs 6,000.00").length,1);
});
