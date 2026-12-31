import { randomUUID } from "node:crypto";
import request from "supertest";
import { todayInNepalBS } from "../../modules/fees/payments/feeReceiptDate.service";
import { nepaliMonths, feeObligations, summarizeObligations, obligationAmountAtMonth } from "../../modules/fees/billing/feeObligations.service";
import { app, authHeader, cleanDatabase, createTestStudent, createTestUser, disconnectDatabase, loginAs, fixturePrisma, seedSchoolContext } from "../helpers";

beforeAll(cleanDatabase);
afterAll(async () => { await cleanDatabase(); await disconnectDatabase(); });

it("issues credit stock to a student once, shares fees and receipts, and reconciles partial payments, returns and corrections under restricted roles", async () => {
  const date = todayInNepalBS();
  const month = nepaliMonths[Number(date.slice(5, 7)) - 1];
  const yearBS = date.slice(0, 4);
  const school = await seedSchoolContext({ schoolCode: "STOCKF", schoolName: "Stock Fee QA", studentName: "Aarav Rai", adminEmail: "admin@student-stock.test", yearBS });
  const foreign = await seedSchoolContext({ schoolCode: "FOREIGN", adminEmail: "admin@foreign-stock.test", yearBS });
  const second = await createTestStudent(school.section.id, { name: "Asha Gurung", rollNo: 2 });
  await createTestUser(school.school.id, "ACCOUNTANT", { email: "accountant@student-stock.test" });
  await createTestUser(school.school.id, "TEACHER", { email: "teacher@student-stock.test" });
  await createTestUser(foreign.school.id, "ACCOUNTANT", { email: "accountant@foreign-stock.test" });
  const auth = authHeader((await loginAs("accountant@student-stock.test")).token);
  const other = authHeader((await loginAs("accountant@foreign-stock.test")).token);
  const admin = authHeader((await loginAs("admin@student-stock.test")).token);
  const teacher = authHeader((await loginAs("teacher@student-stock.test")).token);
  const post = (path: string, body: object, token = auth) => request(app).post(path).set("Authorization", token).send(body);
  const create = async (path: string, body: object) => (await post(path, body).expect(201)).body.data;
  const get = (path: string, query: object = {}, token = auth) => request(app).get(path).set("Authorization", token).query(query);
  const scope = { studentId: school.student.id, academicYearId: school.year.id };
  const tuition = await create("/fees/categories", { name: "Tuition Fee" });
  await create("/fees/structure", { feeCategoryId: tuition.id, academicYearId: scope.academicYearId, gradeId: school.grade.id,
    amount: 2000, frequency: "MONTHLY", effectiveMonth: month });
  const sweater = await create("/inventory/items", { name: "Sweater", code: "SWEATER", unit: "piece" });
  const tie = await create("/inventory/items", { name: "Tie", code: "TIE", unit: "piece" });
  const supplier = await create("/inventory/parties", { kind: "PURCHASE", name: "Uniform Supplier" });
  await create("/inventory/entries", { kind: "PURCHASE", partyLedgerId: supplier.id, postingDate: date, documentDate: date,
    externalRef: "PAPER-STOCK-001", requestKey: randomUUID(), narration: "Received stock", lines: [
      { itemId: sweater.id, quantity: "5", unitPrice: "500" }, { itemId: tie.id, quantity: "5", unitPrice: "100" },
    ] });
  const issue = { ...scope, requestKey: randomUUID(), lines: [
    { itemId: sweater.id, quantity: "1", unitPrice: "800" }, { itemId: tie.id, quantity: "1", unitPrice: "200" },
  ] };
  await post("/inventory/student-issues", issue, admin).expect(403);
  await post("/inventory/student-issues", issue, teacher).expect(403);
  await post("/inventory/student-issues", issue, other).expect(404);
  await post("/inventory/student-issues", { ...issue, lines: [{ itemId: sweater.id, quantity: "6", unitPrice: "800" }] }).expect(409);
  await post("/inventory/student-issues", { ...issue, lines: [{ itemId: sweater.id, quantity: "1", unitPrice: "500001" }] }).expect(400);
  const issued = await create("/inventory/student-issues", issue);
  expect(issued).toMatchObject({ kind: "SALE", studentStock: true, total: "1000", linkedBalance: "1000.00", partyLedger: { name: "Aarav Rai" } });
  expect((await post("/inventory/student-issues", issue).expect(200)).body.data.id).toBe(issued.id);
  await post("/inventory/student-issues", { ...issue, lines: [{ itemId: sweater.id, quantity: "2", unitPrice: "800" }] }).expect(409);
  const [sweaterLine, tieLine] = issued.lines;
  const sweaterFee = sweaterLine.studentCharge.feeCategoryId, tieFee = tieLine.studentCharge.feeCategoryId;
  const balances = async () => Object.fromEntries((await get("/accounting/ledgers").expect(200)).body.data.map(row => [row.name,row.balance]));
  const ledger = async () => (await get("/fees/student-ledger/" + scope.studentId, { academicYearId: scope.academicYearId }).expect(200)).body.data;
  const notice = async () => (await get("/fees/invoice/" + scope.studentId, { academicYearId: scope.academicYearId, month, headerOnly: "1" }).expect(200)).body.data;
  const catalog = async () => (await get("/inventory/catalog").expect(200)).body.data.items;
  const issues = async () => (await get("/inventory/student-issues", scope).expect(200)).body.data.documents;
  expect((await get("/inventory/student-issues", scope, other).expect(200)).body.data.documents).toEqual([]);
  await get("/inventory/student-issues", scope, teacher).expect(403);
  expect(await balances()).toMatchObject({ "Student Stock Receivables": "1000.00", "Stock Sales": "-1000.00", "Cost of Goods Sold": "600.00", "Stock-in-Hand": "2400.00" });
  expect(await catalog()).toEqual(expect.arrayContaining([expect.objectContaining({ id: sweater.id, quantity: "4", stockValue: "2000" }),expect.objectContaining({ id: tie.id, quantity: "4", stockValue: "400" })]));
  expect((await ledger()).fixedFees).toEqual(expect.arrayContaining([expect.objectContaining({ categoryId: sweaterFee, categoryName: "Sweater × 1", amount: 800, paid: 0, frequency: "STOCK" }), expect.objectContaining({ categoryId: tieFee, amount: 200, paid: 0 })]));
  expect(await notice()).toMatchObject({ grandTotal: 3000, totalCurrent: 2000, totalOther: 1000, otherItems: expect.arrayContaining([expect.objectContaining({category:"Sweater × 1",amount:800}),expect.objectContaining({category:"Tie × 1",amount:200})]) });
  await post("/fees/notices", { ...scope, month }).expect(200);
  expect((await get("/fees/categories").expect(200)).body.data.map(row=>row.id)).not.toContain(sweaterFee);
  expect((await get("/fees/assignments", { ...scope, effectiveMonth: month }).expect(200)).body.data.map(row=>row.feeCategoryId)).not.toContain(sweaterFee);
  await post("/fees/assignments", { ...scope, feeCategoryId:sweaterFee, amount: 1, frequency:"ONE_TIME", effectiveMonth:month }).expect(400);
  await post("/fees/overrides", { ...scope, feeCategoryId:sweaterFee, discountType:"FLAT", overrideAmount: 1, effectiveMonth:month }).expect(400);
  await post("/fees/structure", { academicYearId:scope.academicYearId, gradeId:school.grade.id, feeCategoryId:sweaterFee, amount:1, frequency:"ONE_TIME", effectiveMonth:month }).expect(400);
  const collection = { ...scope, requestKey: randomUUID(), paymentDate: date, paymentMethod:"CASH", items:[{feeCategoryId:tuition.id,amount:1000,paidMonth:month},{feeCategoryId:sweaterFee,amount:400}] };
  const receipt = await create("/fees/payments/bulk", collection);
  expect(receipt.totalAmount).toBe(1400);
  const posted = (await get("/fees/receipt/" + receipt.receiptNumber).expect(200)).body.data;
  expect(posted).toMatchObject({ totalAmount:1400, items:expect.arrayContaining([{category:"Tuition Fee",amount:1000,paidMonth:month},{category:"Sweater × 1",amount:400,paidMonth:null}]) });
  await post("/fees/payments/bulk", collection).expect(200);
  expect(await balances()).toMatchObject({ Cash:"1400.00", "School Fee Receipts Clearing":"-1000.00", "Student Stock Receivables":"600.00", "Stock Sales":"-1000.00", "Stock-in-Hand":"2400.00" });
  expect((await get("/accounting/fee-clearing",{date}).expect(200)).body.data.total).toBe("1000.00");
  expect((await issues())[0].linkedBalance).toBe("600.00");
  await request(app).delete(`/students/${scope.studentId}/permanent`).set("Authorization",auth).send({confirm:"DELETE Aarav Rai",reason:"Unsettled"}).expect(409);
  expect(await notice()).toMatchObject({ grandTotal:1600,totalCurrent:1000,totalOther:600 });
  await post("/fees/payments/bulk",{...collection,requestKey:randomUUID(),items:[{feeCategoryId:sweaterFee,amount:401}]}).expect(409);
  await post("/fees/payments/bulk",{...collection,studentId:second.id,requestKey:randomUUID(),items:[{feeCategoryId:sweaterFee,amount:1}]}).expect(409);
  const cashLedger=(await get("/accounting/ledgers").expect(200)).body.data.find(row=>row.name==="Cash");
  await post("/inventory/documents/"+issued.id+"/settlements",{ledgerId:cashLedger.id,amount:"1",kind:"RECEIPT",postingDate:date,requestKey:randomUUID()}).expect(400);
  const ret = (lineId:string)=>({...scope,requestKey:randomUUID(),reason:"Returned unused item",lines:[{originalLineId:lineId,quantity:"1"}]});
  await post("/inventory/documents",{kind:"CREDIT_NOTE",originalId:issued.id,postingDate:date,narration:"Attempted generic return",requestKey:randomUUID(),lines:[{originalLineId:tieLine.id,quantity:"1"}]}).expect(400);
  await post("/inventory/student-issues/"+issued.id+"/returns",{...ret(sweaterLine.id),lines:[{originalLineId:sweaterLine.id,quantity:"2"}]}).expect(409);
  const tieReturn=ret(tieLine.id);
  await post("/inventory/student-issues/"+issued.id+"/returns",tieReturn).expect(201);
  await post("/inventory/student-issues/"+issued.id+"/returns",tieReturn).expect(200);
  expect(await balances()).toMatchObject({ Cash:"1400.00","Student Stock Receivables":"400.00","Stock Sales":"-800.00","Cost of Goods Sold":"500.00","Stock-in-Hand":"2500.00" });
  expect(await notice()).toMatchObject({ grandTotal:1400,totalOther:400 });
  const paymentId=posted.correctionOptions.find(row=>row.category==="Sweater × 1").paymentId;
  await request(app).delete("/fees/payments/"+paymentId).set("Authorization",auth).send({reason:"Erroneous stock receipt line"}).expect(200);
  await request(app).delete("/fees/payments/"+paymentId).set("Authorization",auth).send({reason:"Duplicate"}).expect(400);
  expect(await balances()).toMatchObject({ Cash:"1000.00","Student Stock Receivables":"800.00","School Fee Receipts Clearing":"-1000.00","Stock-in-Hand":"2500.00","Stock Sales":"-800.00" });
  expect((await get("/fees/receipt/"+receipt.receiptNumber).expect(200)).body.data.corrections).toEqual(expect.arrayContaining([expect.objectContaining({category:"Sweater × 1",amount:400})]));
  await create("/fees/payments/bulk",{...collection,requestKey:randomUUID(),items:[{feeCategoryId:tuition.id,amount:1000,paidMonth:month},{feeCategoryId:sweaterFee,amount:800}]});
  expect(await balances()).toMatchObject({ Cash:"2800.00","Student Stock Receivables":"0.00","School Fee Receipts Clearing":"-2000.00","Stock Sales":"-800.00","Cost of Goods Sold":"500.00","Stock-in-Hand":"2500.00" });
  expect(await notice()).toMatchObject({grandTotal:0});
  expect((await issues())[0].linkedBalance).toBe("0.00");
  expect(await catalog()).toEqual(expect.arrayContaining([expect.objectContaining({ id: sweater.id,quantity:"4",stockValue:"2000" }),expect.objectContaining({id:tie.id,quantity:"5",stockValue:"500"})]));
  const statements=(await get("/accounting/financial-statements",{from:date,to:date}).expect(200)).body.data;
  expect(statements.trialBalance.difference).toBe("0.00");expect(statements.balanceSheet.difference).toBe("0.00");
  expect(await fixturePrisma.stockDocument.count({where:{schoolId:school.school.id}})).toBe(3);
  expect(await fixturePrisma.feePayment.count({where:{academicYearId:scope.academicYearId,stockSettlementJournalId:{not:null}}})).toBe(2);
  // The same student has paid tuition and stock; preserve every posted transaction.
  await fixturePrisma.student.update({where:{id:scope.studentId},data:{fatherPhone:"9800000001",motherPhone:"9800000002",fatherOccupation:"Demo",motherOccupation:"Demo",foodAllergy:"Synthetic allergy",governmentStudentId:"0000123",parentEmail:"parent@synthetic.test",transportationRequired:true,medicalCondition:"Synthetic condition",medicalDetails:"Synthetic details",guardianPhone:"9800000003",address:"Synthetic address"}});
  const parent=await createTestUser(school.school.id,"PARENT",{email:"parent@archive-stock.test",isActive:false});
  await fixturePrisma.parentStudent.create({data:{parentId:parent.id,studentId:scope.studentId}});
  const beforeBooks=await balances(), beforeStock=await catalog();
  const receiptCount=await fixturePrisma.feePayment.count({where:{studentId:scope.studentId}});
  const journalCount=await fixturePrisma.accountingJournal.count({where:{schoolId:school.school.id}});
  const impact=(await get(`/students/${scope.studentId}/delete-impact`).expect(200)).body.data;
  expect(impact).toMatchObject({financialHistory:true,blockers:[]});
  await request(app).delete(`/students/${scope.studentId}/permanent`).set("Authorization",admin).send({confirm:"DELETE Aarav Rai",reason:"QA"}).expect(403);
  await request(app).delete(`/students/${scope.studentId}/permanent`).set("Authorization",auth).send({confirm:"DELETE Aarav Rai",reason:"Synthetic profile archive"}).expect(200);
  const archived=await fixturePrisma.student.findUniqueOrThrow({where:{id:scope.studentId}});
  expect(archived).toMatchObject({name:"Aarav Rai",isActive:false,rollNo:null,archivedAt:expect.any(Date),fatherPhone:null,motherPhone:null,fatherOccupation:null,motherOccupation:null,foodAllergy:null,governmentStudentId:null,parentEmail:null,transportationRequired:null,medicalCondition:null,medicalDetails:null,guardianPhone:null,address:null});
  expect(await fixturePrisma.parentStudent.count({where:{studentId:scope.studentId}})).toBe(0);
  expect(await balances()).toEqual(beforeBooks);
  expect(await catalog()).toEqual(beforeStock);
  expect(await fixturePrisma.accountingJournal.count({where:{schoolId:school.school.id}})).toBe(journalCount);
  expect(await fixturePrisma.feePayment.count({where:{studentId:scope.studentId}})).toBe(receiptCount);
  expect((await get("/fees/receipt/"+receipt.receiptNumber).expect(200)).body.data).toMatchObject({totalAmount:1400,student:{name:"Aarav Rai"},correctionOptions:[]});
  await get(`/students/${scope.studentId}`).expect(404);
  expect((await get("/students",{search:"Aarav"}).expect(200)).body.data).toEqual([]);
  await post(`/students/${scope.studentId}/reactivate`,{}).expect(404);
  // The same core fee access remains, but issuing stock is Pro-only and accountant-only.
  await fixturePrisma.schoolSubscription.update({where:{schoolId:school.school.id},data:{paidPlan:"STANDARD"}});
  await post("/inventory/student-issues",{...issue,requestKey:randomUUID()}).expect(403);
});

it("keeps historical stock obligations unchanged when an unpaid item is returned in a later month", () => {
  const stock = { feeCategoryId: "stock", frequency: "STOCK", amount: 400, feeCategory: { name: "private", stockLabel: "Sweater × 2" },
    monthChanges: [{ month: 4, value: { amount: 800, frequency: "STOCK" } }, { month: 6, value: { amount: 400, frequency: "STOCK" } }] };
  const obligations = feeObligations([], [stock], [], {}, 1);
  expect(obligations).toHaveLength(1);
  expect(obligations[0]).toMatchObject({ amount: 400, dueMonth: 4, paidMonth: null });
  expect(obligationAmountAtMonth(obligations[0], 4)).toBe(800);
  expect(summarizeObligations(obligations, [], 4).balance).toBe(800);
  expect(summarizeObligations(obligations, [], 5).balance).toBe(400);
  expect(summarizeObligations(obligations, [], 2).balance).toBe(0);
});
