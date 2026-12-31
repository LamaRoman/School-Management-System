import { createHash } from "node:crypto";
import { InventoryLedgerRole, Prisma } from "@prisma/client";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { ConflictError } from "../../errors/ConflictError";
import { NotFoundError } from "../../errors/NotFoundError";
import { assertLiquidFunds, assertPostingDate, createJournal, lockBooks } from "../accounting/accounting.service";
import type { AuthPayload } from "../auth/auth";
import type { z } from "zod";
import * as validation from "./inventory.validation";
import * as repository from "./inventory.repository";
import { ensureSystemLedgers, invoiceParty, maxValue, rounded, zero } from "./inventory.service";
import { createStockCharge, reduceStockCharge, studentReceivableLedger, studentStockRole, stockChargePaid, validateStudentStockScope, type StudentStockScope, type ManagedCharge } from "./studentStockCharges.service";
import { inSchoolTransaction } from "../schools/schoolTransaction";
import { collectPayments } from "../fees/payments/feePayment.service";
import { creditLedger, recordCredit, assertCreditAccess, studentCreditMethod, creditBalance } from "./studentCredit.service";
import { todayInNepalBS } from "../fees/payments/feeReceiptDate.service";

type InvoiceInput = z.infer<typeof validation.invoiceSchema>;

type ReturnInput = z.infer<typeof validation.returnSchema>;

function isReturn(input: InvoiceInput | ReturnInput): input is ReturnInput {
  return input.kind === "DEBIT_NOTE" || input.kind === "CREDIT_NOTE";
}

const maxQuantity = new Prisma.Decimal("9999999999999.999");

function balanceFor(document: Pick<repository.SettlementDocument, "kind" | "total" | "returns" | "settlement" | "subsequentPayments">) {
  const returned = document.returns.reduce((sum, row) => sum.plus(row.total).minus(row.settlement?.lines[0]?.debit ?? 0), zero);
  const linkedBalance = document.subsequentPayments.reduce((balance, payment) => {
    const reduces = payment.kind === (document.kind === "PURCHASE" ? "PAYMENT" : "RECEIPT");
    return balance.plus(payment.lines[0].debit.mul(reduces ? -1 : 1));
  }, document.total.minus(returned).minus(document.settlement?.lines[0]?.debit ?? 0));
  return linkedBalance;
}

function invoiceDisplay({ partyName, partyLedger, lines, ...document }: repository.StockDocumentDetails) {
  const studentStock = partyLedger.inventoryRole === studentStockRole;
  const linkedPaid = studentStock && document.kind === "SALE" ? lines.reduce((sum, line) =>
    sum.plus(line.studentFeeAssignment ? Prisma.Decimal.min(stockChargePaid(line.studentFeeAssignment), new Prisma.Decimal(line.studentFeeAssignment.amount)) : zero), zero) : zero;
  const { inventoryRole, ...party } = partyLedger;
  return {
    ...document, ...(studentStock ? { studentStock: true } : {}), linkedBalance: balanceFor(document).minus(linkedPaid).toFixed(2),
    partyLedger: { ...party, name: partyName ?? partyLedger.name },
    lines: lines.map(({ itemName, item, studentFeeAssignment, ...line }) => ({
      ...line, item: { ...item, name: itemName ?? item.name },
      ...(studentFeeAssignment ? { studentCharge: { feeCategoryId: studentFeeAssignment.feeCategoryId,
        amount: new Prisma.Decimal(studentFeeAssignment.amount).toFixed(2), paid: Prisma.Decimal.min(stockChargePaid(studentFeeAssignment),new Prisma.Decimal(studentFeeAssignment.amount)).toFixed(2) } } : {}),
    })),
  };
}

type Stock = { id: string; name: string; quantity: Prisma.Decimal; stockValue: Prisma.Decimal };

type DocumentLine = {
  stock: Stock;
  itemName: string;
  unit?: string;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  amount: Prisma.Decimal;
  discount?: Prisma.Decimal;
  cost: Prisma.Decimal;
  vatRate?: Prisma.Decimal | null;
  vatAmount: Prisma.Decimal;
  originalLineId?: string;
  studentCharge?: ManagedCharge | null;
};

