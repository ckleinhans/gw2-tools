import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  EmptyState,
  ToolEmptyState,
  emptyReason,
} from "@/components/empty-state";
import { FreshnessLine } from "@/components/freshness";
import { CurrencyLabel, ItemLink } from "@/components/item-link";
import { Money, ProfitMoney } from "@/components/money";
import { StatTile, StatTileGrid } from "@/components/stat-tile";
import { RankingsTable } from "@/components/rankings-table";
import { SearchResults } from "@/components/search-results";
import { Sparkline } from "@/components/sparkline";
import {
  CheckboxField,
  FilterForm,
  GoldField,
  NumberField,
  SelectField,
  TextField,
  selectClassName,
} from "@/components/filter-form";
import { PageHeader, SectionHeading, ToolHeader } from "@/components/tool-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  DataTable,
  SortableTableHead,
  Table,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TablePagination,
  TableRow,
  pageHref,
} from "@/components/ui/table";
import {
  formatAge,
  formatFractionPercent,
  formatMoney,
  formatPercent,
  itemHref,
  parseItemSegment,
} from "@/lib/format";
import { UNAVAILABLE_FRESHNESS } from "@/lib/types";

describe("money formatting (gold/silver/copper)", () => {
  it("formats plain text with padding rules", () => {
    expect(formatMoney(0)).toBe("0c");
    expect(formatMoney(7)).toBe("7c");
    expect(formatMoney(500)).toBe("5s 00c");
    expect(formatMoney(10_203)).toBe("1g 02s 03c");
    expect(formatMoney(1_234_567)).toBe("123g 45s 67c");
    expect(formatMoney(-250)).toBe("-2s 50c");
    expect(formatMoney(null)).toBe("—");
  });

  it("renders split coin units with plain-text aria label", () => {
    const html = renderToString(<Money copper={10_203} />);
    expect(html).toContain('aria-label="1g 02s 03c"');
    expect(html).toContain("text-coin-gold");
    expect(html).toContain("text-coin-silver");
    expect(html).toContain("text-coin-copper");
  });

  it("renders dash for missing amounts; ProfitMoney colors by sign", () => {
    expect(renderToString(<Money copper={null} />)).toContain("—");
    expect(renderToString(<Money copper={100} />)).not.toContain("text-profit");
    expect(renderToString(<ProfitMoney copper={100} />)).toContain(
      "text-profit",
    );
    expect(renderToString(<ProfitMoney copper={-100} />)).toContain(
      "text-loss",
    );
    const zero = renderToString(<ProfitMoney copper={0} />);
    expect(zero).not.toContain("text-profit");
    expect(zero).not.toContain("text-loss");
    expect(renderToString(<ProfitMoney copper={null} />)).toContain("—");
  });
});

describe("format helpers", () => {
  it("formats fraction and percent metrics", () => {
    expect(formatFractionPercent(0.4)).toBe("+40.0%");
    expect(formatFractionPercent(-0.125)).toBe("-12.5%");
    expect(formatPercent(12.5)).toBe("+12.5%");
    expect(formatPercent(null)).toBe("—");
  });

  it("formats data age", () => {
    const now = new Date("2026-12-20T12:00:00Z");
    expect(formatAge("2026-12-20T11:59:30Z", now)).toBe("just now");
    expect(formatAge("2026-12-20T11:48:00Z", now)).toBe("12m ago");
    expect(formatAge("2026-12-20T09:00:00Z", now)).toBe("3h ago");
    expect(formatAge("2026-12-15T12:00:00Z", now)).toBe("5d ago");
    expect(formatAge(null, now)).toBe("unknown");
  });

  it("builds and parses clean item URLs", () => {
    expect(itemHref(19683, "Iron Ingot")).toBe("/items/19683-iron-ingot");
    expect(itemHref(19683)).toBe("/items/19683");
    expect(parseItemSegment("19683-iron-ingot")).toBe(19683);
    expect(parseItemSegment("19683")).toBe(19683);
    expect(parseItemSegment("iron-ingot")).toBeNull();
    expect(parseItemSegment("-5")).toBeNull();
    expect(parseItemSegment("0")).toBeNull();
  });
});

