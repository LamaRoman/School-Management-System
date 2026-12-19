import { createHash } from "node:crypto";
import { InventoryLedgerRole, LedgerGroup, Prisma } from "@prisma/client";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { ConflictError } from "../../errors/ConflictError";
import { NotFoundError } from "../../errors/NotFoundError";
import { createJournal, lockBooks } from "../accounting/accounting.service";
import { todayInNepalBS } from "../fees/payments/feeReceiptDate.service";
import type { AuthPayload } from "../auth/auth";
import type { z } from "zod";
import * as validation from "./inventory.validation";
import * as repository from "./inventory.repository";

export const invoiceParty = {
  PURCHASE: { group: LedgerGroup.SUNDRY_CREDITORS, legacyGroup: LedgerGroup.CURRENT_LIABILITIES, prefix: "SUP" },
  SALE: { group: LedgerGroup.SUNDRY_DEBTORS, legacyGroup: LedgerGroup.CURRENT_ASSETS, prefix: "CUS" },
} as const;

export const zero = new Prisma.Decimal(0);

export const maxValue = new Prisma.Decimal("99999999999999.99");

export const rounded = (amount: Prisma.Decimal) => amount.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

function catalogItem({ lines, ...item }: repository.CatalogItem) {
  return { ...item, group: item.category?.group ?? item.group, canSetOpening: !lines.length && !item.openingDate && item.quantity.isZero() && item.stockValue.isZero() };
}

async function resolveItemClassification(tx: Prisma.TransactionClient, schoolId: string, input: z.infer<typeof validation.itemClassification>) {
  if (input.categoryId) {
    const category = await repository.findCategory(tx, schoolId, input.categoryId);
    if (!category) throw new BusinessRuleError("Choose a stock category from this school.");
    if (input.groupId && input.groupId !== category.groupId) throw new BusinessRuleError("Choose a category from the selected stock group.");
    return { categoryId: category.id, groupId: null };
  }
  if (input.groupId) {
    const group = await repository.findGroup(tx, schoolId, input.groupId);
    if (!group) throw new BusinessRuleError("Choose a stock group from this school.");
    return { categoryId: null, groupId: group.id };
  }
  return { categoryId: null, groupId: null };
}

const systemLedgers = [
  { role: InventoryLedgerRole.STOCK, code: "INV-STOCK", name: "Stock-in-Hand", group: LedgerGroup.CURRENT_ASSETS },
  { role: InventoryLedgerRole.SALES, code: "INV-SALES", name: "Stock Sales", group: LedgerGroup.DIRECT_INCOME },
  { role: InventoryLedgerRole.COST_OF_SALES, code: "INV-COGS", name: "Cost of Goods Sold", group: LedgerGroup.DIRECT_EXPENSES },
  { role: InventoryLedgerRole.PURCHASE_RETURN_VARIANCE, code: "INV-VARIANCE", name: "Purchase Return Variance", group: LedgerGroup.DIRECT_EXPENSES },
];

const vatLedgers = {
  INPUT_VAT: { role: InventoryLedgerRole.INPUT_VAT, code: "VAT-INPUT", name: "Input VAT", group: LedgerGroup.DUTIES_AND_TAXES },
  OUTPUT_VAT: { role: InventoryLedgerRole.OUTPUT_VAT, code: "VAT-OUTPUT", name: "Output VAT", group: LedgerGroup.DUTIES_AND_TAXES },
};

export async function ensureSystemLedgers(tx: Prisma.TransactionClient, schoolId: string, vatRole?: keyof typeof vatLedgers) {
  const existing = await repository.listLedgerRoles(tx, schoolId);
  const byRole = new Map(existing.map(ledger => [ledger.inventoryRole, ledger.id]));
  const occupied = new Set(existing.map(ledger => ledger.code));
  const required = vatRole ? [...systemLedgers, vatLedgers[vatRole]] : systemLedgers;
  for (const { role, code, name, group } of required) {
    if (byRole.has(role)) continue;
    let available = code;
    for (let suffix = 2; occupied.has(available); suffix++) available = `${code}-${suffix}`;
    const ledger = await repository.createSystemLedger(tx, { schoolId, code: available, name, group, inventoryRole: role });
    byRole.set(role, ledger.id);
    occupied.add(available);
  }
  return byRole;
}