function outgoingCost(stock: Stock, quantity: Prisma.Decimal) {
  if (stock.quantity.lessThan(quantity)) throw new ConflictError(`Insufficient stock for ${stock.name}.`);
  return quantity.equals(stock.quantity) ? stock.stockValue : rounded(stock.stockValue.mul(quantity).div(stock.quantity));
}

async function invoiceLines(tx: Prisma.TransactionClient, schoolId: string, input: InvoiceInput) {
  const ids = input.lines.map(line => line.itemId);
  if (new Set(ids).size !== ids.length) throw new BusinessRuleError("Add each stock item only once per entry.");
  const stocks = await repository.findItemsForPosting(tx, schoolId, ids);
  if (stocks.length !== ids.length) throw new BusinessRuleError("Choose stock items from this school.");
  const byId = new Map(stocks.map(stock => [stock.id, stock]));
  return input.lines.map(({ itemId, quantity, unitPrice, discount, unit, vatRate, vatAmount }): DocumentLine => {
    const stock = byId.get(itemId)!;
    if (stock.openingDate && input.postingDate < stock.openingDate) {
      throw new ConflictError(`The posting date cannot be before opening stock for ${stock.name}.`);
    }
    if (stock.unit && unit && stock.unit.toLowerCase() !== unit.toLowerCase()) {
      throw new ConflictError(`Use the existing unit (${stock.unit}) for ${stock.name}.`);
    }
    const amount = rounded(quantity.mul(unitPrice)).minus(discount ?? zero);
    if (amount.lte(0) || amount.greaterThan(maxValue)) throw new BusinessRuleError("Each transaction line must have a supported positive value.");
    const tax = vatAmount ?? (vatRate ? rounded(amount.mul(vatRate).div(100)) : zero);
    if (tax.greaterThan(amount)) throw new BusinessRuleError("VAT cannot exceed the line amount.");
    return { stock, itemName: stock.name, unit: stock.unit ? undefined : unit, quantity, unitPrice, discount, amount, vatRate, vatAmount: tax, cost: input.kind === "PURCHASE" ? amount : outgoingCost(stock, quantity) };
  });
}

async function returnLines(tx: Prisma.TransactionClient, schoolId: string, input: ReturnInput) {
  const original = await repository.findReturnSource(tx, { schoolId, id: input.originalId, kind: input.kind === "DEBIT_NOTE" ? "PURCHASE" : "SALE" });
  if (!original) throw new NotFoundError("Choose an original transaction of the matching type.");
  if (input.postingDate < original.journal.postingDate) throw new BusinessRuleError("A return cannot be dated before its original transaction.");
  const ids = input.lines.map(line => line.originalLineId);
  if (new Set(ids).size !== ids.length) throw new BusinessRuleError("Add each original transaction line only once.");
  const originalById = new Map(original.lines.map(line => [line.id, line]));
  const lines = input.lines.map(({ originalLineId, quantity }): DocumentLine => {
    const line = originalById.get(originalLineId);
    if (!line) throw new BusinessRuleError("Every returned item must belong to the selected transaction.");
    const alreadyReturned = line.returns.reduce((sum, row) => sum.plus(row.quantity), zero);
    const cumulative = alreadyReturned.plus(quantity);
    if (cumulative.greaterThan(line.quantity)) throw new ConflictError(`Return quantity exceeds the unreturned quantity for ${line.item.name}.`);
    const proration = (value: Prisma.Decimal) => rounded(value.mul(cumulative).div(line.quantity))
      .minus(rounded(value.mul(alreadyReturned).div(line.quantity)));
    return {
      stock: line.item, itemName: line.itemName ?? line.item.name, quantity, unitPrice: line.unitPrice, discount: line.discount ? proration(line.discount) : undefined, amount: proration(line.amount), originalLineId,
      vatRate: line.vatRate, vatAmount: proration(line.vatAmount), studentCharge: line.studentFeeAssignment,
      cost: input.kind === "DEBIT_NOTE" ? outgoingCost(line.item, quantity) : proration(line.cost),
    };
  });
  return { original, lines };
}