describe("XSS regression (audit S3 tombstone)", () => {
  it("escapes HTML in item names", () => {
    const html = renderToString(
      <ItemLink id={999001} name="<script>alert(1)</script> Relic" />,
    );
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("drops non-ArenaNet icon URLs", () => {
    const html = renderToString(
      <ItemLink id={1} name="Evil" icon="https://evil.example.com/x.png" />,
    );
    expect(html).not.toContain("evil.example.com");
  });
});

describe("currency label", () => {
  it("renders the currency icon next to its name, without a link", () => {
    const html = renderToString(
      <CurrencyLabel
        name="Karma"
        icon="https://render.guildwars2.com/file/karma.png"
      />,
    );
    expect(html).toContain("Karma");
    expect(html).toContain("render.guildwars2.com");
    expect(html).not.toContain("<a ");
  });

  it("drops non-ArenaNet currency icon URLs", () => {
    const html = renderToString(
      <CurrencyLabel name="Karma" icon="https://evil.example.com/x.png" />,
    );
    expect(html).not.toContain("evil.example.com");
  });
});

describe("table overlap regression (long item names)", () => {
  const longName = "Berserker's Seer Mantle of Infiltration";

  it("bounds ItemLink to its cell and truncates with a title tooltip", () => {
    const html = renderToString(<ItemLink id={1} name={longName} />);
    expect(html).toContain(
      'title="Berserker&#x27;s Seer Mantle of Infiltration"',
    );
    expect(html).toContain("max-w-full");
    expect(html).toContain("min-w-0 truncate");
    expect(html).not.toContain("inline-flex");
  });

  it("renders rankings with fixed layout and no-wrap numeric cells", () => {
    const html = renderToString(
      <RankingsTable
        metricKind="copper"
        metricLabel="Profit"
        rows={[
          {
            rank: 1,
            itemId: 1,
            name: longName,
            icon: null,
            rarity: "Exotic",
            metric: 220_204,
            buyPrice: 100,
            sellPrice: 550_000,
            supply: 12,
            demand: 3,
          },
        ]}
      />,
    );
    expect(html).toContain("table-fixed");
    expect(html).toContain("min-w-[44rem]");
    expect(html).toContain("Supply");
    expect(html).toContain("thin");
    expect(html).toContain("<colgroup>");
    expect(html).toContain("whitespace-nowrap text-right tabular-nums");
    expect(html).toContain(
      'title="Berserker&#x27;s Seer Mantle of Infiltration"',
    );
  });
});

describe("item search price cells", () => {
  it("labels missing prices instead of leaving blank-looking cells", () => {
    const base = {
      type: "CraftingMaterial",
      rarity: "Fine",
      level: 0,
      icon: null,
      buyQuantity: null,
      sellQuantity: null,
    };
    const html = renderToString(
      <SearchResults
        results={[
          {
            ...base,
            id: 1,
            name: "Account Bound Thing",
            tradable: false,
            buyPrice: null,
            sellPrice: null,
          },
          {
            ...base,
            id: 2,
            name: "Quiet Material",
            tradable: true,
            buyPrice: null,
            sellPrice: 120,
          },
        ]}
      />,
    );
    expect(html).toContain("Not tradable");
    expect(html).toContain("No demand");
    // Fixed grid tracks shared by header and rows; auto tracks sized
    // per row and the price columns wandered out of alignment.
    expect(html).toContain("grid-cols-[minmax(0,1fr)_5.5rem_5.5rem]");
    // Same font size as shared tables; rows used to inherit 16px.
    expect(html).toContain("border-y bg-card");
    expect(html).toContain("-mx-3"); // edge to edge on mobile
    expect(html).not.toContain("grid-cols-[1fr_auto_auto]");
  });
});

describe("name column + intro width (screenshot regressions)", () => {
  it("gives name and list cells a real minimum width, never max-w-0", () => {
    // max-w-0 on an auto-layout table cell lets the column shrink to
    // the icon plus one character; the minimum is the actual fix.
    const html = renderToString(
      <table>
        <tbody>
          <tr>
            <TableCell sticky column="name">
              Iron Ingot
            </TableCell>
            <TableCell column="list">Drops</TableCell>
          </tr>
        </tbody>
      </table>,
    );
    expect(html).toContain("table-name-cell min-w-40 sm:min-w-56");
    expect(html).toContain("table-list-cell min-w-36 sm:min-w-48");
    expect(html).toContain("pinned-first sticky");
    // No unconditional cap: globals.css caps these only when their
    // table scrolls sideways (data-table-fits="false"), so fitting
    // tables keep the first column uncapped.
    expect(html).not.toContain("50vw");
  });

  it("renders the tool intro at full content width", () => {
    const html = renderToString(
      <ToolHeader
        title="Recipes"
        description="Intro copy."
        freshness={UNAVAILABLE_FRESHNESS}
      />,
    );
    expect(html).toContain("w-full text-muted-foreground");
    expect(html).not.toContain("max-w-3xl");
  });
});

describe("tool empty states", () => {
  it("distinguishes no-data from no-match and unavailable", () => {
    expect(
      emptyReason({ freshnessStatus: "unavailable", datasetEmpty: true }),
    ).toBe("unavailable");
    // Catalog loaded (freshness ok) but this tool's dataset has not:
    // the old pages blamed the filters for this.
    expect(emptyReason({ freshnessStatus: "ok", datasetEmpty: true })).toBe(
      "no-data",
    );
    expect(emptyReason({ freshnessStatus: "empty" })).toBe("no-data");
    expect(emptyReason({ freshnessStatus: "ok", datasetEmpty: false })).toBe(
      "no-match",
    );
  });

  it("renders the no-data copy with what fills the table", () => {
    const html = renderToString(
      <ToolEmptyState
        freshnessStatus="ok"
        datasetEmpty
        noDataTitle="No forge recipes yet"
        noDataMessage="Rows appear once forge recipes are imported."
        noMatchTitle="No forge recipes match"
        noMatchMessage="Clear the filter."
      />,
    );
    expect(html).toContain("No forge recipes yet");
    expect(html).toContain("Rows appear once forge recipes are imported.");
    expect(html).not.toContain("Clear the filter.");
  });
});

describe("freshness + sparkline", () => {
  it("shows provisional reasons in plain language", () => {
    const html = renderToString(
      <FreshnessLine
        freshness={{
          status: "ok",
          computedAt: new Date().toISOString(),
          priceAsOf: new Date().toISOString(),
          oldestPriceAt: null,
          provisional: true,
          provisionalReasons: ["prices-stale"],
          itemCount: 10,
        }}
      />,
    );
    expect(html).toContain("Prices as of");
    expect(html).toContain("Provisional");
    expect(html).toContain("prices are stale");
  });

  it("shows empty and unavailable states", () => {
    const base = {
      computedAt: null,
      priceAsOf: null,
      oldestPriceAt: null,
      provisional: true,
      provisionalReasons: [],
      itemCount: 0,
    };
    expect(
      renderToString(
        <FreshnessLine freshness={{ ...base, status: "empty" }} />,
      ),
    ).toContain("No data yet");
    expect(
      renderToString(
        <FreshnessLine freshness={{ ...base, status: "unavailable" }} />,
      ),
    ).toContain("Data unavailable");
  });

  it("renders sparkline polyline or dash", () => {
    const html = renderToString(<Sparkline values={[1, 3, 2, 5]} />);
    expect(html).toContain("<polyline");
    expect(renderToString(<Sparkline values={[null, 5]} />)).toContain("—");
  });
});

describe("mobile-friendly layout", () => {
  it("gives buttons and inputs 40px+ tap targets on small screens", () => {
    expect(renderToString(<Button>Apply</Button>)).toContain("h-11");
    expect(renderToString(<Button>Apply</Button>)).toContain("sm:h-9");
    expect(renderToString(<Button size="sm">Next</Button>)).toContain("h-10");
    expect(renderToString(<Button size="icon" aria-label="Theme" />)).toContain(
      "h-11 w-11",
    );
    const input = renderToString(<Input aria-label="Search" />);
    expect(input).toContain("h-11");
    // 16px text on phones stops iOS Safari zooming in on focus.
    expect(input).toContain("text-base");
    expect(input).toContain("sm:text-sm");
    expect(selectClassName).toContain("h-11");
    expect(selectClassName).toContain("max-w-full");
  });

  it("card tables scroll sideways with no sticky header", () => {
    const html = renderToString(
      <Table className="min-w-[48rem]">
        <TableHeader>
          <TableRow>
            <TableHead>Item</TableHead>
          </TableRow>
        </TableHeader>
        <tbody>
          <TableRow>
            <TableCell>Iron Ingot</TableCell>
          </TableRow>
        </tbody>
      </Table>,
    );
    expect(html).toContain("overflow-auto");
    expect(html).not.toContain("max-h-[calc(100svh");
    expect(html).toContain("sm:max-h-[70svh]");
    expect(html).toContain("scrollbar-thin");
    expect(html).toContain("max-w-full");
    expect(html).toContain("min-w-[48rem]");
    expect(html).toContain('data-table-variant="card"');
    // No sticky header in cards (that needed a cloned bar, which
    // lagged sideways scroll); pinned columns still stick sideways.
    expect(html).not.toContain("sticky top-");
    // The wrapper reports fit so globals.css can cap pinned columns
    // only on sideways-scrolling tables. Separate borders keep
    // Safari sticky cells repainting cleanly.
    expect(html).toContain('data-table-fits="false"');
    expect(html).toContain("border-separate");
    // Scroll wrapper and card must shrink below the table's
    // min-content width, or the card runs off a phone viewport and
    // the table scrolls outside it instead of inside it.
    expect(html).toContain("min-w-0");
    const card = renderToString(
      <Card>
        <CardContent>Table</CardContent>
      </Card>,
    );
    expect(card.match(/min-w-0 max-w-full/g)).toHaveLength(2);
  });

  it("keeps the rankings item column pinned while prices scroll", () => {
    const html = renderToString(
      <RankingsTable
        metricKind="copper"
        metricLabel="Profit"
        rows={[
          {
            rank: 1,
            itemId: 1,
            name: "Iron Ingot",
            icon: null,
            rarity: "Basic",
            metric: 100,
            buyPrice: 10,
            sellPrice: 20,
            supply: 500,
            demand: 250,
          },
        ]}
      />,
    );
    expect(html).toContain("pinned-first sticky");
    expect(html).toContain("pinned-second sticky");
    expect(html).toContain("left:2.5rem");
    // Header separator is a border on every th, sticky ones included:
    // an inset shadow was overridden by the pinned column's edge shadow.
    const heads = html.match(/<th[\s>][^>]*class="([^"]*)"/g) ?? [];
    expect(heads.length).toBeGreaterThan(0);
    for (const head of heads) expect(head).toContain("border-b");
    // Card surface on the table itself, so pinned bg-card cells match
    // the row instead of showing a lighter seam.
    expect(html).toContain("border-spacing-0 bg-card");
    // Sort headers are tappable, not just the label text.
    expect(html).toContain("min-h-10");
  });

  it("links to the full tool page instead of expanding in place", () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({
      rank: i + 1,
      itemId: i + 1,
      name: `Item ${i + 1}`,
      icon: null,
      rarity: "Basic",
      metric: 100 - i,
      buyPrice: 10,
      sellPrice: 20,
      supply: 500,
      demand: 250,
    }));
    const html = renderToString(
      <RankingsTable
        metricKind="copper"
        metricLabel="Profit"
        rows={rows}
        href="/recipes"
        hrefLabel="See all crafting profits"
      />,
    );
    expect(html).toContain('href="/recipes"');
    expect(html).toContain("See all crafting profits");
    expect(html).not.toContain("Show all");
    expect(html).toContain("Item 10");
    expect(html).not.toContain("Item 11");
  });

  it("stacks the filter Apply button full-width on phones", () => {
    const html = renderToString(
      <FilterForm action="/spread" label="Spread filters">
        <CheckboxField name="tradable" label="Tradable only" />
      </FilterForm>,
    );
    expect(html).toContain("w-full sm:w-auto");
    expect(html).toContain("min-h-11");
    const pages = renderToString(
      <TablePagination
        config={{
          mode: "server",
          basePath: "/spread",
          params: {},
          page: 2,
          total: 120,
          pageSize: 50,
          noun: "result",
        }}
      />,
    );
    expect(pages).toContain("h-10");
  });
});

