"use client";

import { useCallback, useEffect, useState } from "react";
import { DEFAULT_REPORT_OPTS, buildDailyReport, fetchStockCatalog, loadReportOpts, saveReportOpts, type ReportOpts, type StockCatalog, type StockMode } from "@/lib/dailyreport";
import { todayJkt } from "@/lib/format";
import { Card, Label, btnCls, btnGhostCls, inputCls } from "@/components/ui";

const KEY_TIME = "laporan-wa-jam";
const KEY_SENT = "laporan-wa-terkirim";
const DEFAULT_TIME = "21:20";

const nowJkt = () => new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" });
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* abaikan */ } };

// Laporan harian siap kirim ke grup WhatsApp: teks dibuat otomatis, dikirim dengan satu ketukan.
// Jam pengingat bisa diubah (disimpan di perangkat ini). Tanpa HPP dan laba.
export default function DailyReport() {
  const [date, setDate] = useState(todayJkt());
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [time, setTime] = useState(DEFAULT_TIME);
  const [sentOn, setSentOn] = useState<string | null>(null);
  const [now, setNow] = useState("00:00");
  const [info, setInfo] = useState<string | null>(null);
  const [opts, setOpts] = useState<ReportOpts>(DEFAULT_REPORT_OPTS);
  const [optsReady, setOptsReady] = useState(false);
  const [editing, setEditing] = useState(false);
  const [catalog, setCatalog] = useState<StockCatalog | null>(null);
  useEffect(() => { if (editing && !catalog) fetchStockCatalog().then(setCatalog).catch(() => setCatalog({ produk: [], kemasan: [], bahan: [] })); }, [editing, catalog]);

  useEffect(() => {
    setOpts(loadReportOpts());
    setOptsReady(true);
    setTime(read(KEY_TIME) || DEFAULT_TIME);
    setSentOn(read(KEY_SENT));
    setNow(nowJkt());
    const t = setInterval(() => setNow(nowJkt()), 30000);
    return () => clearInterval(t);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setInfo(null);
    try {
      setText(await buildDailyReport(date, opts));
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Gagal membuat laporan");
    }
    setLoading(false);
  }, [date, opts]);
  useEffect(() => { if (optsReady) load(); }, [load, optsReady]);

  function setOpt<K extends keyof ReportOpts>(k: K, v: ReportOpts[K]) {
    const next = { ...opts, [k]: v };
    setOpts(next);
    saveReportOpts(next);
  }
  const MODE_LABEL: Record<StockMode, string> = { menipis: "Menipis saja", semua: "Semua", pilih: "Pilih sendiri" };
  const stockPicker = (
    on: boolean,
    mk: "stokProdukMode" | "stokKemasanMode" | "stokBahanMode",
    ik: "stokProdukIds" | "stokKemasanIds" | "stokBahanIds",
    items: { id: string; name: string; low: boolean }[]
  ) => (
    <div className="ml-7 mt-1 space-y-2">
      <div className="grid grid-cols-3 gap-2">
        {(["menipis", "semua", "pilih"] as StockMode[]).map((m) => (
          <button
            key={m}
            type="button"
            disabled={!on}
            onClick={() => setOpt(mk, m)}
            className={`h-9 rounded-lg border px-1 text-xs font-semibold disabled:opacity-40 ${opts[mk] === m ? "border-brand-700 bg-brand-700 text-brand-fg" : "border-stone-300 bg-white text-stone-700"}`}
          >
            {MODE_LABEL[m]}
          </button>
        ))}
      </div>
      {on && opts[mk] === "pilih" && (
        <div className="rounded-lg border border-stone-200 p-2">
          <div className="mb-1 flex items-center justify-between gap-2 text-xs">
            <span className="text-stone-500">{opts[ik].filter((id) => items.some((x) => x.id === id)).length} dari {items.length} dipilih</span>
            <span className="flex gap-3">
              <button type="button" className="font-medium text-brand-800 underline" onClick={() => setOpt(ik, items.map((x) => x.id))}>Pilih semua</button>
              <button type="button" className="font-medium text-brand-800 underline" onClick={() => setOpt(ik, [])}>Kosongkan</button>
            </span>
          </div>
          {!catalog ? (
            <p className="py-2 text-xs text-stone-500">Memuat daftar…</p>
          ) : items.length === 0 ? (
            <p className="py-2 text-xs text-stone-500">Belum ada barang.</p>
          ) : (
            <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
              {items.map((x) => (
                <label key={x.id} className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-5 w-5 shrink-0"
                    checked={opts[ik].includes(x.id)}
                    onChange={(e) => setOpt(ik, e.target.checked ? [...opts[ik], x.id] : opts[ik].filter((id) => id !== x.id))}
                  />
                  <span className="min-w-0 break-words">{x.name}{x.low && <span className="ml-1 text-xs text-red-700">menipis</span>}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
  const check = (k: "ringkasan" | "platform" | "terlaris" | "stokProduk" | "stokKemasan" | "stokBahan", label: string, hint?: string) => (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={opts[k]} onChange={(e) => setOpt(k, e.target.checked)} />
      <span>
        {label}
        {hint && <span className="block text-xs text-stone-400">{hint}</span>}
      </span>
    </label>
  );

  const isToday = date === todayJkt();
  const due = isToday && now >= time && sentOn !== todayJkt();

  function changeTime(v: string) {
    setTime(v);
    if (v) write(KEY_TIME, v);
  }

  function markSent() {
    write(KEY_SENT, date);
    if (date === todayJkt()) setSentOn(date);
  }

  function sendWa() {
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
    markSent();
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setInfo("Teks disalin. Tempel di grup WhatsApp.");
    } catch {
      setInfo("Tidak bisa menyalin otomatis. Tekan lama teks di bawah untuk menyalin.");
    }
  }

  return (
    <Card className={`mb-4 space-y-3 ${due ? "border-amber-400 bg-amber-50" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Laporan harian ke WhatsApp</h2>
          <p className="text-xs text-stone-500">Penjualan, platform, terlaris, dan stok menipis. Tanpa HPP dan laba.</p>
        </div>
      </div>

      {due && (
        <p className="rounded-lg bg-amber-100 px-3 py-2 text-sm font-medium text-amber-900">
          Waktunya kirim laporan harian (pengingat pukul {time}).
        </p>
      )}
      {isToday && sentOn === todayJkt() && <p className="text-xs text-brand-800">Laporan hari ini sudah dikirim dari perangkat ini.</p>}

      <button type="button" className="text-sm font-medium text-brand-800 underline" onClick={() => setEditing((v) => !v)}>
        {editing ? "Tutup pengaturan isi" : "Atur isi laporan"}
      </button>
      {editing && (
        <div className="space-y-2.5 rounded-xl border border-stone-200 bg-white p-3">
          <div className="text-sm font-semibold">Isi laporan yang dikirim</div>
          {check("ringkasan", "Ringkasan penjualan", "Transaksi, porsi, kotor, diskon, pendapatan bersih")}
          {check("platform", "Per platform")}
          <div>
            {check("terlaris", "Menu terlaris")}
            <div className="ml-7 mt-1 grid grid-cols-3 gap-2">
              {[3, 5, 10].map((n) => (
                <button
                  key={n}
                  type="button"
                  disabled={!opts.terlaris}
                  onClick={() => setOpt("topN", n)}
                  className={`h-9 rounded-lg border text-xs font-semibold disabled:opacity-40 ${opts.topN === n ? "border-brand-700 bg-brand-700 text-brand-fg" : "border-stone-300 bg-white text-stone-700"}`}
                >
                  {n} teratas
                </button>
              ))}
            </div>
          </div>
          <div>{check("stokProduk", "Stok produk jadi")}{stockPicker(opts.stokProduk, "stokProdukMode", "stokProdukIds", catalog?.produk ?? [])}</div>
          <div>{check("stokKemasan", "Stok kemasan dan perlengkapan")}{stockPicker(opts.stokKemasan, "stokKemasanMode", "stokKemasanIds", catalog?.kemasan ?? [])}</div>
          <div>{check("stokBahan", "Stok bahan baku", "Kategori selain kemasan dan perlengkapan")}{stockPicker(opts.stokBahan, "stokBahanMode", "stokBahanIds", catalog?.bahan ?? [])}</div>
          <p className="text-xs text-stone-500">Pilihan tersimpan di perangkat ini dan jadi bawaan setiap laporan. Teks yang sudah Anda edit diganti saat pilihan berubah.</p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label>Tanggal laporan</Label>
          <input type="date" className={inputCls} value={date} max={todayJkt()} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </div>
        <div>
          <Label>Jam pengingat</Label>
          <input type="time" className={inputCls} value={time} onChange={(e) => changeTime(e.target.value)} />
        </div>
      </div>

      {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
      <textarea
        className="h-56 w-full resize-y rounded-xl border border-stone-300 bg-white px-3 py-2 font-mono text-xs leading-relaxed outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-700/25"
        value={loading ? "Memuat laporan…" : text}
        onChange={(e) => setText(e.target.value)}
        readOnly={loading}
        aria-label="Isi laporan (bisa diedit sebelum dikirim)"
      />
      <p className="text-xs text-stone-500">Teks di atas boleh diedit dulu. Di WhatsApp, pilih grup tujuan lalu kirim.</p>

      <div className="grid grid-cols-2 gap-3">
        <button type="button" className={`${btnCls} w-full`} onClick={sendWa} disabled={loading || !!err || !text}>Kirim ke WhatsApp</button>
        <button type="button" className={`${btnGhostCls} w-full`} onClick={copy} disabled={loading || !text}>Salin teks</button>
      </div>
      <button type="button" className="text-sm font-medium text-brand-800 underline" onClick={load}>Muat ulang data</button>
      {info && <p className="text-xs text-stone-600">{info}</p>}
    </Card>
  );
}
