import {
  containerDrops,
  currencies,
  items,
  salvageEntries,
  type Db,
} from "@gw2-tools/db";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";

/**
 * Operator-supplied curated yield import.
 *
 * The operator provides a local JSON or CSV file of bag/salvage
 * yield observations they have the rights to use; this module
 * validates it against the local item/currency mirror and replaces
 * that source's rows. It never fetches anything from the network.
 *
 * Safety rules:
 * - The source label may not impersonate a managed source (`wiki`,
 *   `gw2treasures`); wiki sync deletes/reinserts its own rows and
 *   curated rows must survive it.
 * - Unknown item IDs/names or currency IDs abort the whole import
 *   before any write, listing every problem found.
 * - Duplicate observations for the same drop within one file abort
 *   the import instead of silently picking one.
 * - Replacement is scoped to the file's source label and to the
 *   datasets present in the file, in one transaction, so re-running
 *   the same import is idempotent.
 */

export const RESERVED_YIELD_SOURCES = ["wiki", "gw2treasures"] as const;

const sourceSchema = z
  .string()
  .trim()
  .regex(
    /^[a-z0-9][a-z0-9_-]{1,63}$/i,
    "source must be a short slug like curated-2026",
  )
  .refine(
    (value) =>
      !(RESERVED_YIELD_SOURCES as readonly string[]).includes(
        value.toLowerCase(),
      ),
    "source may not be a managed source (wiki, gw2treasures)",
  );

const observedAtSchema = z
  .string()
  .trim()
  .refine((value) => Number.isFinite(Date.parse(value)), "invalid date");

const yieldFields = {
  averageCount: z.number().finite().positive(),
  sampleSize: z.number().int().positive().nullable().optional(),
  observedAt: observedAtSchema.nullable().optional(),
  method: z.string().trim().min(1).max(200).nullable().optional(),
};

const containerDropSchema = z
  .object({
    containerItemId: z.number().int().positive().optional(),
    containerName: z.string().trim().min(1).optional(),
    dropItemId: z.number().int().positive().optional(),
    dropName: z.string().trim().min(1).optional(),
    currencyId: z.string().trim().min(1).optional(),
    ...yieldFields,
  })
  .refine(
    (row) =>
      (row.containerItemId !== undefined) !== (row.containerName !== undefined),
    "exactly one of containerItemId/containerName is required",
  )
  .refine(
    (row) =>
      [row.dropItemId, row.dropName, row.currencyId].filter(
        (value) => value !== undefined,
      ).length === 1,
    "exactly one of dropItemId/dropName/currencyId is required",
  );

const salvageEntrySchema = z
  .object({
    itemId: z.number().int().positive().optional(),
    itemName: z.string().trim().min(1).optional(),
    itemType: z.string().trim().min(1).max(100).nullable().optional(),
    rarity: z.string().trim().min(1).max(100).nullable().optional(),
    kitItemId: z.number().int().positive().optional(),
    kitName: z.string().trim().min(1).optional(),
    resultItemId: z.number().int().positive().optional(),
    resultName: z.string().trim().min(1).optional(),
    ...yieldFields,
  })
  .refine(
    (row) =>
      (row.itemId !== undefined) !== (row.itemName !== undefined) ||
      (row.itemId === undefined && row.itemName === undefined),
    "at most one of itemId/itemName",
  )
  .refine(
    (row) =>
      row.itemId !== undefined ||
      row.itemName !== undefined ||
      row.itemType != null ||
      row.rarity != null,
    "a salvage target is required (item, type, or rarity)",
  )
  .refine(
    (row) => !(row.kitItemId !== undefined && row.kitName !== undefined),
    "at most one of kitItemId/kitName",
  )
  .refine(
    (row) =>
      (row.resultItemId !== undefined) !== (row.resultName !== undefined),
    "exactly one of resultItemId/resultName is required",
  );

export const curatedYieldFileSchema = z.object({
  source: sourceSchema,
  observedAt: observedAtSchema.nullable().optional(),
  method: z.string().trim().min(1).max(200).nullable().optional(),
  containerDrops: z.array(containerDropSchema).optional(),
  salvageEntries: z.array(salvageEntrySchema).optional(),
});

export type CuratedYieldFile = z.infer<typeof curatedYieldFileSchema>;

export interface YieldImportResult {
  source: string;
  dryRun: boolean;
  containerDrops: number;
  salvageEntries: number;
  replacedContainerDrops: number;
  replacedSalvageEntries: number;
}