describe("standard table components", () => {
  it("TableCard keeps the width constraints and merges extra classes", () => {
    const html = renderToString(
      <TableCard className="mt-2 bg-card">rows</TableCard>,
    );
    expect(html).toContain(
      "min-w-0 max-w-full overflow-clip rounded-xl border",
    );
    expect(html).toContain("mt-2");
    expect(html).toContain("bg-card");
  });

  it("DataTable pagination is opt-in and server links preserve params", () => {
    const table = (
      <TableHeader>
        <TableRow>
          <TableHead>Item</TableHead>
        </TableRow>
      </TableHeader>
    );
    const paged = renderToString(
      <DataTable
        pagination={{
          mode: "server",
          basePath: "/spread",
          params: { q: "ecto", sort: undefined },
          page: 2,
          total: 120,
          pageSize: 50,
          noun: "result",
        }}
      >
        {table}
      </DataTable>,
    );
    expect(paged).toContain("overflow-clip rounded-xl border");
    expect(paged.replaceAll("<!-- -->", "")).toContain(
      "120 results · page 2 of 3",
    );
    expect(paged).toContain('href="/spread?q=ecto"');
    expect(paged).toContain('href="/spread?q=ecto&amp;page=3"');

    const unpaged = renderToString(
      <DataTable pagination={false}>{table}</DataTable>,
    );
    expect(unpaged).not.toContain("of<!-- -->");
    // Single-table pages: no card, whole table in page scroll.
    // overflow-y-clip keeps the sideways scroller from becoming a
    // vertical scroll container, so the real header row sticks
    // under the site header in page scroll (globals.css keys on
    // the variant). No height cap, no nested vertical scroll.
    const page = renderToString(
      <DataTable card={false} pagination={false}>
        {table}
      </DataTable>,
    );
    expect(page).not.toContain("overflow-clip rounded-xl border");
    expect(page).toContain('data-table-variant="page"');
    expect(page).toContain("overflow-y-clip");
    expect(page).not.toContain("overflow-y-auto");
    expect(page).not.toContain("max-h-");
    // Edge to edge on mobile.
    expect(page).toContain("-mx-3");
    expect(page).toContain("w-[calc(100%+1.5rem)]");
    // Pagination in normal flow below the table, not a sticky bar.
    const pagePaged = renderToString(
      <DataTable
        card={false}
        pagination={{ page: 1, total: 120, pageSize: 50, noun: "item" }}
      >
        {table}
      </DataTable>,
    );
    expect(pagePaged).not.toContain("sticky bottom-0");
    expect(pagePaged.replaceAll("<!-- -->", "")).toContain(
      "120 items · page 1 of 3",
    );
    const disabled = renderToString(
      <TablePagination
        config={{
          enabled: false,
          page: 1,
          total: 500,
          pageSize: 50,
          noun: "result",
        }}
      />,
    );
    expect(disabled).toBe("");
  });

  it("client pagination renders buttons and hrefForPage overrides links", () => {
    const client = renderToString(
      <TablePagination
        config={{
          mode: "client",
          page: 1,
          total: 30,
          pageSize: 10,
          noun: "row",
          onPageChange: () => {},
        }}
      />,
    );
    expect(client).toContain("Next →");
    expect(client).not.toContain("href=");
    const custom = renderToString(
      <TablePagination
        config={{
          page: 1,
          total: 30,
          pageSize: 10,
          noun: "row",
          hrefForPage: (page) => `/custom/${page}`,
        }}
      />,
    );
    expect(custom).toContain('href="/custom/2"');
    expect(pageHref("/items", { q: "ecto" }, 1)).toBe("/items?q=ecto");
    expect(pageHref("/items", {}, 3)).toBe("/items?page=3");
  });

  it("sortable headers expose aria-sort and can opt out", () => {
    const html = renderToString(
      <Table>
        <TableHeader>
          <TableRow>
            <SortableTableHead sorted="desc" align="right">
              Profit
            </SortableTableHead>
            <SortableTableHead sortable={false}>Notes</SortableTableHead>
          </TableRow>
        </TableHeader>
      </Table>,
    );
    expect(html).toContain('aria-sort="descending"');
    expect(html).toContain("flex-row-reverse");
    expect(html).toContain("Notes");
    expect(html.match(/<button/g)).toHaveLength(1);
  });
});