export async function getEvidence(schoolId: string, id: string) {
  const record = await repository.findEvidence(schoolId, id);
  if (!record?.evidence || !record.evidenceType) throw new NotFoundError("Document attachment unavailable.");
  return record;
}

export async function listDocuments(schoolId: string, filters: z.infer<typeof validation.listDocumentsSchema>) {
  const docs = await repository.listDocuments({
      schoolId, kind: filters.kind, externalRef: filters.externalRef,
      journal: { fiscalRef: filters.fiscalRef, number: filters.invoice ?? (filters.before ? { lt: filters.before } : undefined) },
    });
  return { documents: docs.slice(0, 30).map(invoiceDisplay), nextBefore: docs.length > 30 ? docs[29].journal.number : null };
}

export async function listSettlementOptions(schoolId: string, filters: z.infer<typeof validation.settlementOptionsSchema>) {
  const rows = await repository.listSettlementDocuments(schoolId, filters.partyLedgerId, filters.before);
  const documents = rows.slice(0, 30).flatMap(row => {
    const balance = balanceFor(row);
    const outgoing = (row.kind === "PURCHASE") === balance.gt(0);
    if (balance.isZero() || outgoing !== (filters.kind === "PAYMENT")) return [];
    const minimumPostingDate = [row.journal, ...row.subsequentPayments, ...row.returns.map(r => r.journal)]
      .reduce((latest, journal) => journal.postingDate > latest ? journal.postingDate : latest, row.journal.postingDate);
    return [{ id: row.id, kind: row.kind, fiscalRef: row.journal.fiscalRef, externalRef: row.externalRef,
      postingDate: row.journal.postingDate, minimumPostingDate, total: row.total.toFixed(2), outstanding: balance.abs().toFixed(2),
      isRefund: balance.lt(0) }];
  });
  return { documents, nextBefore: rows.length > 30 ? rows[29].journal.number : null };
}