/** Parse a curated yield file from its text; format by extension. */
export function parseCuratedYieldFile(
  text: string,
  filename: string,
): CuratedYieldFile {
  const lower = filename.toLowerCase();
  let parsed: unknown;
  if (lower.endsWith(".json")) {
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error(
        `invalid JSON in ${filename}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } else if (lower.endsWith(".csv")) {
    parsed = parseCsvYieldFile(text);
  } else {
    throw new Error(
      `unsupported yield file ${filename}: use a .json or .csv file`,
    );
  }
  const result = curatedYieldFileSchema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues
      .slice(0, 20)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new Error(`invalid yield file ${filename}: ${issues}`);
  }
  if (
    result.data.containerDrops === undefined &&
    result.data.salvageEntries === undefined
  ) {
    throw new Error(
      `invalid yield file ${filename}: no containerDrops or salvageEntries`,
    );
  }
  return result.data;
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      if (row.some((value) => value.trim() !== "")) rows.push(row);
      row = [];
    } else {
      field += char;
    }
  }
  row.push(field);
  if (row.some((value) => value.trim() !== "")) rows.push(row);
  return rows;
}

function csvNumber(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  return Number(value);
}

function csvText(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * CSV shape: one header row, then one observation per row with
 * kind=container|salvage. Every row carries the same source; the
 * file-level observed_at/method come from the first row that sets
 * them. Column names are snake_case versions of the JSON fields.
 */
function parseCsvYieldFile(text: string): unknown {
  const rows = parseCsvRows(text);
  if (rows.length < 2) {
    throw new Error("invalid CSV yield file: header plus at least one row");
  }
  const header = rows[0]!.map((name) => name.trim().toLowerCase());
  const records = rows.slice(1).map((row) => {
    const record: Record<string, string> = {};
    header.forEach((name, index) => {
      record[name] = row[index] ?? "";
    });
    return record;
  });
  const sources = new Set(records.map((record) => record.source?.trim()));
  if (sources.size !== 1 || sources.has(undefined) || sources.has("")) {
    throw new Error("invalid CSV yield file: every row needs the same source");
  }
  const containerDrops: unknown[] = [];
  const salvageEntries: unknown[] = [];
  for (const record of records) {
    const common = {
      averageCount: csvNumber(record.average_count),
      sampleSize: csvNumber(record.sample_size) ?? null,
      observedAt: csvText(record.observed_at) ?? null,
      method: csvText(record.method) ?? null,
    };
    if (record.kind === "container") {
      containerDrops.push({
        containerItemId: csvNumber(record.container_item_id),
        containerName: csvText(record.container_name),
        dropItemId: csvNumber(record.drop_item_id),
        dropName: csvText(record.drop_name),
        currencyId: csvText(record.currency_id),
        ...common,
      });
    } else if (record.kind === "salvage") {
      salvageEntries.push({
        itemId: csvNumber(record.item_id),
        itemName: csvText(record.item_name),
        itemType: csvText(record.item_type) ?? null,
        rarity: csvText(record.rarity) ?? null,
        kitItemId: csvNumber(record.kit_item_id),
        kitName: csvText(record.kit_name),
        resultItemId: csvNumber(record.result_item_id),
        resultName: csvText(record.result_name),
        ...common,
      });
    } else {
      throw new Error(
        `invalid CSV yield file: kind must be container or salvage, got ${record.kind ?? ""}`,
      );
    }
  }
  return {
    source: [...sources][0],
    ...(containerDrops.length > 0 ? { containerDrops } : {}),
    ...(salvageEntries.length > 0 ? { salvageEntries } : {}),
  };
}

export async function importCuratedYields(
  db: Db,
  file: CuratedYieldFile,
  options: { dryRun?: boolean; now?: Date } = {},
): Promise<YieldImportResult> {
  const now = options.now ?? new Date();
  const [itemRows, currencyRows] = await Promise.all([
    db
      .select({ id: items.id, name: items.name })
      .from(items)
      .orderBy(asc(items.id)),
    db.select({ id: currencies.id }).from(currencies),
  ]);
  const itemIds = new Set(itemRows.map((row) => row.id));
  const itemIdByName = new Map<string, number>();
  for (const row of itemRows) {
    if (!itemIdByName.has(row.name)) itemIdByName.set(row.name, row.id);
  }
  const currencyIds = new Set(currencyRows.map((row) => row.id));

  const problems: string[] = [];
  const resolveItem = (
    id: number | undefined,
    name: string | undefined,
    label: string,
  ): number | null => {
    if (id !== undefined) {
      if (!itemIds.has(id)) problems.push(`${label}: unknown item id ${id}`);
      return id;
    }
    if (name !== undefined) {
      const resolved = itemIdByName.get(name);
      if (resolved === undefined) {
        problems.push(`${label}: unknown item name ${JSON.stringify(name)}`);
        return null;
      }
      return resolved;
    }
    return null;
  };
  const observedAt = (row: { observedAt?: string | null | undefined }) => {
    const value = row.observedAt ?? file.observedAt ?? null;
    return value ? new Date(value) : null;
  };
  const method = (row: { method?: string | null | undefined }) =>
    row.method ?? file.method ?? "curated import";

  const containerRows = (file.containerDrops ?? []).map((row, index) => {
    const label = `containerDrops[${index}]`;
    if (row.currencyId !== undefined && !currencyIds.has(row.currencyId)) {
      problems.push(`${label}: unknown currency id ${row.currencyId}`);
    }
    return {
      containerItemId: resolveItem(
        row.containerItemId,
        row.containerName,
        label,
      )!,
      dropItemId:
        row.currencyId !== undefined
          ? null
          : resolveItem(row.dropItemId, row.dropName, label),
      currencyId: row.currencyId ?? null,
      averageCount: row.averageCount,
      sampleSize: row.sampleSize ?? null,
      source: file.source,
      observedAt: observedAt(row),
      method: method(row),
      updatedAt: now,
    };
  });
  const salvageRows = (file.salvageEntries ?? []).map((row, index) => {
    const label = `salvageEntries[${index}]`;
    return {
      itemId: resolveItem(row.itemId, row.itemName, label),
      itemType: row.itemType ?? null,
      rarity: row.rarity ?? null,
      kitItemId: resolveItem(row.kitItemId, row.kitName, label),
      resultItemId: resolveItem(row.resultItemId, row.resultName, label)!,
      averageCount: row.averageCount,
      sampleSize: row.sampleSize ?? null,
      source: file.source,
      observedAt: observedAt(row),
      method: method(row),
      updatedAt: now,
    };
  });

  const duplicateCheck = (keys: string[], dataset: string) => {
    const seen = new Set<string>();
    for (const key of keys) {
      if (seen.has(key)) {
        problems.push(`${dataset}: duplicate observation for ${key}`);
      }
      seen.add(key);
    }
  };
  duplicateCheck(
    containerRows.map((row) =>
      JSON.stringify([row.containerItemId, row.dropItemId, row.currencyId]),
    ),
    "containerDrops",
  );
  duplicateCheck(
    salvageRows.map((row) =>
      JSON.stringify([
        row.itemId,
        row.itemType,
        row.rarity,
        row.kitItemId,
        row.resultItemId,
      ]),
    ),
    "salvageEntries",
  );

  if (problems.length > 0) {
    throw new Error(
      `yield import aborted, nothing written: ${problems.slice(0, 20).join("; ")}`,
    );
  }

  const [existingContainer, existingSalvage] = await Promise.all([
    db
      .select({ id: containerDrops.id })
      .from(containerDrops)
      .where(eq(containerDrops.source, file.source)),
    db
      .select({ id: salvageEntries.id })
      .from(salvageEntries)
      .where(eq(salvageEntries.source, file.source)),
  ]);

  if (!options.dryRun) {
    await db.transaction(async (tx) => {
      if (file.containerDrops !== undefined) {
        await tx
          .delete(containerDrops)
          .where(eq(containerDrops.source, file.source));
        if (containerRows.length > 0) {
          await tx.insert(containerDrops).values(containerRows);
        }
      }
      if (file.salvageEntries !== undefined) {
        await tx
          .delete(salvageEntries)
          .where(eq(salvageEntries.source, file.source));
        if (salvageRows.length > 0) {
          await tx.insert(salvageEntries).values(salvageRows);
        }
      }
    });
  }

  return {
    source: file.source,
    dryRun: options.dryRun ?? false,
    containerDrops: containerRows.length,
    salvageEntries: salvageRows.length,
    replacedContainerDrops:
      file.containerDrops === undefined ? 0 : existingContainer.length,
    replacedSalvageEntries:
      file.salvageEntries === undefined ? 0 : existingSalvage.length,
  };
}
