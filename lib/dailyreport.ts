import { supabase } from "./supabase";
import { CHANNEL_LABEL, fmt, labelDay, rangeIso, rupiah } from "./format";
import { CUSTOM_MENU_NAME } from "./customorder";
import { roundStock } from "./stockround";
import { isSupplyCategory } from "./group";
import { buildProductionEntries, visibleEntries } from "./production";
import type { ProductGroup, ProductStockRow, StockRow } from "./types";

type Row = {
  channel: string;
  discount: number;
  sale_items: { qty: number; unit_price: number; menu_items?: { name: string } | { name: string }[] | null }[];
};

const nameOf = (m: Row["sale_items"][number]["menu_items"]) => (Array.isArray(m) ? m[0]?.name : m?.name) ?? "Menu";

// Isi laporan yang dikirim. Disimpan di perangkat ini (Beranda > Laporan harian > Atur isi laporan).
export type StockMode = "menipis" | "semua";
export type ReportOpts = {
  ringkasan: boolean;
  platform: boolean;
  terlaris: boolean;
  topN: number;
  stokProduk: boolean;
  stokProdukMode: StockMode;
  stokKemasan: boolean;
  stokKemasanMode: StockMode;
  stokBahan: boolean; // bahan baku (kategori selain kemasan/perlengkapan)
  stokBahanMode: StockMode;
};

export const DEFAULT_REPORT_OPTS: ReportOpts = {
  ringkasan: true,
  platform: true,
  terlaris: true,
  topN: 5,
  stokProduk: true,
  stokProdukMode: "menipis",
  stokKemasan: true,
  stokKemasanMode: "menipis",
  stokBahan: false,
  stokBahanMode: "menipis",
};

const OPTS_KEY = "laporan-wa-isi";

export function loadReportOpts(): ReportOpts {
  try {
    const raw = localStorage.getItem(OPTS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<ReportOpts>;
      const mode = (v: unknown, d: StockMode): StockMode => (v === "semua" || v === "menipis" ? v : d);
      const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
      const d = DEFAULT_REPORT_OPTS;
      return {
        ringkasan: bool(p.ringkasan, d.ringkasan),
        platform: bool(p.platform, d.platform),
        terlaris: bool(p.terlaris, d.terlaris),
        topN: [3, 5, 10].includes(Number(p.topN)) ? Number(p.topN) : d.topN,
        stokProduk: bool(p.stokProduk, d.stokProduk),
        stokProdukMode: mode(p.stokProdukMode, d.stokProdukMode),
        stokKemasan: bool(p.stokKemasan, d.stokKemasan),
        stokKemasanMode: mode(p.stokKemasanMode, d.stokKemasanMode),
        stokBahan: bool(p.stokBahan, d.stokBahan),
        stokBahanMode: mode(p.stokBahanMode, d.stokBahanMode),
      };
    }
  } catch { /* pakai bawaan */ }
  return DEFAULT_REPORT_OPTS;
}

export function saveReportOpts(o: ReportOpts) {
  try { localStorage.setItem(OPTS_KEY, JSON.stringify(o)); } catch { /* abaikan */ }
}

function more(items: string[], max = 10) {
  return items.length <= max ? items.join(", ") : `${items.slice(0, max).join(", ")}, dan ${items.length - max} lainnya`;
}