export async function postDocument(
  schoolId: string,
  actor: AuthPayload,
  input: z.infer<typeof validation.postingSchema>,
  evidence: ReturnType<typeof validation.decodeEvidence>,
  requiresEntryReference: boolean,
  studentScope?: StudentStockScope,
  enclosingTx?: Prisma.TransactionClient,
  unpaidOnly = false,
) {
  assertPostingDate(input.postingDate);
  // The entries endpoint requires a document reference or a reason it is missing.
  if (requiresEntryReference) {
    if (!input.externalRef && !input.missingRefReason) throw new BusinessRuleError("Enter the document number or explain why it is unavailable.");
    if (input.externalRef && !input.documentDate) throw new BusinessRuleError("Enter the original document date.");
  }
  if (input.documentDate) {
    assertPostingDate(input.documentDate);
    if (input.documentDate > input.postingDate) throw new BusinessRuleError("Document date cannot follow the posting date.");
  }
  if (input.externalRef && input.missingRefReason) throw new BusinessRuleError("Choose a reference or a reason, not both.");
  const { requestKey, ...payload } = input;
  const requestHash = createHash("sha256").update(JSON.stringify(studentScope ? { payload, studentScope, ...(unpaidOnly?{unpaidOnly:true}:{}) } : payload)).digest("hex");
  const run = async (tx: Prisma.TransactionClient) => {
    // Shares the lock used by payment/receipt vouchers and prevents overselling and over-returning.
    await lockBooks(tx, schoolId);
    const prior = await repository.findPostedDocument(tx, schoolId, requestKey);
    if (prior) {
      if (prior.requestHash !== requestHash || !prior.stockDocuments.length) {
        throw new ConflictError("This request was already used for another voucher.");
      }
      return { document: prior.stockDocuments[0], created: false };
    }

    const studentIssue = studentScope ? await validateStudentStockScope(tx, schoolId, studentScope, input.postingDate) : null;
    if (studentScope && (input.settlement || (input.kind !== "SALE" && input.kind !== "CREDIT_NOTE")))
      throw new BusinessRuleError("Student stock is settled through Fee Collection only.");
    let refundCredit = zero;
    let partyLedgerId: string;
    let partyName: string;
    let originalId: string | undefined;
    let lines: DocumentLine[];
    if (isReturn(input)) {
      const returned = await returnLines(tx, schoolId, input);
      const isStudentReturn = returned.original.partyLedger.inventoryRole === studentStockRole;
      if (isStudentReturn !== Boolean(studentScope))
        throw new BusinessRuleError(isStudentReturn ? "Return student stock from the student's fee account." : "Choose a student stock issue.");
      if (studentScope) for (const line of returned.lines) {
        if (!line.studentCharge) throw new ConflictError("Stock charge link is missing.");
        if (unpaidOnly && (!stockChargePaid(line.studentCharge).isZero() || !new Prisma.Decimal(line.studentCharge.amount).equals(line.amount.plus(line.vatAmount)))) throw new ConflictError("This charge has changed or has a payment. Use the regular stock return workflow.");
        refundCredit = refundCredit.plus(await reduceStockCharge(tx, line.studentCharge, studentScope, studentIssue!.month, line.amount.plus(line.vatAmount)));
      }
      partyLedgerId = returned.original.partyLedgerId;
      partyName = returned.original.partyName ?? returned.original.partyLedger.name;
      originalId = returned.original.id;
      lines = returned.lines;
    } else if (studentIssue) {
      const party = await studentReceivableLedger(tx, schoolId);
      partyLedgerId = party.id;
      partyName = studentIssue.student.name;
      lines = await invoiceLines(tx, schoolId, input);
    } else {
      const party = await repository.findInvoiceParty(tx, {
          id: input.partyLedgerId, schoolId, inventoryRole: null, feeRole: null,
          group: { in: [invoiceParty[input.kind].group, invoiceParty[input.kind].legacyGroup] },
        });
      if (!party) throw new BusinessRuleError(input.kind === "PURCHASE" ? "Choose a supplier payable ledger." : "Choose a customer receivable ledger.");
      partyLedgerId = party.id;
      partyName = party.name;
      lines = await invoiceLines(tx, schoolId, input);
    }
    // The school books lock serializes concurrent submissions, including retries.
    if (input.externalRef) {
      const date = input.documentDate ?? input.postingDate;
      const year = Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 4 ? 1 : 0);
      const period = { gte: `${year}/04/01`, lt: `${year + 1}/04/01` };
      const duplicate = await repository.findDuplicateDocument(tx, {
          schoolId, partyLedgerId, kind: input.kind, externalRef: { equals: input.externalRef, mode: "insensitive" },
          OR: [{ documentDate: period }, { documentDate: null, journal: { postingDate: period } }],
        });
      if (duplicate) throw new ConflictError("This party already has that document number for this transaction type and fiscal year.");
    }
    const subtotal = lines.reduce((sum, line) => sum.plus(line.amount), zero);
    const vatAmount = lines.reduce((sum, line) => sum.plus(line.vatAmount), zero);
    const total = subtotal.plus(vatAmount);
    const cost = lines.reduce((sum, line) => sum.plus(line.cost), zero);
    if (total.greaterThan(maxValue) || cost.greaterThan(maxValue)) throw new BusinessRuleError("Document value exceeds the supported amount.");
    if (total.equals(0) && cost.equals(0)) throw new BusinessRuleError("Choose quantities that produce a nonzero return value.");

    const purchaseSide = input.kind === "PURCHASE" || input.kind === "DEBIT_NOTE";
    const vatRole = vatAmount.isZero() ? undefined : purchaseSide ? "INPUT_VAT" : "OUTPUT_VAT";
    const system = await ensureSystemLedgers(tx, schoolId, vatRole);
    const stockLedger = system.get(InventoryLedgerRole.STOCK)!;
    const salesLedger = system.get(InventoryLedgerRole.SALES)!;
    const costLedger = system.get(InventoryLedgerRole.COST_OF_SALES)!;
    const varianceLedger = system.get(InventoryLedgerRole.PURCHASE_RETURN_VARIANCE)!;
    const postLine = (ledgerId: string, signedDebit: Prisma.Decimal) => ({
      ledgerId, debit: signedDebit.greaterThan(0) ? signedDebit : zero,
      credit: signedDebit.lessThan(0) ? signedDebit.negated() : zero,
    });
    const journalByKind = {
      PURCHASE: () => [postLine(stockLedger, subtotal), postLine(partyLedgerId, total.negated())],
      SALE: () => [postLine(partyLedgerId, total), postLine(salesLedger, subtotal.negated()), postLine(costLedger, cost), postLine(stockLedger, cost.negated())],
      DEBIT_NOTE: () => [postLine(partyLedgerId, total), postLine(stockLedger, cost.negated()), postLine(varianceLedger, cost.minus(subtotal))],
      CREDIT_NOTE: () => [postLine(salesLedger, subtotal), postLine(partyLedgerId, total.negated()), postLine(stockLedger, cost), postLine(costLedger, cost.negated())],
    };
    const journalLines = journalByKind[input.kind]();
    if (studentScope && refundCredit.gt(0)) {
      await assertCreditAccess(tx,schoolId,actor);
      journalLines[1] = postLine(partyLedgerId,total.minus(refundCredit).negated());
      journalLines.push(postLine(await creditLedger(tx,schoolId),refundCredit.negated()));
    }
    if (vatRole) {
      const taxDebit = input.kind === "PURCHASE" || input.kind === "CREDIT_NOTE" ? vatAmount : vatAmount.negated();
      journalLines.push(postLine(system.get(vatRole)!, taxDebit));
    }
    const journal = await createJournal(tx, {
      schoolId, kind: input.kind, postingDate: input.postingDate, narration: input.narration,
      createdById: actor.userId, requestKey, requestHash,
      lines: journalLines.filter(line => !line.debit.equals(0) || !line.credit.equals(0)),
    });
    if (studentScope && refundCredit.gt(0)) await recordCredit(tx,schoolId,studentScope,journal.id,"RETURN",refundCredit,input.narration);
    let settlementId: string | undefined;
    if (input.settlement) {
      const { amount, ledgerId } = input.settlement;
      if (amount.gt(total)) throw new BusinessRuleError("Payment cannot exceed this entry total.");
      const liquid = await repository.findImmediateSettlementAccount(tx, schoolId, ledgerId);
      if (!liquid) throw new BusinessRuleError("Select a cash or bank ledger belonging to this school.");
      const outgoing = input.kind === "PURCHASE" || input.kind === "CREDIT_NOTE";
      if (outgoing) await assertLiquidFunds(tx, schoolId, liquid, input.postingDate, amount);
      const settlement = await createJournal(tx, {
        schoolId, kind: outgoing ? "PAYMENT" : "RECEIPT", postingDate: input.postingDate,
        narration: `Settlement of voucher #${journal.number} · ${partyName}`,
        createdById: actor.userId, requestKey: `stock-settlement:${requestKey}`, requestHash,
        lines: [
          postLine(outgoing ? partyLedgerId : ledgerId, amount),
          postLine(outgoing ? ledgerId : partyLedgerId, amount.negated()),
        ],
      });
      settlementId = settlement.id;
    }
    const document = await repository.createDocument(tx, {
      schoolId, journalId: journal.id, settlementId, ...evidence, partyPan: input.partyPan,
      kind: input.kind, partyLedgerId, partyName, originalId, externalRef: input.externalRef || null,
      documentDate: input.documentDate, missingRefReason: input.missingRefReason, total, vatAmount,
    });

    const incoming = input.kind === "PURCHASE" || input.kind === "CREDIT_NOTE";
    for (const { stock, unit, quantity, cost } of lines) {
      const balance = incoming ? stock.quantity.plus(quantity) : stock.quantity.minus(quantity);
      const value = incoming ? stock.stockValue.plus(cost) : stock.stockValue.minus(cost);
      if (balance.greaterThan(maxQuantity) || value.greaterThan(maxValue)) throw new BusinessRuleError(`Stock balance exceeds the supported limit for ${stock.name}.`);
      await repository.setStockBalance(tx, stock.id, { quantity: balance, stockValue: value, ...(unit ? { unit } : {}) });
    }
    const lineRecords: Prisma.StockDocumentLineCreateManyInput[] = [];
    for (const [position, { stock, itemName, quantity, unitPrice, discount, amount, cost, vatRate, vatAmount, originalLineId }] of lines.entries()) {
      const charge = studentIssue && studentScope && !isReturn(input) ? await createStockCharge(tx, schoolId, studentScope,
        studentIssue.month, journal.fiscalRef!, position, itemName, quantity, amount.plus(vatAmount)) : undefined;
      lineRecords.push({ schoolId, documentId: document.id, itemId: stock.id, itemName, quantity, unitPrice, discount, amount, cost, vatRate, vatAmount,
        originalLineId, position, studentFeeAssignmentId: charge?.id });
    }
    await repository.createDocumentLines(tx, lineRecords);
    return {
      document: await repository.readCreatedDocument(tx, document.id),
      created: true,
    };
  };
  const result = enclosingTx ? await run(enclosingTx) : studentScope ? await inSchoolTransaction(schoolId, run, { timeout: 15000 })
    : await repository.inTransaction(run, { timeout: 15000 });
  return { document: invoiceDisplay(result.document), created: result.created };
}

