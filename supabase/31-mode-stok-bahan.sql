-- ============================================================
-- 31) MODE STOK BAHAN: OTOMATIS DARI RESEP ATAU MANUAL. Jalankan setelah 1-30. Aman diulang.
--
--     Pengaturan tunggal "stok bahan dipotong otomatis dari resep".
--       * Otomatis (bawaan, seperti sebelumnya): produksi dan penjualan memotong
--         stok bahan sesuai resep.
--       * Manual: resep TIDAK memotong stok bahan lagi. Resep hanya dipakai
--         untuk HPP (pembanding). Stok bahan hanya berubah lewat Belanja, Pakai,
--         Waste, Opname, kemasan per transaksi, dan bahan Pesanan Khusus.
--     HPP penjualan dan produksi dihitung sama seperti sebelumnya di kedua mode.
--     Perubahan mode hanya berlaku untuk pencatatan berikutnya.
--
--     Jangan jalankan ulang 9, 14, 15, 17, 18, 20, atau 30 setelah ini,
--     karena akan mengembalikan record_sale / record_production versi lama.
-- ============================================================

create table if not exists stock_settings (
  id boolean primary key default true check (id),
  auto_deduct boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into stock_settings(id, auto_deduct) values (true, true) on conflict (id) do nothing;

alter table stock_settings enable row level security;
drop policy if exists "akses login" on stock_settings;
create policy "akses login" on stock_settings for all to authenticated using (true) with check (true);
grant select, insert, update on stock_settings to authenticated;

create or replace function auto_stock_deduct() returns boolean
language sql stable as $$
  select coalesce((select auto_deduct from stock_settings where id), true)
$$;
grant execute on function auto_stock_deduct() to authenticated;

drop function if exists record_production(uuid, numeric, text);

create or replace function record_production(
  p_menu uuid, p_qty numeric, p_note text default null, p_unit_cost numeric default null)
returns void language plpgsql as $$
declare v_cost_per_unit numeric; v_old_stock numeric; v_has_recipe boolean;
begin
  if p_qty is null or p_qty <= 0 then
    raise exception 'Jumlah produksi harus lebih dari 0';
  end if;
  select exists (select 1 from recipe_items where menu_item_id = p_menu and not per_sale) into v_has_recipe;

  if v_has_recipe then
    select coalesce(sum(r.qty * i.avg_cost), 0) into v_cost_per_unit
      from recipe_items r join ingredients i on i.id = r.ingredient_id
     where r.menu_item_id = p_menu and not r.per_sale;

    if auto_stock_deduct() then
      insert into stock_movements(ingredient_id, type, qty, unit_cost, note)
      select r.ingredient_id, 'production_usage', -(r.qty * p_qty), i.avg_cost,
             coalesce(p_note, 'Produksi ' || p_qty || ' porsi')
        from recipe_items r join ingredients i on i.id = r.ingredient_id
       where r.menu_item_id = p_menu and not r.per_sale;
    end if;
  else
    if p_unit_cost is null or p_unit_cost < 0 then
      raise exception 'Menu ini belum punya resep produksi. Isi resep di Resep, atau isi HPP per pcs secara manual.';
    end if;
    v_cost_per_unit := p_unit_cost;
  end if;

  select coalesce(sum(qty), 0) into v_old_stock from product_movements where menu_item_id = p_menu;

  update menu_items set
    avg_product_cost = (greatest(v_old_stock, 0) * avg_product_cost + v_cost_per_unit * p_qty)
                        / (greatest(v_old_stock, 0) + p_qty),
    track_stock = true
  where id = p_menu;

  insert into product_movements(menu_item_id, type, qty, unit_cost, note)
  values (p_menu, 'production', p_qty, v_cost_per_unit,
          case when v_has_recipe then p_note else coalesce(p_note || ' (tanpa resep)', 'Tanpa resep') end);
end $$;


create or replace function record_sale(
  p_channel sales_channel, p_discount numeric, p_fee numeric,
  p_sold_at timestamptz, p_items jsonb)
returns uuid language plpgsql as $$
declare v_sale uuid; it jsonb; v_cogs numeric; v_menu uuid; v_part uuid; v_holder uuid; v_qty int;
        v_tracked boolean; v_prodcost numeric; v_pack numeric; v_salecost numeric; v_pq numeric;
        v_partcost numeric; r record; v_auto boolean := auto_stock_deduct();
begin
  insert into sales(channel,discount,platform_fee,sold_at)
  values (p_channel,p_discount,p_fee,p_sold_at) returning id into v_sale;

  for it in select * from jsonb_array_elements(p_items) loop
    v_menu := (it->>'menu_item_id')::uuid;
    v_qty := (it->>'qty')::int;
    v_cogs := 0;

    -- bagian yang dipotong stoknya: komponen paket, atau menu itu sendiri bila bukan paket
    for r in
      select coalesce(b.component_id, v_menu) as part_id, coalesce(b.qty, 1) as part_qty
        from (select 1) x
        left join menu_bundle_items b on b.bundle_id = v_menu
    loop
      v_part := r.part_id;
      v_pq := r.part_qty;
      v_holder := stock_holder(v_part);

      select coalesce(pack_qty, 1) into v_pack from menu_items where id = v_part;
      select track_stock, avg_product_cost into v_tracked, v_prodcost
        from menu_items where id = v_holder;

      if coalesce(v_tracked, false) then
        -- punya stok produk: bahan produksi sudah terpotong saat produksi
        select coalesce(sum(rc.qty * i.avg_cost), 0) into v_salecost
          from recipe_items rc join ingredients i on i.id = rc.ingredient_id
         where rc.menu_item_id = v_part and rc.per_sale;

        v_partcost := coalesce(v_prodcost, 0) * v_pack + v_salecost;

        insert into product_movements(menu_item_id, type, qty, unit_cost, sale_id)
        values (v_holder, 'sale', -(v_qty * v_pq * v_pack), coalesce(v_prodcost, 0), v_sale);

        if v_auto then
          insert into stock_movements(ingredient_id,type,qty,unit_cost,sale_id)
          select rc.ingredient_id,'sale_usage',-(rc.qty * v_qty * v_pq), i.avg_cost, v_sale
            from recipe_items rc join ingredients i on i.id = rc.ingredient_id
           where rc.menu_item_id = v_part and rc.per_sale;
        end if;
      else
        -- dibuat saat dipesan: semua bahan dipotong saat terjual.
        select coalesce(sum(rc.qty * i.avg_cost * case when rc.per_sale then 1 else v_pack end), 0) into v_partcost
          from recipe_items rc join ingredients i on i.id = rc.ingredient_id
         where rc.menu_item_id = v_part;

        if v_auto then
          insert into stock_movements(ingredient_id,type,qty,unit_cost,sale_id)
          select rc.ingredient_id,'sale_usage',
                 -(rc.qty * v_qty * v_pq * case when rc.per_sale then 1 else v_pack end), i.avg_cost, v_sale
            from recipe_items rc join ingredients i on i.id = rc.ingredient_id
           where rc.menu_item_id = v_part;
        end if;
      end if;

      v_cogs := v_cogs + v_partcost * v_pq;
    end loop;

    insert into sale_items(sale_id,menu_item_id,qty,unit_price,unit_cogs)
    values (v_sale, v_menu, v_qty, (it->>'unit_price')::numeric, v_cogs);
  end loop;
  return v_sale;
end $$;

grant execute on function record_sale(sales_channel, numeric, numeric, timestamptz, jsonb) to authenticated;
notify pgrst, 'reload schema';
