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

function more(items: string[], max = 10) {
  return items.length <= max ? items.join(", ") : `${items.slice(0, max).join(", ")}, dan ${items.length - max} lainnya`;
}

// Teks laporan harian untuk dikirim ke WhatsApp. Tanpa HPP dan laba, aman untuk grup yang berisi karyawan.
export async function buildDailyReport(date: string): Promise<string> {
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

  const lines: string[] = [`*Laporan Harian - ${labelDay(date)}*`, ""];
  lines.push("*Penjualan*");
  lines.push(`Transaksi: ${fmt(rows.length)}`);
  lines.push(`Porsi terjual: ${fmt(portions)}${custom > 0 ? ` (+ ${fmt(custom)} pcs pesanan khusus)` : ""}`);
  lines.push(`Penjualan kotor: ${rupiah(gross)}`);
  if (disc > 0) lines.push(`Diskon: -${rupiah(disc)}`);
  lines.push(`Pendapatan bersih: ${rupiah(gross - disc)}`);

  if (byChannel.size > 0) {
    lines.push("", "*Per platform*");
    for (const [ch, v] of [...byChannel.entries()].sort((a, b) => b[1].net - a[1].net)) {
      lines.push(`${(CHANNEL_LABEL as Record<string, string>)[ch] ?? ch}: ${fmt(v.trx)} transaksi, ${rupiah(v.net)}`);
    }
  }

  const top = [...byMenu.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (top.length > 0) {
    lines.push("", "*Terlaris*");
    top.forEach(([n, q], idx) => lines.push(`${idx + 1}. ${n} - ${fmt(q)}`));
  }

  // stok menipis: produk jadi dan barang kemasan/pelengkap (bahan baku tidak ikut)
  const prod = (p.data ?? []) as unknown as ProductStockRow[];
  const groups = (g.data ?? []) as unknown as ProductGroup[];
  const lowProd = visibleEntries(buildProductionEntries(prod, groups))
    .filter((e) => e.rows.some((r) => r.is_low))
    .map((e) => {
      const tracked = e.rows.filter((r) => r.track_stock);
      const sum = tracked.reduce((t, r) => t + r.stock_on_hand, 0);
      return `${e.label} (${fmt(sum)} ${tracked[0]?.stock_unit ?? e.rows[0]?.stock_unit ?? ""})`.replace(" )", ")");
    });
  const lowSupply = roundStock(((i.data ?? []) as unknown as StockRow[]).filter((r) => isSupplyCategory(r.category) && r.is_low)).map(
    (r) => `${r.name} (${fmt(r.on_hand)} ${r.unit})`
  );
  lines.push("", "*Stok menipis*");
  if (lowProd.length === 0 && lowSupply.length === 0) lines.push("Semua stok aman.");
  else {
    if (lowProd.length > 0) lines.push(`Produk: ${more(lowProd)}`);
    if (lowSupply.length > 0) lines.push(`Kemasan dan perlengkapan: ${more(lowSupply)}`);
  }
  return lines.join("\n");
}