export async function exchangeStudentStock(schoolId:string,actor:AuthPayload,originalId:string,body:z.infer<typeof validation.studentExchangeSchema>) {
  const {studentId,academicYearId,requestKey,reason,lines,replacements}=body;
  const scope={studentId,academicYearId}, postingDate=todayInNepalBS();
  return inSchoolTransaction(schoolId,async tx=>{
    await lockBooks(tx,schoolId);
    await assertCreditAccess(tx,schoolId,actor);
    const returned=await postDocument(schoolId,actor,{kind:"CREDIT_NOTE",originalId,postingDate,
      narration:"Student exchange return · "+reason,requestKey:"student-exchange-return:"+requestKey,lines},{},false,scope,tx);
    const issued=await postDocument(schoolId,actor,{kind:"SALE",partyLedgerId:"student-stock",postingDate,
      narration:"Student exchange replacement · "+reason,requestKey:"student-exchange-issue:"+requestKey,lines:replacements},{},false,scope,tx);
    if(returned.created!==issued.created)throw new ConflictError("Exchange requires review before retrying.");
    let used=zero;
    if(issued.created){
      const entry=await tx.studentCreditEntry.findFirst({where:{schoolId,studentId,journal:{requestKey:"student-exchange-return:"+requestKey}},select:{amount:true}});
      let credit=entry?.amount??zero;
      const items:{feeCategoryId:string;amount:number}[]=[];
      for(const line of issued.document.lines){
        if(!line.studentCharge)throw new ConflictError("Replacement charge is missing.");
        const amount=Prisma.Decimal.min(credit,new Prisma.Decimal(line.studentCharge.amount));
        if(amount.gt(0)){
          items.push({feeCategoryId:line.studentCharge.feeCategoryId,amount:amount.toNumber()});
          used=used.plus(amount);credit=credit.minus(amount);
        }
      }
      if(items.length){
        const result=await collectPayments(schoolId,undefined,actor,{...scope,paymentDate:postingDate,
          paymentMethod:studentCreditMethod,remarks:"Credit applied for exchange · "+reason,requestKey:"exchange_credit_"+requestKey,items},tx);
        if(!result.created)throw new ConflictError("Exchange credit application requires review.");
      }
    } else {
      const entry=await tx.studentCreditEntry.findFirst({where:{schoolId,studentId,journal:{requestKey:"school-fee:exchange_credit_"+requestKey}},select:{amount:true}});
      used=entry?.amount.negated()??zero;
    }
    return {created:issued.created,returnReference:returned.document.journal.fiscalRef,
      issueReference:issued.document.journal.fiscalRef,creditApplied:used.toFixed(2),
      replacementDue:issued.created?new Prisma.Decimal(issued.document.total).minus(used).toFixed(2):
        new Prisma.Decimal(issued.document.linkedBalance).toFixed(2),availableCredit:(await creditBalance(tx,schoolId,studentId)).toFixed(2)};
  },{timeout:15000});
}

