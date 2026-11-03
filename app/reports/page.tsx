"use client";

import { useEffect, useState, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import { CHANNEL_LABEL, daysAgoJkt, fmt, monthStartJkt, pct, rangeIso, rupiah, todayJkt } from "@/lib/format";
import type { BestSeller, Channel, Pnl } from "@/lib/types";
import { Bar, Card, Empty, Notice, PageTitle, Tabs, btnGhostCls, inputCls, type Msg } from "@/components/ui";
import BestSellerList from "@/components/BestSellerList";
import { mergeSalesByProduct } from "@/lib/group";
import OwnerOnly from "@/components/OwnerOnly";
import SalesHistory from "@/components/SalesHistory";
import CustomerReport from "@/components/CustomerReport";
import PurchaseReport, { type Purchase } from "@/components/PurchaseReport";

type Tab = "terlaris" | "riwayat" | "labarugi" | "biaya" | "belanja" | "channel" | "pelanggan";
type SortKey = "qty_sold" | "revenue" | "gross_profit";
type ChannelRow = { channel: Channel; qty: number; gross: number; discounts: number; fees: number; cogs: number };
type Move = { type: string; qty: number; unit_cost: number | null };
type Expense = { category: string; amount: number };

export default function ReportsPage() {
  const [from, setFrom] = useState(monthStartJkt());
  const [to, setTo] = useState(todayJkt());
  const [tab, setTab] = useState<Tab>("terlaris");
  const [sort, setSort] = useState<SortKey>("qty_sold");
  const [best, setBest] = useState<BestSeller[]>([]);
  const [groupNames, setGroupNames] = useState<Record<string, string>>({});
  const [bestView, setBestView] = useState<"varian" | "produk">("varian");
  const [pnl, setPnl] = useState<Pnl | null>(null);
  const [chan, setChan] = useState<ChannelRow[]>([]);
  const [exp, setExp] = useState<Expense[]>([]);
  const [moves, setMoves] = useState<Move[]>([]);
  const [buys, setBuys] = useState<Purchase[]>([]);
  const [promos, setPromos] = useState<{ kind: string; total_cost: number }[]>([]);
  const [msg, setMsg] = useState<Msg>(null);
  const [withOpname, setWithOpname] = useState(false); // ikutkan selisih opname ke laba (bawaan: tidak)
  useEffect(() => {
    try { setWithOpname(localStorage.getItem("laporan-opname") === "1"); } catch { /* abaikan */ }
  }, []);
  const toggleOpname = (v: boolean) => {
    setWithOpname(v);
    try { localStorage.setItem("laporan-opname", v ? "1" : "0"); } catch { /* abaikan */ }
  };

  async function load() {
    const { start, end } = rangeIso(from, to);
    const [b, p, c, e, m, pu, pg, pr] = await Promise.all([
      supabase.rpc("report_best_sellers", { p_from: from, p_to: to }),
      supabase.rpc("report_pnl", { p_from: from, p_to: to }),
      supabase.rpc("report_channels", { p_from: from, p_to: to }),
      supabase.from("expenses").select("category, amount").gte("spent_on", from).lte("spent_on", to),
      supabase
        .from("stock_movements")
        .select("type, qty, unit_cost")
        .in("type", ["purchase", "waste", "adjustment"])
        .gte("created_at", start)
        .lte("created_at", end),
      supabase
        .from("stock_movements")
        .select("id, qty, unit_cost, note, created_at, ingredient_id, ingredients(name, unit)")
        .eq("type", "purchase")
        .gte("created_at", start)
        .lte("created_at", end)
        .order("created_at", { ascending: false }),
      supabase.from("product_groups").select("id, name"), // boleh gagal jika supabase/13-varian-produk.sql belum dijalankan
      supabase.from("promo_outs").select("kind, total_cost").gte("out_at", start).lte("out_at", end), // boleh gagal jika supabase/24 belum dijalankan
    ]);
    const err = [b, p, c, e, m, pu].find((x) => x.error)?.error;
    setMsg(err ? { type: "err", text: err.message } : null);
    setBest((b.data ?? []) as BestSeller[]);
    const names: Record<string, string> = {};
    for (const g of (pg.data ?? []) as { id: string; name: string }[]) names[g.id] = g.name;
    setGroupNames(names);
    setPnl(((p.data ?? []) as Pnl[])[0] ?? null);
    setChan((c.data ?? []) as ChannelRow[]);
    setExp((e.data ?? []) as Expense[]);
    setMoves((m.data ?? []) as Move[]);
    setBuys((pu.data ?? []) as unknown as Purchase[]);
    setPromos(pr.error ? [] : ((pr.data ?? []) as { kind: string; total_cost: number }[]));
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [from, to]);

  const setRange = (f: string, t: string) => { setFrom(f); setTo(t); };

  // Turunan dari data stok
  const purchases = moves
    .filter((x) => x.type === "purchase")
    .reduce((s, x) => s + x.qty * (x.unit_cost ?? 0), 0);
  // Waste = bahan rusak/hilang (kerugian nyata). Selisih opname = koreksi stok fisik vs sistem
  // (+ stok fisik lebih banyak, − kurang); ini koreksi data, jadi tidak otomatis masuk laba.
  const wasteLoss = -moves
    .filter((x) => x.type === "waste")
    .reduce((s, x) => s + x.qty * (x.unit_cost ?? 0), 0);
  const opnameNet = moves
    .filter((x) => x.type === "adjustment")
    .reduce((s, x) => s + x.qty * (x.unit_cost ?? 0), 0);
  const opnameCount = moves.filter((x) => x.type === "adjustment").length;
  const promoCost = promos.reduce((s, x) => s + Number(x.total_cost), 0);
  const promoByKind = Object.entries(
    promos.reduce<Record<string, number>>((mp, r) => ({ ...mp, [r.kind]: (mp[r.kind] ?? 0) + Number(r.total_cost) }), {})
  ).sort((a, b) => b[1] - a[1]);
  const expByCat = Object.entries(
    exp.reduce<Record<string, number>>((mp, r) => ({ ...mp, [r.category]: (mp[r.category] ?? 0) + r.amount }), {})
  ).sort((a, b) => b[1] - a[1]);
  const opex = exp.reduce((s, r) => s + r.amount, 0);

  const mergedBest = mergeSalesByProduct(best, groupNames);
  const sortedBest = [...(bestView === "produk" ? mergedBest : best)].sort((a, b) => b[sort] - a[sort]);
  const chanSorted = [...chan].sort(
    (a, b) => b.gross - b.discounts - b.fees - b.cogs - (a.gross - a.discounts - a.fees - a.cogs)
  );

  return (
    <div>
      <PageTitle>Laporan</PageTitle>

      <OwnerOnly feature="laporan">
      <Card className="mb-4 space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <input type="date" className={inputCls} value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label="Dari tanggal" />
          <input type="date" className={inputCls} value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} aria-label="Sampai tanggal" />
        </div>
        <div className="grid grid-cols-4 gap-2">
          <button className={`${btnGhostCls} h-10 px-2 text-sm`} onClick={() => setRange(todayJkt(), todayJkt())}>Hari ini</button>
          <button className={`${btnGhostCls} h-10 px-2 text-sm`} onClick={() => setRange(daysAgoJkt(6), todayJkt())}>7 hari</button>
          <button className={`${btnGhostCls} h-10 px-2 text-sm`} onClick={() => setRange(monthStartJkt(), todayJkt())}>Bulan ini</button>
          <button className={`${btnGhostCls} h-10 px-2 text-sm`} onClick={() => setRange("2020-01-01", todayJkt())}>Semua</button>
        </div>
      </Card>

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "terlaris", label: "Terlaris" },
          { id: "riwayat", label: "Riwayat" },
          { id: "labarugi", label: "Laba rugi" },
          { id: "biaya", label: "Biaya" },
          { id: "belanja", label: "Belanja" },
          { id: "channel", label: "Channel" },
          { id: "pelanggan", label: "Pelanggan" },
        ]}
      />
      <Notice msg={msg} />

      {tab === "riwayat" && <SalesHistory />}

      {tab === "pelanggan" && <CustomerReport from={from} to={to} />}

      {tab === "terlaris" && (
        <div>
          <div className="mb-3 grid grid-cols-2 gap-2">
            {([["varian", "Per varian"], ["produk", "Per produk dasar"]] as const).map(([k, l]) => (
              <button
                key={k}
                onClick={() => setBestView(k)}
                className={`h-10 rounded-lg border text-sm font-semibold ${bestView === k ? "border-stone-800 bg-stone-800 text-white" : "border-stone-300 bg-white text-stone-700"}`}
              >
                {l}
              </button>
            ))}
          </div>
          <div className="mb-3 grid grid-cols-3 gap-2">
            {([["qty_sold", "Terjual"], ["revenue", "Omzet"], ["gross_profit", "Laba"]] as [SortKey, string][]).map(([k, l]) => (
              <button
                key={k}
                onClick={() => setSort(k)}
                className={`h-10 rounded-lg border text-sm font-semibold ${sort === k ? "border-brand-700 bg-brand-700 text-brand-fg" : "border-stone-300 bg-white text-stone-700"}`}
              >
                {l}
              </button>
            ))}
          </div>
          <Card>
            <BestSellerList items={sortedBest} detailed />
          </Card>
        </div>
      )}

      {tab === "labarugi" && (
        <div className="space-y-4">
          {!pnl ? (
            <Empty>Belum ada data pada periode ini.</Empty>
          ) : (
            <>
              <Card>
                <h2 className="mb-2 font-semibold">Laporan laba rugi</h2>
                <Line label="Penjualan kotor" value={pnl.gross_sales} />
                <Line label="Diskon" value={-pnl.discounts} minus />
                <Line label="Pendapatan bersih (setelah diskon)" value={pnl.gross_sales - pnl.discounts} strong />
                <Line label="Komisi dan promo platform" value={-pnl.platform_fees} minus />
                <Line label="Pendapatan setelah komisi" value={pnl.net_revenue} strong />
                <Line label="HPP (bahan terpakai)" value={-pnl.cogs} minus />
                <Line label="Laba kotor" value={pnl.gross_profit} strong note={`margin ${pct(pnl.gross_profit, pnl.net_revenue)}`} />
                <Line label="Biaya operasional" value={-pnl.opex} minus />
                <Line label="Laba bersih" value={pnl.net_profit} strong note={`margin ${pct(pnl.net_profit, pnl.net_revenue)}`} />
                <Line label="Waste (rusak/hilang)" value={-wasteLoss} minus />
                <Line label="Biaya promosi (voucher, sampel, dll.)" value={-promoCost} minus />
                {withOpname && <Line label="Selisih opname (+ lebih, − kurang)" value={opnameNet} minus />}
                <Line label="Laba bersih setelah waste dan promosi" value={pnl.net_profit - wasteLoss - promoCost + (withOpname ? opnameNet : 0)} strong />
                <label className="mt-2 flex items-start gap-2 rounded-lg bg-stone-50 p-2.5 text-xs text-stone-600">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={withOpname} onChange={(e) => toggleOpname(e.target.checked)} />
                  <span>
                    Ikutkan selisih opname ke laba ({opnameCount} koreksi, {opnameNet >= 0 ? "+" : "−"}{rupiah(Math.abs(opnameNet))}). Biarkan mati selama masa uji coba:
                    opname di sini hanya menyamakan stok dengan hitungan fisik, bukan untung atau rugi usaha.
                  </span>
                </label>
              </Card>
              <Card>
                <h2 className="mb-2 font-semibold">Arus kas sederhana</h2>
                <Line label="Uang masuk (setelah diskon dan komisi)" value={pnl.net_revenue} />
                <Line label="Belanja bahan baku" value={-purchases} minus />
                <Line label="Biaya operasional" value={-opex} minus />
                <Line label="Kas bersih periode ini" value={pnl.net_revenue - purchases - opex} strong />
                <p className="mt-2 text-xs text-stone-500">
                  Dihitung dari pendapatan yang dicatat, bukan saldo rekening. HPP memakai bahan yang terpakai, sedangkan arus kas memakai bahan yang dibeli.
                </p>
              </Card>
            </>
          )}
        </div>
      )}

      {tab === "biaya" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Card>
              <div className="text-sm text-stone-500">Biaya operasional</div>
              <div className="text-lg font-bold tabular-nums">{rupiah(opex)}</div>
            </Card>
            <Card>
              <div className="text-sm text-stone-500">Belanja bahan baku</div>
              <div className="text-lg font-bold tabular-nums">{rupiah(purchases)}</div>
              <button className="mt-1 text-xs font-medium text-brand-800" onClick={() => setTab("belanja")}>Lihat rincian per bahan</button>
            </Card>
          </div>
          <Card>
            <h2 className="mb-3 font-semibold">Biaya operasional per kategori</h2>
            {expByCat.length === 0 ? (
              <Empty>Belum ada biaya pada periode ini.</Empty>
            ) : (
              <div className="space-y-3">
                {expByCat.map(([c, v]) => (
                  <div key={c}>
                    <div className="mb-1 flex justify-between text-sm">
                      <span className="font-medium">{c}</span>
                      <span className="tabular-nums text-stone-500">{rupiah(v)} ({pct(v, opex)})</span>
                    </div>
                    <Bar value={v} max={expByCat[0][1]} />
                  </div>
                ))}
              </div>
            )}
          </Card>
          <Card>
            <h2 className="mb-2 font-semibold">Kerugian stok</h2>
            <Line label="Waste (rusak/hilang)" value={-wasteLoss} minus />
            <Line label={`Selisih opname (${opnameNet >= 0 ? "stok fisik lebih banyak" : "stok fisik kurang"})`} value={opnameNet} minus />
            <p className="mt-2 text-xs text-stone-500">
              Waste = bahan rusak, hilang, atau tumpah. Selisih opname = koreksi stok sistem ke hitungan fisik, tidak dihitung sebagai laba kecuali dicentang di
              Laba rugi. Keduanya dinilai dengan harga rata-rata bahan saat itu.
            </p>
          </Card>
          <Card>
            <h2 className="mb-2 font-semibold">Biaya promosi</h2>
            {promoByKind.length === 0 ? (
              <p className="text-sm text-stone-500">Tidak ada pengeluaran promosi di periode ini.</p>
            ) : (
              <>
                {promoByKind.map(([k, v]) => <Line key={k} label={k} value={-v} minus />)}
                <Line label="Total" value={-promoCost} minus strong />
              </>
            )}
            <p className="mt-2 text-xs text-stone-500">Voucher hadiah, sampel, konsumsi sendiri, dan donasi. Tidak masuk penjualan; dinilai dengan HPP stok.</p>
          </Card>
        </div>
      )}

      {tab === "belanja" && <PurchaseReport items={buys} from={from} to={to} />}

      {tab === "channel" && (
        <div className="space-y-3">
          {chanSorted.length === 0 ? (
            <Empty>Belum ada penjualan pada periode ini.</Empty>
          ) : (
            chanSorted.map((c) => {
              const net = c.gross - c.discounts - c.fees;
              const profit = net - c.cogs;
              return (
                <Card key={c.channel}>
                  <div className="mb-2 flex items-baseline justify-between">
                    <h2 className="text-lg font-semibold">{CHANNEL_LABEL[c.channel]}</h2>
                    <span className="text-sm text-stone-500">{fmt(c.qty)} porsi</span>
                  </div>
                  <Line label="Penjualan kotor" value={c.gross} />
                  <Line label="Diskon" value={-c.discounts} minus />
                  <Line label="Komisi dan promo" value={-c.fees} minus note={pct(c.fees, c.gross)} />
                  <Line label="HPP" value={-c.cogs} minus />
                  <Line label="Laba kotor" value={profit} strong note={`margin ${pct(profit, c.gross)}`} />
                </Card>
              );
            })
          )}
          <p className="text-xs text-stone-500">Margin dihitung dari penjualan kotor. Bandingkan margin Offline dengan platform online untuk melihat channel yang paling menguntungkan.</p>
        </div>
      )}
      </OwnerOnly>
    </div>
  );
}

function Line({ label, value, strong, minus, note }: { label: string; value: number; strong?: boolean; minus?: boolean; note?: ReactNode }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 py-1.5 text-sm ${strong ? "border-t border-stone-200 font-bold" : ""}`}>
      <span className={strong ? "" : "text-stone-600"}>
        {label}
        {note && <span className="ml-2 text-xs font-normal text-stone-500">{note}</span>}
      </span>
      <span className={`tabular-nums ${minus ? "text-stone-500" : ""} ${strong && value < 0 ? "text-red-700" : ""}`}>{rupiah(value)}</span>
    </div>
  );
}