async function recordOpeningStock(
  tx: Prisma.TransactionClient, schoolId: string, item: repository.CatalogItem, unit: string,
  { quantity, unitCost }: z.infer<typeof validation.openingStockInput>, createdById: string,
) {
  if (!catalogItem(item).canSetOpening) throw new ConflictError("Opening stock can only be recorded before the item’s first stock movement.");
  const stockValue = rounded(quantity.mul(unitCost));
  if (stockValue.greaterThan(maxValue) || (unitCost.greaterThan(0) && stockValue.isZero())) {
    throw new BusinessRuleError("Enter a quantity and unit cost with a supported total stock value.");
  }
  const postingDate = todayInNepalBS();
  let voucherNumber: number | undefined;
  if (stockValue.greaterThan(0)) {
    const ledgers = await ensureSystemLedgers(tx, schoolId);
    const equityName = "Opening Balance Equity";
    let equity = await repository.findOpeningEquity(tx, schoolId, equityName);
    if (!equity) {
      const occupied = new Set((await repository.listEquityCodes(tx, schoolId)).map(ledger => ledger.code));
      let code = "3000";
      for (let suffix = 2; occupied.has(code); suffix++) code = `3000-${suffix}`;
      equity = await repository.createOpeningEquity(tx, { schoolId, code, name: equityName, group: LedgerGroup.CAPITAL_ACCOUNT });
    }
    const journal = await createJournal(tx, {
      schoolId, kind: "JOURNAL", postingDate, createdById,
      requestKey: `stock-opening:${item.id}`, requestHash: createHash("sha256").update(item.id).digest("hex"),
      narration: `Opening stock · ${item.code} · ${item.name}`,
      lines: [
        { ledgerId: ledgers.get(InventoryLedgerRole.STOCK)!, debit: stockValue, credit: zero },
        { ledgerId: equity.id, debit: zero, credit: stockValue },
      ],
    });
    voucherNumber = journal.number;
  }
  await repository.recordOpeningAudit(tx, {
      userId: createdById, action: "STOCK_OPENING_RECORDED", entity: "StockItem", entityId: item.id,
      detail: { postingDate, unit, quantity: quantity.toString(), unitCost: unitCost.toFixed(2), stockValue: stockValue.toFixed(2), voucherNumber },
    });
  return repository.saveOpeningStock(tx, item.id, { quantity, stockValue, unit, openingDate: postingDate });
}

export async function catalog(schoolId: string) {
  const [groups, items] = await Promise.all([
    repository.listGroups(schoolId),
    repository.listItems(schoolId),
  ]);
  return { groups, items: items.map(catalogItem) };
}

export async function createGroup(schoolId: string, { name }: z.infer<typeof validation.createGroupSchema>) {
  const group = await repository.createGroup({ schoolId, name });
  return { id: group.id, name: group.name };
}

export async function createCategory(schoolId: string, body: z.infer<typeof validation.createCategorySchema>) {
  const { groupId, name: categoryName } = body;

  const group = await repository.findCategoryGroup(schoolId, groupId);
  if (!group) throw new BusinessRuleError("Choose a stock group from this school.");
  const category = await repository.createCategory({ schoolId, groupId, name: categoryName });
  return { id: category.id, name: category.name, groupId };
}

export async function createItem(schoolId: string, body: z.infer<typeof validation.createItemSchema>) {
  const { name: itemName, code, unit, ...classification } = body;

  const item = await repository.inTransaction(async tx => {
    await lockBooks(tx, schoolId);
    const grouping = await resolveItemClassification(tx, schoolId, classification);
    return repository.createItem(tx, { schoolId, ...grouping, name: itemName, code, unit });
  });
  return catalogItem(item);
}

export async function updateItem(schoolId: string, ipAddress: string | undefined, actor: AuthPayload, id: string, input: z.infer<typeof validation.updateItemSchema>) {
  const item = await repository.inTransaction(async tx => {
    await lockBooks(tx, schoolId);
    const key = { schoolId_id: { schoolId, id } };
    const existing = await repository.findItemForEdit(tx, key);
    if (!existing) throw new NotFoundError("Stock item not found");
    const grouping = input.groupId !== undefined || input.categoryId !== undefined
      ? await resolveItemClassification(tx, schoolId, input)
      : {};
    if (input.name !== undefined && input.name !== existing.name) {
      await repository.preserveItemName(tx, schoolId, existing.id, existing.name);
      await repository.recordRenameAudit(tx, {
          userId: actor.userId, action: "STOCK_ITEM_RENAMED", entity: "StockItem", entityId: existing.id,
          detail: { before: existing.name, after: input.name }, ipAddress: ipAddress ?? null,
        });
    }
    return repository.updateItem(tx, key, { ...grouping, name: input.name });
  });
  return catalogItem(item);
}

export async function recordOpening(schoolId: string, actor: AuthPayload, id: string, body: z.infer<typeof validation.recordOpeningSchema>) {
  const { unit, ...opening } = body;

  const item = await repository.inTransaction(async tx => {
    await lockBooks(tx, schoolId);
    const existing = await repository.findOpeningItem(tx, schoolId, id);
    if (!existing) throw new NotFoundError("Stock item not found");
    return recordOpeningStock(tx, schoolId, existing, unit, opening, actor.userId);
  });
  return catalogItem(item);
}

export async function createParty(schoolId: string, body: z.infer<typeof validation.createPartySchema>) {
  const { kind, name: partyName } = body;

  const { group, legacyGroup, prefix } = invoiceParty[kind];
  const party = await repository.inTransaction(async tx => {
    await lockBooks(tx, schoolId);
    const existing = await repository.findPartyByName(tx, {
        schoolId, group: { in: [group, legacyGroup] }, feeRole: null, inventoryRole: null,
        name: { equals: partyName, mode: "insensitive" },
      });
    if (existing) throw new ConflictError("A ledger with this name already exists. Select it on the entry.");
    const codes = await repository.listPartyCodes(tx, schoolId, prefix);
    const used = new Set(codes.map(ledger => ledger.code));
    let next = 1;
    let code = `${prefix}-001`;
    while (used.has(code)) code = `${prefix}-${String(++next).padStart(3, "0")}`;
    return repository.createParty(tx, { schoolId, code, name: partyName, group });
  });
  return party;
}