export async function listStudentIssues(schoolId: string, filters: z.infer<typeof validation.listStudentIssuesSchema>) {
  const docs = await repository.listDocuments({
    schoolId, kind: "SALE", partyLedger: { inventoryRole: studentStockRole },
    lines: { some: { studentFeeAssignment: { studentId: filters.studentId, academicYearId: filters.academicYearId, ...(filters.feeCategoryId ? {feeCategoryId:filters.feeCategoryId} : {}) } } },
    journal: { number: filters.before ? { lt: filters.before } : undefined },
  });
  return { documents: docs.slice(0, 30).map(invoiceDisplay), nextBefore: docs.length > 30 ? docs[29].journal.number : null };
}

export async function issueStudentStock(schoolId: string, actor: AuthPayload, body: z.infer<typeof validation.studentIssueSchema>) {
  const { studentId, academicYearId, requestKey, lines } = body;
  return postDocument(schoolId, actor, { kind: "SALE", partyLedgerId: "student-stock", postingDate: todayInNepalBS(),
    narration: "Student stock issuance", requestKey, lines }, {}, false, { studentId, academicYearId });
}

export async function returnStudentStock(schoolId: string, actor: AuthPayload, originalId: string, body: z.infer<typeof validation.studentReturnSchema>) {
  const { studentId, academicYearId, requestKey, lines, reason, unpaidOnly } = body;
  return postDocument(schoolId, actor, { kind: "CREDIT_NOTE", originalId, postingDate: todayInNepalBS(),
    narration: "Student stock return · " + reason, requestKey, lines }, {}, false, { studentId, academicYearId }, undefined, unpaidOnly === true);
}

