-- Minimal fixture data for the CI boot/render smoke test
-- (scripts/ci-smoke.sh). Inserted into a throwaway CI database after
-- bootstrap+seed so key pages render with real rows, not only empty
-- states. IDs are far outside the real GW2 item/recipe id space.
-- Idempotent: safe to re-run against the same database.

insert into items (id, name, type, rarity, level, vendor_value, tradable)
values
  (999001, 'CI Smoke Test Widget', 'CraftingMaterial', 'Basic', 0, 8, true),
  (999002, 'CI Smoke Test Gizmo', 'CraftingMaterial', 'Fine', 0, 16, true)
on conflict (id) do nothing;

insert into prices_current
  (item_id, buy_price, buy_quantity, sell_price, sell_quantity)
values
  (999001, 90, 500, 120, 300),
  (999002, 400, 100, 550, 80)
on conflict (item_id) do nothing;

insert into recipes
  (id, type, output_item_id, output_count, min_rating, disciplines)
values
  (999001, 'Refinement', 999002, 1, 0, '["Weaponsmith"]'::jsonb)
on conflict (id) do nothing;

insert into recipe_ingredients (recipe_id, position, item_id, count)
values (999001, 0, 999001, 2)
on conflict (recipe_id, position) do nothing;