describe("standard filter fields", () => {
  it("render the field names that become URL params", () => {
    const html = renderToString(
      <FilterForm action="/spread" label="Spread filters">
        <TextField label="Search" id="q" name="q" type="search" />
        <SelectField
          label="Sort"
          id="sort"
          name="sort"
          defaultValue="profit"
          options={[
            { value: "profit", label: "Profit" },
            { value: "name", label: "Name" },
          ]}
        />
        <NumberField label="Min ROI" id="roi" name="minRoi" step="any" />
        <GoldField label="Price (gold)" id="price" name="price" />
        <CheckboxField name="profitable" label="Profitable only" />
        <CheckboxField
          name="tradable"
          label="Tradable only"
          hiddenValue={false}
        />
      </FilterForm>,
    );
    for (const name of ["q", "sort", "minRoi", "price", "profitable"]) {
      expect(html).toContain(`name="${name}"`);
    }
    expect(html).toContain('for="sort"');
    expect(html).toContain(
      '<option value="profit" selected="">Profit</option>',
    );
    // Gold fields are non-negative fractional numbers.
    expect(html).toContain('min="0"');
    expect(html).toContain('step="any"');
    // Hidden false twin only where the param must always submit.
    expect(html.match(/type="hidden"/g)).toHaveLength(1);
    expect(html).toContain('name="tradable" value="true"');
  });

  it("labels search quantities as demand and supply", () => {
    const html = renderToString(
      <SearchResults
        results={[
          {
            id: 1,
            name: "Iron Ingot",
            type: "CraftingMaterial",
            rarity: "Fine",
            level: 0,
            icon: null,
            tradable: true,
            buyPrice: 10,
            sellPrice: 20,
            buyQuantity: 300,
            sellQuantity: 500,
          },
        ]}
      />,
    );
    expect(html).toContain("300 demand");
    expect(html).toContain("500 supply");
    expect(html).toContain("Buy order");
    expect(html).toContain("Sell list");
  });
});