export async function settleDocument(schoolId: string, actor: AuthPayload, id: string, body: z.infer<typeof validation.settleDocumentSchema>) {
  const { ledgerId, amount, postingDate, requestKey, kind, partyLedgerId, narration } = body;
  assertPostingDate(postingDate);
  // Preserve the original hash for clients replaying pre-existing settlement requests.
  const signature = [id, ledgerId, amount, postingDate, kind, ...(partyLedgerId !== undefined || narration !== undefined ? [partyLedgerId ?? null, narration ?? null] : [])];
  const requestHash = createHash("sha256").update(JSON.stringify(signature)).digest("hex");
  const journal = await repository.inTransaction(async tx => {
    await lockBooks(tx, schoolId);
    const prior = await repository.findPostedSettlement(tx, schoolId, requestKey);
    if (prior) {
      if (prior.requestHash !== requestHash) throw new ConflictError("Voucher request already used.");
      const { requestHash: _hash, ...posted } = prior;
      return posted;
    }
    const row = await repository.findDocumentForSettlement(tx, schoolId, id);
    if (!row?.journal.fiscalRef) throw new BusinessRuleError("Use the party ledger for historical transactions.");
    if (row.partyLedger.inventoryRole === studentStockRole) throw new BusinessRuleError("Settle student stock through Fee Collection.");
    if (partyLedgerId !== undefined && row.partyLedger.id !== partyLedgerId)
      throw new BusinessRuleError("Choose a reference belonging to the selected party.");
    const balance = balanceFor(row);
    const outgoing = (row.kind === "PURCHASE") === balance.gt(0);
    if (amount.gt(balance.abs()) || outgoing !== (kind === "PAYMENT"))
      throw new ConflictError("Check the remaining amount and payment direction.");
    const dates = [row.journal, ...row.subsequentPayments, ...row.returns.map(r => r.journal)];
    if (dates.some(d => d.postingDate > postingDate)) throw new BusinessRuleError("Choose a date on or after the last linked transaction.");
    const account = await repository.findSettlementAccount(tx, schoolId, ledgerId);
    if (!account) throw new BusinessRuleError("Choose a cash or bank account.");
    if (outgoing) await assertLiquidFunds(tx, schoolId, account, postingDate, amount);
    const party = row.partyLedger.id;
    return createJournal(tx, {
      schoolId, kind, postingDate, requestKey, requestHash, createdById: actor.userId,
      settledDocumentId: row.id, narration: "Settlement of " + row.journal.fiscalRef
        + (partyLedgerId && row.externalRef ? " · " + row.externalRef : "")
        + (narration ? " · " + narration : ""),
      lines: [
        { ledgerId: outgoing ? party : account.id, debit: amount, credit: zero },
        { ledgerId: outgoing ? account.id : party, debit: zero, credit: amount },
      ],
    });
  });
  return { fiscalRef: journal.fiscalRef, journal };
}
