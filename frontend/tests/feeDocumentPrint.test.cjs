const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),ts=require("typescript");
const source=fs.readFileSync(path.join(__dirname,"../src/lib/feePrintUtils.ts"),"utf8");
const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function setup(){
 const module={exports:{}};let html="";
 const win={document:{open(){},write(v){html=v},close(){}},requestAnimationFrame(){},print(){}};
 vm.runInNewContext(compiled,{module,exports:module.exports,require(name){if(name==="./feeAmounts")return require("../src/lib/feeAmounts.ts");throw Error(name)},window:{open:()=>win}});
 return {api:module.exports,html:()=>html};
}
const school={name:"Synthetic School"},student={name:"Aarav <Rai>",className:"Grade V",section:"A",rollNo:3};
const invoice={school,student,yearBS:"2083",month:"Poush",noticeDate:"2083/09/16",dueDate:"2083/09/30",reference:"FN-TEST-1",version:1,paymentNotice:true,totalArrears:500,currentItems:[{category:"Tuition",amount:2000}],otherItems:[{category:"Food",amount:1000}]};
test("notice student card retains exact details, due amount, dates, brand and proper escaping",()=>{
 const {api,html}=setup();api.printInvoice(invoice);
 const doc=html();
 for(const val of ["notice-student","Aarav &lt;Rai&gt;","Grade V · Section A · Roll 3","2083/09/16","2083/09/30","FN-TEST-1","3,500.00","www.zentaralabs.com","+977 9761154213"])assert.ok(doc.includes(val),val);
 assert.ok(!doc.includes("school.zentaralabs.com"));assert.match(doc,/<table class="billing-table"/);assert.match(doc,/<tfoot>/);assert.match(doc,/Amount \(Rs\)/);
 assert.ok(!doc.includes("<Rai>"));
});
test("bulk compact slips retain the card and company footer for all notices",()=>{
 const {api,html}=setup();api.printBulkInvoices([invoice,invoice,invoice,invoice],"compact");
 assert.equal((html().match(/class="notice-student"/g)||[]).length,4);
 assert.equal((html().match(/www\.zentaralabs\.com/g)||[]).length,4);
});
test("receipt preserves original layout and uses the exact company footer",()=>{
 const {api}=setup();const html=()=>api.buildReceiptHtml({school,student,receiptNumber:"RCP-TEST",paymentDate:"2083/09/16",paymentMethod:"CASH",items:[{category:"Tuition",amount:1000,paidMonth:"Poush"}],totalAmount:1000});
 assert.ok(html().includes('class="info-grid"'));assert.match(html(),/class="billing-table"/);assert.match(html(),/<tfoot>/);assert.ok(!html().includes('class="notice-student"'));
 assert.ok(html().includes("www.zentaralabs.com"));assert.ok(html().includes("1,000.00"));assert.ok(!html().includes("school.zentaralabs.com"));
});

test("noncash student credit settlement does not claim cash received",()=>{
 const {api}=setup();const html=()=>api.buildReceiptHtml({school,student,receiptNumber:"RCP-CREDIT",paymentDate:"2083/09/16",paymentMethod:"STUDENT_CREDIT",items:[{category:"Tuition",amount:600,paidMonth:"Poush"}],totalAmount:600});
 assert.match(html(),/Student Credit Settlement/);assert.match(html(),/TOTAL CREDIT APPLIED/);assert.doesNotMatch(html(),/TOTAL RECEIVED/);
});


test("receipt print restrictions and monochrome-safe table survive shared preview",()=>{
 const {api}=setup();
 const receipt={school,student,receiptNumber:"RCP-TEST",paymentDate:"2083/09/16",paymentMethod:"CASH",items:[{category:"<script>alert(1)</script>",amount:1000,paidMonth:"Poush"}],totalAmount:1000};
 assert.equal(api.buildReceiptHtml({...receipt,printAllowed:false}),null);
 const html=api.buildReceiptHtml(receipt);
 assert.doesNotMatch(html,/<script>/);assert.match(html,/&lt;script&gt;/);
 assert.match(html,/color: #173f3b; border: 1px solid #0f766e/);assert.match(html,/print-color-adjust: exact/);
 assert.match(html,/TOTAL RECEIVED/);assert.match(html,/1,000.00/);
});