describe("visual standardization components", () => {
  it("StatTile renders label/value tiles in both variants", () => {
    const tile = renderToString(
      <StatTileGrid className="sm:grid-cols-3">
        <StatTile label="Total cost">
          <Money copper={10_000} />
        </StatTile>
      </StatTileGrid>,
    );
    expect(tile).toContain("<dl");
    expect(tile).toContain("grid gap-3 sm:grid-cols-3");
    expect(tile).toContain("rounded-xl border px-3 py-2");
    expect(tile).toContain("<dt");
    expect(tile).toContain("Total cost");
    expect(tile).toContain("<dd");
    const card = renderToString(
      <StatTile variant="card" label="Sell list" sub="12 supply">
        <Money copper={500} />
      </StatTile>,
    );
    expect(card).toContain("uppercase tracking-wide");
    expect(card).toContain("text-lg font-semibold");
    expect(card).toContain("12 supply");
  });

  it("page and section headings share one size each", () => {
    const page = renderToString(
      <PageHeader title="Events" description="Intro." />,
    );
    expect(page).toContain("text-2xl font-bold tracking-tight sm:text-3xl");
    expect(page).not.toContain("Prices as of");
    const tool = renderToString(
      <ToolHeader
        title="Recipes"
        description="Intro."
        freshness={UNAVAILABLE_FRESHNESS}
      />,
    );
    expect(tool).toContain("text-2xl font-bold tracking-tight sm:text-3xl");
    const section = renderToString(
      <SectionHeading id="bands-heading">Bands</SectionHeading>,
    );
    expect(section).toContain('id="bands-heading"');
    expect(section).toContain("text-xl font-semibold");
  });

  it("empty states share padding; rankings table uses EmptyState", () => {
    const empty = renderToString(
      <EmptyState title="Nothing here yet">This fills in later.</EmptyState>,
    );
    expect(empty).toContain("rounded-xl border border-dashed px-4 py-8");
    expect(empty).toContain("Nothing here yet");
    const rankings = renderToString(
      <RankingsTable rows={[]} metricKind="copper" metricLabel="Profit" />,
    );
    expect(rankings).toContain("Nothing here yet");
    expect(rankings).toContain("This fills in once prices are in.");
    expect(rankings).toContain("border-dashed");
  });

  it("badge sizing lives in variants, not call-site classes", () => {
    const badge = renderToString(<Badge nowrap>On now</Badge>);
    expect(badge).toContain("shrink-0 whitespace-nowrap");
    expect(badge).toContain("[&amp;_svg]:size-3");
    expect(renderToString(<Badge>Done</Badge>)).not.toContain(
      "whitespace-nowrap",
    );
  });
});
