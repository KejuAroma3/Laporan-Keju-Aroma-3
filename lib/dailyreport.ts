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
export type StockMode = "menipis" | "semua" | "pilih"; // pilih = barang yang dicentang sendiri
export type ReportOpts = {
  ringkasan: boolean;
  platform: boolean;
  terlaris: boolean;
  topN: number;
  stokProduk: boolean;
  stokProdukMode: StockMode;
  stokProdukIds: string[];
  stokKemasan: boolean;
  stokKemasanMode: StockMode;
  stokKemasanIds: string[];
  stokBahan: boolean; // bahan baku (kategori selain kemasan/perlengkapan)
  stokBahanMode: StockMode;
  stokBahanIds: string[];
};

export const DEFAULT_REPORT_OPTS: ReportOpts = {
  ringkasan: true,
  platform: true,
  terlaris: true,
  topN: 5,
  stokProduk: true,
  stokProdukMode: "menipis",
  stokProdukIds: [],
  stokKemasan: true,
  stokKemasanMode: "menipis",
  stokKemasanIds: [],
  stokBahan: false,
  stokBahanMode: "menipis",
  stokBahanIds: [],
};

const OPTS_KEY = "laporan-wa-isi";

export function loadReportOpts(): ReportOpts {
  try {
    const raw = localStorage.getItem(OPTS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<ReportOpts>;
      const mode = (v: unknown, d: StockMode): StockMode => (v === "semua" || v === "menipis" || v === "pilih" ? v : d);
      const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
      const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
      const d = DEFAULT_REPORT_OPTS;
      return {
        ringkasan: bool(p.ringkasan, d.ringkasan),
        platform: bool(p.platform, d.platform),
        terlaris: bool(p.terlaris, d.terlaris),
        topN: [3, 5, 10].includes(Number(p.topN)) ? Number(p.topN) : d.topN,
        stokProduk: bool(p.stokProduk, d.stokProduk),
        stokProdukMode: mode(p.stokProdukMode, d.stokProdukMode),
        stokProdukIds: ids(p.stokProdukIds),
        stokKemasan: bool(p.stokKemasan, d.stokKemasan),
        stokKemasanMode: mode(p.stokKemasanMode, d.stokKemasanMode),
        stokKemasanIds: ids(p.stokKemasanIds),
        stokBahan: bool(p.stokBahan, d.stokBahan),
        stokBahanMode: mode(p.stokBahanMode, d.stokBahanMode),
        stokBahanIds: ids(p.stokBahanIds),
      };
    }
  } catch { /* pakai bawaan */ }
  return DEFAULT_REPORT_OPTS;
}

export function saveReportOpts(o: ReportOpts) {
  try { localStorage.setItem(OPTS_KEY, JSON.stringify(o)); } catch { /* abaikan */ }
}

export type StockItem = { id: string; name: string; text: string; low: boolean };
export type StockCatalog = { produk: StockItem[]; kemasan: StockItem[]; bahan: StockItem[] };

// Daftar barang yang bisa ditampilkan di laporan (produk jadi, kemasan/perlengkapan, bahan baku).
export async function fetchStockCatalog(): Promise<StockCatalog> {
  const [p, g, i] = await Promise.all([
    supabase.from("v_product_stock").select("*").order("name"),
    supabase.from("product_groups").select("*"),
    supabase.from("v_stock").select("*").order("name"),
  ]);
  const prod = (p.data ?? []) as unknown as ProductStockRow[];
  const groups = (g.data ?? []) as unknown as ProductGroup[];
  const produk = visibleEntries(buildProductionEntries(prod, groups))
    .filter((e) => e.rows.some((r) => r.track_stock))
    .map((e) => {
      const tracked = e.rows.filter((r) => r.track_stock);
      const sum = tracked.reduce((t, r) => t + r.stock_on_hand, 0);
      return { id: e.key, name: e.label, text: `${e.label} (${fmt(sum)} ${tracked[0]?.stock_unit ?? ""})`.replace(" )", ")"), low: e.rows.some((r) => r.is_low) };
    });
  const ings = roundStock((i.data ?? []) as unknown as StockRow[]);
  const toItem = (r: StockRow): StockItem => ({ id: r.id, name: r.name, text: `${r.name} (${fmt(r.on_hand)} ${r.unit})`, low: r.is_low });
  return {
    produk,
    kemasan: ings.filter((r) => isSupplyCategory(r.category)).map(toItem),
    bahan: ings.filter((r) => !isSupplyCategory(r.category)).map(toItem),
  };
}

// Teks laporan harian untuk dikirim ke WhatsApp. Tanpa HPP dan laba, aman untuk grup yang berisi karyawan.
export async function buildDailyReport(date: string, o: ReportOpts = DEFAULT_REPORT_OPTS): Promise<string> {
  const { start, end } = rangeIso(date, date);
  const [s, catalog] = await Promise.all([
    supabase.from("sales").select("channel, discount, sale_items(qty, unit_price, menu_items(name))").gte("sold_at", start).lte("sold_at", end),
    o.stokProduk || o.stokKemasan || o.stokBahan ? fetchStockCatalog() : Promise.resolve<StockCatalog>({ produk: [], kemasan: [], bahan: [] }),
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

  // setiap barang satu baris ke bawah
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
        .map(([ch, v]) => `- ${(CHANNEL_LABEL as Record<string, string>)[ch] ?? ch}: ${fmt(v.trx)} transaksi, ${rupiah(v.net)}`)
    );
  }

  const top = [...byMenu.entries()].sort((a, b) => b[1] - a[1]).slice(0, o.topN);
  if (o.terlaris && top.length > 0) block(`${o.topN} terlaris`, top.map(([n, q], idx) => `${idx + 1}. ${n} - ${fmt(q)}`));

  const stockLines = (title: string, mode: StockMode, ids: string[], all: StockItem[]) => {
    const list = mode === "menipis" ? all.filter((x) => x.low) : mode === "pilih" ? all.filter((x) => ids.includes(x.id)) : all;
    const head = mode === "menipis" ? `${title} menipis` : `Stok ${title.toLowerCase()}`;
    const empty = mode === "menipis" ? "Semua aman." : mode === "pilih" ? "Belum ada barang dipilih." : "Tidak ada data.";
    block(head, list.length === 0 ? [empty] : list.slice(0, 80).map((x) => `- ${x.text}`));
  };

  if (o.stokProduk) stockLines("Produk", o.stokProdukMode, o.stokProdukIds, catalog.produk);
  if (o.stokKemasan) stockLines("Kemasan dan perlengkapan", o.stokKemasanMode, o.stokKemasanIds, catalog.kemasan);
  if (o.stokBahan) stockLines("Bahan baku", o.stokBahanMode, o.stokBahanIds, catalog.bahan);

  return lines.join("\n");
}
