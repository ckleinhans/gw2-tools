CREATE INDEX "computed_costs_profit_idx" ON "computed_costs" USING btree ("profit");--> statement-breakpoint
CREATE INDEX "forge_ingredients_item_idx" ON "forge_ingredients" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "forge_recipes_output_idx" ON "forge_recipes" USING btree ("output_item_id");--> statement-breakpoint
CREATE INDEX "prices_current_updated_idx" ON "prices_current" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "recipe_ingredients_item_idx" ON "recipe_ingredients" USING btree ("item_id");