// Teks laporan harian untuk dikirim ke WhatsApp. Tanpa HPP dan laba, aman untuk grup yang berisi karyawan.
export async function buildDailyReport(date: string, o: ReportOpts = DEFAULT_REPORT_OPTS): Promise<string> {
  const { start, end } = rangeIso(date, date);
  const [s, p, g, i] = await Promise.all([
    supabase.from("sales").select("channel, discount, sale_items(qty, unit_price, menu_items(name))").gte("sold_at", start).lte("sold_at", end),
    supabase.from("v_product_stock").select("*").order("name"),
    supabase.from("product_groups").select("*"),
    supabase.from("v_stock").select("*").order("name"),
  ]);
  if (s.error) throw new Error(s.error.message);

  const rows = (s.data ?? []) as unknown as Row[];
  let gross = 0, disc = 0, portions = 0, custom = 0;
  const byChannel = new Map<string, { trx: number; net: number }>();
  const byMenu = new Map<string, number>();
  for (const r of rows) {
    let g1 = 0;
    for (const it of r.sale_items) {
      g1 += it.qty * it.unit_price;
      const n = nameOf(it.menu_items);
      if (n === CUSTOM_MENU_NAME) custom += it.qty;
      else {
        portions += it.qty;
        byMenu.set(n, (byMenu.get(n) ?? 0) + it.qty);
      }
    }
    gross += g1;
    disc += r.discount;
    const c = byChannel.get(r.channel) ?? { trx: 0, net: 0 };
    c.trx += 1;
    c.net += g1 - r.discount;
    byChannel.set(r.channel, c);
  }

  const lines: string[] = [`*Laporan Harian - ${labelDay(date)}*`];
  const block = (title: string, rowsOfBlock: string[]) => lines.push("", `*${title}*`, ...rowsOfBlock);

  if (o.ringkasan) {
    block("Penjualan", [
      `Transaksi: ${fmt(rows.length)}`,
      `Porsi terjual: ${fmt(portions)}${custom > 0 ? ` (+ ${fmt(custom)} pcs pesanan khusus)` : ""}`,
      `Penjualan kotor: ${rupiah(gross)}`,
      ...(disc > 0 ? [`Diskon: -${rupiah(disc)}`] : []),
      `Pendapatan bersih: ${rupiah(gross - disc)}`,
    ]);
  }

  if (o.platform && byChannel.size > 0) {
    block(
      "Per platform",
      [...byChannel.entries()]
        .sort((a, b) => b[1].net - a[1].net)
        .map(([ch, v]) => `${(CHANNEL_LABEL as Record<string, string>)[ch] ?? ch}: ${fmt(v.trx)} transaksi, ${rupiah(v.net)}`)
    );
  }

  const top = [...byMenu.entries()].sort((a, b) => b[1] - a[1]).slice(0, o.topN);
  if (o.terlaris && top.length > 0) block(`${o.topN} terlaris`, top.map(([n, q], idx) => `${idx + 1}. ${n} - ${fmt(q)}`));

  const stockLines = (title: string, mode: StockMode, all: { text: string; low: boolean }[]) => {
    const list = mode === "menipis" ? all.filter((x) => x.low) : all;
    const max = mode === "menipis" ? 10 : 60;
    block(mode === "menipis" ? `${title} menipis` : `Stok ${title.toLowerCase()}`, [list.length === 0 ? (mode === "menipis" ? "Semua aman." : "Tidak ada data.") : more(list.map((x) => x.text), max)]);
  };

  if (o.stokProduk) {
    const prod = (p.data ?? []) as unknown as ProductStockRow[];
    const groups = (g.data ?? []) as unknown as ProductGroup[];
    stockLines(
      "Produk",
      o.stokProdukMode,
      visibleEntries(buildProductionEntries(prod, groups))
        .filter((e) => e.rows.some((r) => r.track_stock))
        .map((e) => {
          const tracked = e.rows.filter((r) => r.track_stock);
          const sum = tracked.reduce((t, r) => t + r.stock_on_hand, 0);
          return { text: `${e.label} (${fmt(sum)} ${tracked[0]?.stock_unit ?? ""})`.replace(" )", ")"), low: e.rows.some((r) => r.is_low) };
        })
    );
  }

  const ings = roundStock((i.data ?? []) as unknown as StockRow[]);
  const ingLines = (rs: StockRow[]) => rs.map((r) => ({ text: `${r.name} (${fmt(r.on_hand)} ${r.unit})`, low: r.is_low }));
  if (o.stokKemasan) stockLines("Kemasan dan perlengkapan", o.stokKemasanMode, ingLines(ings.filter((r) => isSupplyCategory(r.category))));
  if (o.stokBahan) stockLines("Bahan baku", o.stokBahanMode, ingLines(ings.filter((r) => !isSupplyCategory(r.category))));

  return lines.join("\n");
}
